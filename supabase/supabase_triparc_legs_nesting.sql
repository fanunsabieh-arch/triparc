-- =============================================================================
-- TripArc (拾途) 增量升级 SQL：Muse API 支持多段交通 transitToNext.legs 与嵌套地点 parentId
-- 说明：
--   1. 若仅使用 Muse API【读取】行程（get_trip_with_token_header），无需执行本脚本即可直接读到 legs 与 parentId。
--   2. 若需要 Muse API 通过 update_trip_with_token_header / create_trip_with_token_header【写入】parentId
--      或自动补齐缺失的 leg.id，请整段粘贴到 Supabase Dashboard -> SQL Editor -> Run 执行一次。
--   3. 完全幂等、可重复执行；不改动任何表结构、RLS 策略、令牌逻辑或 TriLex 任何对象。
-- =============================================================================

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

    -- 1. Normalize noteCards + shopping items[] + legacy notes compatibility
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

    -- 2. Normalize transitToNext (accepts multi-leg `legs` AND legacy single-segment format)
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
