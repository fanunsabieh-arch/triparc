-- =============================================================================
-- TripArc (拾途) Supabase 云同步 + Muse API 完整建表与 RPC 脚本（幂等，可重复执行）
-- 适用环境：与 TriLex 共享同一个 Supabase 项目，完全独立表名与函数名，绝不改动 TriLex 已有表/函数
-- 使用方式：整段粘贴到 Supabase Dashboard -> SQL Editor -> Run 执行即可
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. 行程主表 public.trips
--    data jsonb 与 TripArc 单行程导出 JSON 结构一致（含每个地点的稳定 id）
-- -----------------------------------------------------------------------------
create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  data jsonb not null default '{}'::jsonb,
  version int not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_trips_user_updated
  on public.trips (user_id, updated_at desc);

create or replace function public.triparc_set_trips_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.updated_at is null or new.updated_at = old.updated_at then
    new.updated_at = now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_trips_set_updated_at on public.trips;
create trigger trg_trips_set_updated_at
  before update on public.trips
  for each row
  execute function public.triparc_set_trips_updated_at();

alter table public.trips enable row level security;

-- 禁止 anon 直接读写 trips 表；登录用户通过 RLS 严格隔离，只能读写自己的行
revoke all on table public.trips from public, anon;
grant select, insert, update, delete on table public.trips to authenticated;

drop policy if exists "TripArc users can read own trips" on public.trips;
create policy "TripArc users can read own trips"
  on public.trips
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "TripArc users can insert own trips" on public.trips;
create policy "TripArc users can insert own trips"
  on public.trips
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "TripArc users can update own trips" on public.trips;
create policy "TripArc users can update own trips"
  on public.trips
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "TripArc users can delete own trips" on public.trips;
create policy "TripArc users can delete own trips"
  on public.trips
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 2. 行程历史版本与变更日志表 public.trip_versions（每个行程保留最近 20 个快照）
-- -----------------------------------------------------------------------------
create table if not exists public.trip_versions (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  version int not null,
  data jsonb not null,
  summary text not null default '',
  source text not null default 'muse',
  created_at timestamptz not null default now()
);

create index if not exists idx_trip_versions_trip_created
  on public.trip_versions (trip_id, created_at desc, version desc);

alter table public.trip_versions enable row level security;

revoke all on table public.trip_versions from public, anon;
grant select on table public.trip_versions to authenticated;

drop policy if exists "TripArc users can read own trip_versions" on public.trip_versions;
create policy "TripArc users can read own trip_versions"
  on public.trip_versions
  for select
  to authenticated
  using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 3. TripArc 独立令牌表 public.triparc_api_tokens（与 TriLex 的 api_tokens 完全独立）
--    只存储 SHA-256 哈希，不存明文；禁止 anon/authenticated 直接访问表
-- -----------------------------------------------------------------------------
create table if not exists public.triparc_api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Muse',
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists idx_triparc_api_tokens_user_created
  on public.triparc_api_tokens (user_id, created_at desc);

alter table public.triparc_api_tokens enable row level security;

revoke all on table public.triparc_api_tokens from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. 内部辅助函数：读取请求头 x-triparc-token 并验证哈希（不对外暴露执行权限）
-- -----------------------------------------------------------------------------
create or replace function public._triparc_authenticate_token_header()
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_headers jsonb;
  v_token text;
  v_hash text;
  v_token_id uuid;
  v_user_id uuid;
