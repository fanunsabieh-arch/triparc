import type { SupabaseClient } from '@supabase/supabase-js';

export interface TriparcApiTokenRecord {
  id: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  is_revoked: boolean;
}

export interface CreatedTriparcApiToken {
  id: string;
  label: string;
  token: string;
  created_at: string;
}

export function isTriparcRpcMissingError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('could not find the function') ||
    (lower.includes('function') && lower.includes('does not exist')) ||
    lower.includes('relation "public.triparc_api_tokens" does not exist') ||
    lower.includes('404')
  );
}

/**
 * List current user's TripArc Muse API tokens (never returns plaintext or hashes).
 */
export async function listTriparcApiTokens(
  client: SupabaseClient
): Promise<TriparcApiTokenRecord[]> {
  const { data, error } = await client.rpc('list_triparc_api_tokens');
  if (error) {
    throw new Error(error.message || '获取 Muse API 令牌列表失败');
  }
  if (!Array.isArray(data)) return [];
  return data.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: String(r.id ?? ''),
      label: String(r.label ?? 'Muse'),
      created_at: String(r.created_at ?? ''),
      last_used_at: r.last_used_at ? String(r.last_used_at) : null,
      revoked_at: r.revoked_at ? String(r.revoked_at) : null,
      is_revoked: Boolean(r.is_revoked ?? r.revoked_at),
    };
  });
}

/**
 * Create a new TripArc Muse API token (32-byte random base64url).
 * Plaintext is returned ONCE by Postgres; NEVER persist to localStorage or log.
 */
export async function createTriparcApiToken(
  client: SupabaseClient,
  label = 'Muse'
): Promise<CreatedTriparcApiToken> {
  const cleanLabel = label.trim() || 'Muse';
  const { data, error } = await client.rpc('create_triparc_api_token', {
    label: cleanLabel,
  });
  if (error) {
    throw new Error(error.message || '生成 Muse API 令牌失败');
  }
  const obj = (
    data && typeof data === 'object' ? data : {}
  ) as Record<string, unknown>;
  const token = typeof obj.token === 'string' ? obj.token : '';
  if (!token) {
    throw new Error('服务端未返回有效令牌');
  }
  return {
    id: String(obj.id ?? ''),
    label: String(obj.label ?? cleanLabel),
    token,
    created_at: String(obj.created_at ?? new Date().toISOString()),
  };
}

/**
 * Revoke one of the current user's TripArc Muse API tokens.
 */
export async function revokeTriparcApiToken(
  client: SupabaseClient,
  tokenId: string
): Promise<boolean> {
  const { data, error } = await client.rpc('revoke_triparc_api_token', {
    id: tokenId,
  });
  if (error) {
    throw new Error(error.message || '吊销令牌失败');
  }
  if (
    data &&
    typeof data === 'object' &&
    'revoked' in (data as Record<string, unknown>)
  ) {
    return Boolean((data as Record<string, unknown>).revoked);
  }
  return true;
}
