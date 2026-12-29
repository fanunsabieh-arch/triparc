import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// =============================================================================
// TripArc (拾途) Supabase 项目常量（复用与 TriLex 相同的 Supabase 项目）
// 如需更换项目，可直接修改下方两行常量，或修改 index.html 中的 window.TRIPARC_SUPABASE_*
// ⚠️ 严禁填写 service_role / secret key，仅允许 anon / publishable key + RLS！
// =============================================================================
export const DEFAULT_SUPABASE_URL = 'https://zoammjdqkuyenxuljrzr.supabase.co';
export const DEFAULT_SUPABASE_ANON_KEY =
  'sb_publishable_LpobyYu3UOH8S3yc4paahw_bOqn0WAa';

declare global {
  interface Window {
    TRIPARC_SUPABASE_URL?: string;
    TRIPARC_SUPABASE_ANON_KEY?: string;
  }
}

export interface ResolvedSupabaseConfig {
  url: string;
  anonKey: string;
  source: 'settings' | 'page-constant' | 'none';
}

/**
 * Guard against accidentally pasting a Supabase service_role or secret key into client code.
 */
export function isForbiddenServiceKey(rawKey: string): boolean {
  const key = rawKey.trim();
  if (!key) return false;
  if (/^sb_secret_/i.test(key)) return true;

  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const payload = JSON.parse(atob(padded)) as { role?: string };
      if (payload.role && payload.role.toLowerCase() === 'service_role') {
        return true;
      }
    } catch {
      // Non-JWT publishable keys (sb_publishable_...) are allowed
    }
  }
  return false;
}

export function resolveSupabaseConfig(overrides?: {
  url?: string;
  anonKey?: string;
}): ResolvedSupabaseConfig {
  const settingsUrl = overrides?.url?.trim() ?? '';
  const settingsKey = overrides?.anonKey?.trim() ?? '';

  if (settingsUrl && settingsKey) {
    return {
      url: settingsUrl.replace(/\/+$/, ''),
      anonKey: settingsKey,
      source: 'settings',
    };
  }

  const winUrl =
    typeof window !== 'undefined'
      ? (window.TRIPARC_SUPABASE_URL ?? '').trim()
      : '';
  const winKey =
    typeof window !== 'undefined'
      ? (window.TRIPARC_SUPABASE_ANON_KEY ?? '').trim()
      : '';

  const envUrl =
    (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
  const envKey =
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

  const pageUrl = winUrl || envUrl || DEFAULT_SUPABASE_URL;
  const pageKey = winKey || envKey || DEFAULT_SUPABASE_ANON_KEY;

  if (pageUrl && pageKey) {
    return {
      url: pageUrl.replace(/\/+$/, ''),
      anonKey: pageKey,
      source: 'page-constant',
    };
  }

  return {
    url: settingsUrl || pageUrl,
    anonKey: settingsKey || pageKey,
    source: 'none',
  };
}

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';

export function getSupabaseClient(overrides?: {
  url?: string;
  anonKey?: string;
}): {
  client: SupabaseClient | null;
  config: ResolvedSupabaseConfig;
  keyRejected: boolean;
} {
  const config = resolveSupabaseConfig(overrides);
  if (!config.url || !config.anonKey) {
    cachedClient = null;
    cachedSignature = '';
    return { client: null, config, keyRejected: false };
  }

  if (isForbiddenServiceKey(config.anonKey)) {
    cachedClient = null;
    cachedSignature = '';
    return { client: null, config, keyRejected: true };
  }

  const sig = `${config.url}::${config.anonKey}`;
  if (cachedClient && cachedSignature === sig) {
    return { client: cachedClient, config, keyRejected: false };
  }

  cachedClient = createClient(config.url, config.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false, // Keep URL hash free for #share=d3... links!
      storageKey: 'triparc-supabase-auth',
    },
  });
  cachedSignature = sig;
  return { client: cachedClient, config, keyRejected: false };
}