begin
  begin
    v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  exception when others then
    v_headers := '{}'::jsonb;
  end;

  -- PostgREST 会将请求头键名统一小写为 x-triparc-token
  v_token := btrim(coalesce(v_headers->>'x-triparc-token', ''));
  if v_token = '' then
    raise exception 'Invalid or revoked TripArc API token' using errcode = '28000';
  end if;

  v_hash := encode(digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex');

  select t.id, t.user_id
    into v_token_id, v_user_id
  from public.triparc_api_tokens as t
  where t.token_hash = v_hash
    and t.revoked_at is null
  limit 1;

  -- 不区分令牌不存在还是已吊销，统一报错防信息泄露
  if not found then
    raise exception 'Invalid or revoked TripArc API token' using errcode = '28000';
  end if;

  update public.triparc_api_tokens
     set last_used_at = now()
   where id = v_token_id;

  return v_user_id;
end;
$$;

revoke all on function public._triparc_authenticate_token_header() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. 内部辅助函数：校验并规范化行程 JSONB（确保每个地点都有稳定 id）
-- -----------------------------------------------------------------------------
create or replace function public._triparc_normalize_place_array(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_result jsonb := '[]'::jsonb;
  v_item jsonb;
  v_place_id text;
  v_parent_id text;
  v_raw_notes text;
  v_cards jsonb;
  v_card jsonb;
  v_card_id text;
  v_card_title text;
  v_card_body text;
  v_card_kind text;
  v_card_done boolean;
  v_shop_items jsonb;
  v_sitem jsonb;
  v_sitem_id text;
  v_sitem_text text;
  v_sitem_done boolean;
  v_shop_body_parts text[];
  v_shop_all_done boolean;
  v_shop_count int;
  v_line text;
  v_notes_parts text[];
  v_final_notes text;
  v_transit jsonb;
  v_clean_legs jsonb;
  v_leg jsonb;
  v_leg_id text;
  v_leg_mode text;
  v_leg_dur int;
  v_leg_total_dur int;
  v_leg_obj jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return '[]'::jsonb;
  end if;

  for v_item in
    select value from jsonb_array_elements(p_items)
  loop
    if v_item is null or jsonb_typeof(v_item) <> 'object' then
      continue;
    end if;

    v_place_id := nullif(btrim(coalesce(v_item->>'id', '')), '');
    if v_place_id is null then
      v_place_id := 'place-' || left(replace(gen_random_uuid()::text, '-', ''), 8);
    end if;

    v_parent_id := nullif(btrim(coalesce(v_item->>'parentId', '')), '');
    if v_parent_id = v_place_id then
      v_parent_id := null;
    end if;

    v_cards := '[]'::jsonb;
    v_notes_parts := array[]::text[];

    if (v_item ? 'noteCards') and jsonb_typeof(v_item->'noteCards') = 'array' then
      for v_card in
        select value from jsonb_array_elements(v_item->'noteCards')
      loop
        if v_card is null or jsonb_typeof(v_card) <> 'object' then
          continue;
        end if;

        v_card_id := nullif(btrim(coalesce(v_card->>'id', '')), '');
        if v_card_id is null then
          v_card_id := 'nc-' || left(replace(gen_random_uuid()::text, '-', ''), 8);
        end if;

        v_card_title := coalesce(v_card->>'title', '');
        v_card_body := coalesce(v_card->>'body', '');
        v_card_kind := case
          when (v_card->>'kind') in ('note', 'shopping', 'tip', 'transport')
          then v_card->>'kind'
          else 'note'
        end;
        v_card_done := case
          when jsonb_typeof(v_card->'done') = 'boolean' then (v_card->>'done')::boolean
          else false
        end;

        if v_card_kind = 'shopping' then
          v_shop_items := '[]'::jsonb;
          v_shop_body_parts := array[]::text[];
          v_shop_all_done := true;
          v_shop_count := 0;

          if (v_card ? 'items') and jsonb_typeof(v_card->'items') = 'array' then
            for v_sitem in
              select value from jsonb_array_elements(v_card->'items')
            loop
              if v_sitem is null or jsonb_typeof(v_sitem) <> 'object' then
                continue;
              end if;
              v_sitem_text := coalesce(v_sitem->>'text', '');
              if btrim(v_sitem_text) = '' then
                continue;
              end if;
              v_sitem_id := nullif(btrim(coalesce(v_sitem->>'id', '')), '');
              if v_sitem_id is null then
                v_sitem_id := 'si-' || left(replace(gen_random_uuid()::text, '-', ''), 8);
              end if;
              v_sitem_done := case
                when jsonb_typeof(v_sitem->'done') = 'boolean' then (v_sitem->>'done')::boolean
                else false
              end;

              v_shop_count := v_shop_count + 1;
              if not v_sitem_done then
                v_shop_all_done := false;
              end if;

              v_shop_items := v_shop_items || jsonb_build_array(
                jsonb_build_object(
                  'id', v_sitem_id,
                  'text', v_sitem_text,
                  'done', v_sitem_done
                )
              );
              v_shop_body_parts := array_append(v_shop_body_parts, btrim(v_sitem_text));
            end loop;
          elsif btrim(v_card_body) <> '' then
            for v_line in
              select unnest(regexp_split_to_array(v_card_body, E'\\r?\\n'))
            loop
              v_line := btrim(coalesce(v_line, ''));
              if v_line = '' then
                continue;
              end if;
              v_sitem_done := v_card_done;
              v_sitem_text := v_line;

              if v_line ~ '^([-*•][[:space:]]*)?\[[xX]\][[:space:]]*.+$' then
                v_sitem_done := true;
                v_sitem_text := btrim(regexp_replace(v_line, '^([-*•][[:space:]]*)?\[[xX]\][[:space:]]*', ''));
              elsif v_line ~ '^([-*•][[:space:]]*)?\[[[:space:]]\][[:space:]]*.+$' then
                v_sitem_done := false;
                v_sitem_text := btrim(regexp_replace(v_line, '^([-*•][[:space:]]*)?\[[[:space:]]\][[:space:]]*', ''));
              end if;

              if v_sitem_text = '' then
                continue;
              end if;

              v_shop_count := v_shop_count + 1;
              if not v_sitem_done then
                v_shop_all_done := false;
              end if;

              v_shop_items := v_shop_items || jsonb_build_array(
                jsonb_build_object(
                  'id', 'si-' || left(v_card_id, 16) || '-' || v_shop_count::text,
                  'text', v_sitem_text,
                  'done', v_sitem_done
                )
              );
              v_shop_body_parts := array_append(v_shop_body_parts, v_sitem_text);
            end loop;
          end if;

          if v_shop_count > 0 then
            v_card_body := array_to_string(v_shop_body_parts, E'\n');
            v_card_done := v_shop_all_done;
          end if;

          v_cards := v_cards || jsonb_build_array(
            jsonb_build_object(
              'id', v_card_id,
              'title', v_card_title,
              'body', v_card_body,
              'kind', 'shopping',
              'done', v_card_done,
              'items', v_shop_items
            )
          );
        else
          v_cards := v_cards || jsonb_build_array(
            jsonb_build_object(
              'id', v_card_id,
              'title', v_card_title,
              'body', v_card_body,
              'kind', v_card_kind,
              'done', false
            )
          );
        end if;

        if btrim(v_card_body) <> '' then
          v_notes_parts := array_append(v_notes_parts, v_card_body);
        elsif btrim(v_card_title) <> '' then
          v_notes_parts := array_append(v_notes_parts, btrim(v_card_title));
        end if;
      end loop;

      v_final_notes := array_to_string(v_notes_parts, E'\n\n');
    else
      v_raw_notes := coalesce(v_item->>'notes', '');
      v_final_notes := v_raw_notes;
      if btrim(v_raw_notes) <> '' then
        v_cards := jsonb_build_array(
          jsonb_build_object(
            'id', 'nc-mig-' || left(v_place_id, 24),
            'title', '',
            'body', v_raw_notes,
            'kind', 'note',
            'done', false
          )
        );
      else
        v_cards := '[]'::jsonb;
      end if;
    end if;

    -- Normalize transitToNext (accepts multi-leg `legs` AND legacy single-segment format)
    v_transit := null;
    if (v_item ? 'transitToNext') and jsonb_typeof(v_item->'transitToNext') = 'object' then
      v_transit := v_item->'transitToNext';
      if (v_transit ? 'legs') and jsonb_typeof(v_transit->'legs') = 'array' and jsonb_array_length(v_transit->'legs') > 0 then
        v_clean_legs := '[]'::jsonb;
        v_leg_total_dur := 0;

        for v_leg in
          select value from jsonb_array_elements(v_transit->'legs')
        loop
          if v_leg is null or jsonb_typeof(v_leg) <> 'object' then
            continue;
          end if;

          v_leg_id := nullif(btrim(coalesce(v_leg->>'id', '')), '');
          if v_leg_id is null then
            v_leg_id := 'leg-' || left(replace(gen_random_uuid()::text, '-', ''), 8);
          end if;

          v_leg_mode := case
            when (v_leg->>'mode') in ('walk', 'transit', 'train', 'taxi', 'drive', 'bike', 'flight')
            then v_leg->>'mode'
            else 'transit'
          end;

          v_leg_dur := case
            when jsonb_typeof(v_leg->'durationMinutes') = 'number' and (v_leg->>'durationMinutes')::numeric > 0
            then greatest(1, round((v_leg->>'durationMinutes')::numeric)::int)
            else 15
          end;

          v_leg_total_dur := v_leg_total_dur + v_leg_dur;

          v_leg_obj := jsonb_build_object(
            'id', v_leg_id,
            'mode', v_leg_mode,
            'fromName', coalesce(v_leg->>'fromName', ''),
            'toName', coalesce(v_leg->>'toName', ''),
            'durationMinutes', v_leg_dur
          );

          if jsonb_typeof(v_leg->'distanceMeters') = 'number' and (v_leg->>'distanceMeters')::numeric >= 0 then
            v_leg_obj := v_leg_obj || jsonb_build_object('distanceMeters', round((v_leg->>'distanceMeters')::numeric)::int);
          end if;
          if nullif(btrim(coalesce(v_leg->>'note', '')), '') is not null then
            v_leg_obj := v_leg_obj || jsonb_build_object('note', btrim(v_leg->>'note'));
          end if;
          if jsonb_typeof(v_leg->'fromLat') = 'number' and jsonb_typeof(v_leg->'fromLng') = 'number' then
            v_leg_obj := v_leg_obj || jsonb_build_object('fromLat', (v_leg->>'fromLat')::numeric, 'fromLng', (v_leg->>'fromLng')::numeric);
          end if;
          if jsonb_typeof(v_leg->'toLat') = 'number' and jsonb_typeof(v_leg->'toLng') = 'number' then
            v_leg_obj := v_leg_obj || jsonb_build_object('toLat', (v_leg->>'toLat')::numeric, 'toLng', (v_leg->>'toLng')::numeric);
          end if;

          v_clean_legs := v_clean_legs || jsonb_build_array(v_leg_obj);
        end loop;

        if jsonb_array_length(v_clean_legs) > 0 then
          v_transit := v_transit || jsonb_build_object(
            'legs', v_clean_legs,
            'durationMinutes', greatest(1, v_leg_total_dur),
            'isManualOverride', case
              when jsonb_array_length(v_clean_legs) > 1 then true
              when jsonb_typeof(v_transit->'isManualOverride') = 'boolean' then (v_transit->>'isManualOverride')::boolean
              else false
            end
          );
        end if;
      end if;
    end if;

    v_result := v_result || jsonb_build_array(
      jsonb_build_object(
        'id', v_place_id,
        'name', coalesce(nullif(btrim(coalesce(v_item->>'name', '')), ''), '未命名地点'),
        'localName', coalesce(v_item->>'localName', ''),
        'lat', case
          when jsonb_typeof(v_item->'lat') = 'number' then (v_item->>'lat')::numeric
          when (v_item->>'lat') ~ '^-?\d+(\.\d+)?$' then (v_item->>'lat')::numeric
          else 0
        end,
        'lng', case
          when jsonb_typeof(v_item->'lng') = 'number' then (v_item->>'lng')::numeric
          when (v_item->>'lng') ~ '^-?\d+(\.\d+)?$' then (v_item->>'lng')::numeric
          else 0
        end,
        'category', case
          when (v_item->>'category') in ('attraction', 'food', 'hotel', 'shopping', 'transport', 'other')
          then v_item->>'category'
          else 'other'
        end,
        'stayMinutes', case
          when jsonb_typeof(v_item->'stayMinutes') = 'number' and (v_item->>'stayMinutes')::numeric >= 0
          then round((v_item->>'stayMinutes')::numeric)::int
          else 60
        end,
        'openingHoursNote', coalesce(v_item->>'openingHoursNote', ''),
        'bookingStatus', case
          when (v_item->>'bookingStatus') in ('none', 'todo', 'booked')
          then v_item->>'bookingStatus'
          else 'none'
        end,
        'cost', case
          when jsonb_typeof(v_item->'cost') = 'number' and (v_item->>'cost')::numeric >= 0
          then (v_item->>'cost')::numeric
          else 0
        end,
        'currency', case
          when (v_item->>'currency') in ('CNY', 'JPY', 'KRW', 'USD', 'EUR')
          then v_item->>'currency'
          else 'CNY'
        end,
        'notes', v_final_notes,
        'noteCards', v_cards,
        'externalUrl', coalesce(v_item->>'externalUrl', ''),
        'isPlanB', case
          when jsonb_typeof(v_item->'isPlanB') = 'boolean' then (v_item->>'isPlanB')::boolean
          else false
        end
      ) || case
        when v_parent_id is not null
        then jsonb_build_object('parentId', v_parent_id)
        else '{}'::jsonb
      end || case
        when v_transit is not null
        then jsonb_build_object('transitToNext', v_transit)
        else '{}'::jsonb
      end
    );
  end loop;

  return v_result;
end;
$$;

revoke all on function public._triparc_normalize_place_array(jsonb) from public, anon, authenticated;

create or replace function public._triparc_normalize_trip_data(
  p_trip_id uuid,
  p_data jsonb,
  p_now_ms bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_colors text[] := array['#4F46E5', '#E11D48', '#059669', '#D97706', '#7C3AED', '#0891B2', '#DB2777', '#2563EB'];
  v_title text;
  v_start_date text;
  v_base_currency text;
  v_exchange_rates jsonb;
  v_days jsonb := '[]'::jsonb;
  v_day jsonb;
  v_day_idx int := 0;
  v_day_id text;
  v_wishlist jsonb;
  v_created_ms bigint;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'p_data must be a JSON object' using errcode = '22023';
  end if;

  if not (p_data ? 'days') or jsonb_typeof(p_data->'days') <> 'array' then
    raise exception 'p_data.days must be a JSON array' using errcode = '22023';
  end if;

  v_title := coalesce(nullif(btrim(coalesce(p_data->>'title', '')), ''), '未命名行程');
  v_start_date := coalesce(nullif(btrim(coalesce(p_data->>'startDate', '')), ''), to_char(now(), 'YYYY-MM-DD'));
  v_base_currency := case
    when (p_data->>'baseCurrency') in ('CNY', 'JPY', 'KRW', 'USD', 'EUR')
    then p_data->>'baseCurrency'
    else 'CNY'
  end;

  v_exchange_rates := case
    when jsonb_typeof(p_data->'exchangeRates') = 'object'
    then p_data->'exchangeRates'
    else jsonb_build_object('CNY', 1, 'JPY', 0.048, 'KRW', 0.0052, 'USD', 7.25, 'EUR', 7.85)
  end;

  for v_day in
    select value from jsonb_array_elements(p_data->'days')
  loop
    if v_day is null or jsonb_typeof(v_day) <> 'object' then
      continue;
    end if;
    v_day_idx := v_day_idx + 1;
    v_day_id := coalesce(
      nullif(btrim(coalesce(v_day->>'id', '')), ''),
      'day-' || left(replace(gen_random_uuid()::text, '-', ''), 8)
    );
    v_days := v_days || jsonb_build_array(
      jsonb_build_object(
        'id', v_day_id,
        'dayIndex', v_day_idx,
        'title', coalesce(nullif(btrim(coalesce(v_day->>'title', '')), ''), '第 ' || v_day_idx || ' 天行程'),
        'color', coalesce(nullif(btrim(coalesce(v_day->>'color', '')), ''), v_colors[((v_day_idx - 1) % array_length(v_colors, 1)) + 1]),
        'items', public._triparc_normalize_place_array(v_day->'items')
      )
    );
  end loop;

  v_wishlist := public._triparc_normalize_place_array(p_data->'wishlist');

  v_created_ms := case
    when jsonb_typeof(p_data->'createdAt') = 'number'
    then floor((p_data->>'createdAt')::numeric)::bigint
    else p_now_ms
  end;

  return jsonb_build_object(
    'id', p_trip_id::text,
    'title', v_title,
    'startDate', v_start_date,
    'baseCurrency', v_base_currency,
    'exchangeRates', v_exchange_rates,
    'days', v_days,
    'wishlist', v_wishlist,
    'createdAt', v_created_ms,
    'updatedAt', p_now_ms
  );
end;
$$;

revoke all on function public._triparc_normalize_trip_data(uuid, jsonb, bigint) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. 登录用户专用 RPC：生成、查看、吊销 TripArc Muse API 令牌
-- -----------------------------------------------------------------------------
create or replace function public.create_triparc_api_token(label text default 'Muse')
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_label text;
  v_raw text;
  v_token text;
  v_hash text;
  v_id uuid;
  v_created_at timestamptz;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  v_label := coalesce(nullif(btrim(create_triparc_api_token.label), ''), 'Muse');
  if char_length(v_label) > 64 then
    v_label := left(v_label, 64);
  end if;

  -- 生成 32 字节（256-bit）随机 base64url 字符串，附带 tp_ 前缀便于肉眼区分于 TriLex 令牌
  v_raw := translate(
    rtrim(
      replace(replace(encode(gen_random_bytes(32), 'base64'), E'\n', ''), E'\r', ''),
      '='
    ),
    '+/',
    '-_'
  );
  v_token := 'tp_' || v_raw;

  v_hash := encode(digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex');

  insert into public.triparc_api_tokens (user_id, label, token_hash)
  values (v_user_id, v_label, v_hash)
  returning public.triparc_api_tokens.id, public.triparc_api_tokens.created_at
    into v_id, v_created_at;

  -- 明文仅在此处返回一次，数据库只保留 SHA-256 哈希
  return jsonb_build_object(
    'id', v_id,
    'label', v_label,
    'token', v_token,
    'created_at', v_created_at
  );
end;
$$;

revoke all on function public.create_triparc_api_token(text) from public, anon;
grant execute on function public.create_triparc_api_token(text) to authenticated;

create or replace function public.list_triparc_api_tokens()
returns table (
  id uuid,
  label text,
  created_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  is_revoked boolean
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  return query
  select
    t.id,
    t.label,
    t.created_at,
    t.last_used_at,
    t.revoked_at,
    (t.revoked_at is not null) as is_revoked
  from public.triparc_api_tokens as t
  where t.user_id = v_user_id
  order by (t.revoked_at is not null) asc, t.created_at desc;
end;
$$;

revoke all on function public.list_triparc_api_tokens() from public, anon;
grant execute on function public.list_triparc_api_tokens() to authenticated;

create or replace function public.revoke_triparc_api_token(id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_revoked_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  update public.triparc_api_tokens as t
     set revoked_at = now()
   where t.id = revoke_triparc_api_token.id
     and t.user_id = v_user_id
     and t.revoked_at is null
  returning t.id into v_revoked_id;

  return jsonb_build_object(
    'revoked', (v_revoked_id is not null),
    'id', revoke_triparc_api_token.id
  );
end;
$$;

revoke all on function public.revoke_triparc_api_token(uuid) from public, anon;
grant execute on function public.revoke_triparc_api_token(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Muse 外部调用 RPC（通过请求头 x-triparc-token 鉴权）
-- -----------------------------------------------------------------------------

-- 7.1 列出我的行程摘要
create or replace function public.list_trips_with_token_header()
returns table (
  id uuid,
  title text,
  start_date text,
  day_count int,
  place_count int,
  wishlist_count int,
  version int,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
begin
  v_user_id := public._triparc_authenticate_token_header();

  return query
  select
    tr.id,
    tr.title,
    coalesce(tr.data->>'startDate', '') as start_date,
    case
      when jsonb_typeof(tr.data->'days') = 'array' then jsonb_array_length(tr.data->'days')
      else 0
    end as day_count,
    coalesce((
      select sum(
        case
          when jsonb_typeof(d->'items') = 'array' then jsonb_array_length(d->'items')
          else 0
        end
      )::int
      from jsonb_array_elements(
        case when jsonb_typeof(tr.data->'days') = 'array' then tr.data->'days' else '[]'::jsonb end
      ) as d
    ), 0) as place_count,
    case
      when jsonb_typeof(tr.data->'wishlist') = 'array' then jsonb_array_length(tr.data->'wishlist')
      else 0
    end as wishlist_count,
    tr.version,
    tr.updated_at
  from public.trips as tr
  where tr.user_id = v_user_id
  order by tr.updated_at desc;
end;
$$;

revoke all on function public.list_trips_with_token_header() from public;
grant execute on function public.list_trips_with_token_header() to anon, authenticated;

-- 7.2 读取单个行程完整 data 与 version
create or replace function public.get_trip_with_token_header(p_trip_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_row public.trips%rowtype;
begin
  v_user_id := public._triparc_authenticate_token_header();

  select *
    into v_row
  from public.trips as tr
  where tr.id = p_trip_id
    and tr.user_id = v_user_id
  limit 1;

  if not found then
    raise exception 'Trip not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'title', v_row.title,
    'data', v_row.data,
    'version', v_row.version,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.get_trip_with_token_header(uuid) from public;
grant execute on function public.get_trip_with_token_header(uuid) to anon, authenticated;

-- 7.3 整表更新行程（强制乐观锁 version 校验 + 历史快照保留最近 20 个 + 记录 p_summary 变更日志）
create or replace function public.update_trip_with_token_header(
  p_trip_id uuid,
  p_expected_version int,
  p_data jsonb,
  p_summary text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_now timestamptz := now();
  v_now_ms bigint := floor(extract(epoch from v_now) * 1000)::bigint;
  v_row public.trips%rowtype;
  v_clean_data jsonb;
  v_new_title text;
  v_new_version int;
  v_summary text;
begin
  v_user_id := public._triparc_authenticate_token_header();

  if p_expected_version is null or p_expected_version < 1 then
    raise exception 'p_expected_version must be a positive integer' using errcode = '22023';
  end if;

  select *
    into v_row
  from public.trips as tr
  where tr.id = p_trip_id
    and tr.user_id = v_user_id
  for update;

  if not found then
    raise exception 'Trip not found' using errcode = 'P0002';
  end if;

  -- 乐观锁：版本不一致直接拒绝，绝不覆盖用户刚刚修改的内容
  if v_row.version <> p_expected_version then
    raise exception 'Version conflict: expected %, current is %', p_expected_version, v_row.version
      using errcode = '40001';
  end if;

  v_clean_data := public._triparc_normalize_trip_data(p_trip_id, p_data, v_now_ms);
  v_new_title := v_clean_data->>'title';
  v_new_version := v_row.version + 1;
  v_summary := left(btrim(coalesce(p_summary, '')), 500);

  -- 1) 更新前的完整 data 存入历史表 trip_versions，同时记录本次变更摘要 p_summary
  insert into public.trip_versions (trip_id, user_id, version, data, summary, source, created_at)
  values (p_trip_id, v_user_id, v_row.version, v_row.data, v_summary, 'muse', v_now);

  -- 2) 仅保留最近 20 个历史版本，清理更旧的快照
  delete from public.trip_versions
   where id in (
     select tv.id
     from public.trip_versions as tv
     where tv.trip_id = p_trip_id
     order by tv.created_at desc, tv.version desc
     offset 20
   );

  -- 3) 写入新版本与新数据
  update public.trips
     set title = v_new_title,
         data = v_clean_data,
         version = v_new_version,
         updated_at = v_now
   where id = p_trip_id
     and user_id = v_user_id;

  return jsonb_build_object(
    'id', p_trip_id,
    'title', v_new_title,
    'version', v_new_version,
    'updated_at', v_now,
    'summary', v_summary
  );
end;
$$;

revoke all on function public.update_trip_with_token_header(uuid, int, jsonb, text) from public;
grant execute on function public.update_trip_with_token_header(uuid, int, jsonb, text) to anon, authenticated;

-- 7.4 新建行程（自动补齐缺失的地点 id，返回新 id 与 version=1）
create or replace function public.create_trip_with_token_header(
  p_data jsonb,
  p_summary text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_now timestamptz := now();
  v_now_ms bigint := floor(extract(epoch from v_now) * 1000)::bigint;
  v_trip_id uuid := gen_random_uuid();
  v_clean_data jsonb;
  v_title text;
  v_summary text;
begin
  v_user_id := public._triparc_authenticate_token_header();

  v_clean_data := public._triparc_normalize_trip_data(v_trip_id, p_data, v_now_ms);
  v_title := v_clean_data->>'title';
  v_summary := left(coalesce(nullif(btrim(coalesce(p_summary, '')), ''), 'Created via Muse API'), 500);

  insert into public.trips (id, user_id, title, data, version, created_at, updated_at)
  values (v_trip_id, v_user_id, v_title, v_clean_data, 1, v_now, v_now);

  insert into public.trip_versions (trip_id, user_id, version, data, summary, source, created_at)
  values (v_trip_id, v_user_id, 1, v_clean_data, v_summary, 'muse_create', v_now);

  return jsonb_build_object(
    'id', v_trip_id,
    'title', v_title,
    'version', 1,
    'created_at', v_now,
    'updated_at', v_now,
    'summary', v_summary
  );
end;
$$;

revoke all on function public.create_trip_with_token_header(jsonb, text) from public;
grant execute on function public.create_trip_with_token_header(jsonb, text) to anon, authenticated;
