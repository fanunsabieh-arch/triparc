import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  getSupabaseClient,
  type ResolvedSupabaseConfig,
} from '../config/supabaseConfig';
import { useTripStore } from '../store/useTripStore';
import {
  forceOverwriteCloudWithLocal,
  mergeLocalAndCloudOnLogin,
  pullLatestTripsFromCloud,
  pushDirtyTripsToCloud,
} from '../services/supabaseSync';
import {
  createTriparcApiToken,
  listTriparcApiTokens,
  revokeTriparcApiToken,
  type CreatedTriparcApiToken,
  type TriparcApiTokenRecord,
} from '../services/museApi';

export interface CloudSyncController {
  config: ResolvedSupabaseConfig;
  configured: boolean;
  keyRejected: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (
    email: string,
    password: string
  ) => Promise<{ needsEmailConfirm: boolean }>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<boolean>;
  resolveKeepRemote: () => void;
  resolveKeepLocal: () => Promise<void>;
  resolveSaveLocalCopy: () => void;
  listApiTokens: () => Promise<TriparcApiTokenRecord[]>;
  createApiToken: (label: string) => Promise<CreatedTriparcApiToken>;
  revokeApiToken: (tokenId: string) => Promise<boolean>;
}

export function useCloudSyncController(): CloudSyncController {
  const supabaseUrlOverride = useTripStore((s) => s.supabaseUrlOverride);
  const supabaseAnonKeyOverride = useTripStore((s) => s.supabaseAnonKeyOverride);
  const cloudUser = useTripStore((s) => s.cloudUser);
  const localMutationNonce = useTripStore((s) => s.localMutationNonce);
  const cloudPullRequestNonce = useTripStore((s) => s.cloudPullRequestNonce);

  const { client, config, keyRejected } = useMemo(
    () =>
      getSupabaseClient({
        url: supabaseUrlOverride,
        anonKey: supabaseAnonKeyOverride,
      }),
    [supabaseUrlOverride, supabaseAnonKeyOverride]
  );

  const configured = Boolean(client && !keyRejected);
  const syncInFlightRef = useRef(false);
  const mergedForUserRef = useRef<string | null>(null);
  const lastPullTsRef = useRef<number>(0);

  const runPushAndPull = useCallback(
    async (mode: 'push-only' | 'full', silent = true): Promise<boolean> => {
      if (!client) return false;
      const state = useTripStore.getState();
      const userId = state.cloudUser?.id;
      if (!userId) return false;
      if (state.cloudConflict) {
        state.setCloudSyncMeta({ status: 'conflict' });
        return false;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        state.setCloudSyncMeta({ status: 'offline', errorMessage: null });
        return false;
      }

      if (syncInFlightRef.current) return false;
      syncInFlightRef.current = true;
      state.setCloudSyncMeta({ status: 'syncing', errorMessage: null });

      try {
        // 1. Push any dirty local edits & deletes first (with strict optimistic locking)
        const latestState = useTripStore.getState();
        if (
          latestState.dirtyTripIds.length > 0 ||
          latestState.deletedTripIds.length > 0
        ) {
          const pushRes = await pushDirtyTripsToCloud(
            client,
            userId,
            latestState.trips,
            latestState.dirtyTripIds,
            latestState.deletedTripIds
          );

          if (pushRes.syncedIds.length > 0 || pushRes.deletedIds.length > 0) {
            useTripStore
              .getState()
              .markTripsSynced(pushRes.syncedIds, pushRes.deletedIds);
          }

          if (pushRes.conflict) {
            useTripStore.getState().setCloudConflict(pushRes.conflict);
            useTripStore.getState().setCloudSyncMeta({
              status: 'conflict',
              errorMessage: `行程「${pushRes.conflict.localTrip.title}」存在版本冲突`,
            });
            return false;
          }
        }

        // 2. Pull latest cloud trips (picks up Muse API or other-device edits)
        if (mode === 'full') {
          const afterPush = useTripStore.getState();
          const pullRes = await pullLatestTripsFromCloud(
            client,
            userId,
            afterPush.trips,
            afterPush.dirtyTripIds,
            afterPush.deletedTripIds
          );
          lastPullTsRef.current = Date.now();

          if (pullRes.conflict) {
            useTripStore.getState().setCloudConflict(pullRes.conflict);
            useTripStore.getState().setCloudSyncMeta({
              status: 'conflict',
              errorMessage: `行程「${pullRes.conflict.localTrip.title}」存在版本冲突`,
            });
            return false;
          }

          if (pullRes.changed) {
            useTripStore.getState().applyCloudSnapshot(pullRes.trips, userId, {
              clearDirtyIds: [],
              clearDeletedIds: [],
            });
          }
        }

        const endState = useTripStore.getState();
        endState.setCloudSyncMeta({
          status:
            endState.dirtyTripIds.length > 0 || endState.deletedTripIds.length > 0
              ? 'offline'
              : 'synced',
          lastSyncAt: Date.now(),
          errorMessage: null,
          ownerUserId: userId,
        });
        return true;
      } catch (err) {
        const msg = (err as Error).message || '云同步失败';
        const isOffline =
          (typeof navigator !== 'undefined' && navigator.onLine === false) ||
          /failed to fetch|networkerror/i.test(msg);
        useTripStore.getState().setCloudSyncMeta({
          status: isOffline ? 'offline' : 'error',
          errorMessage: isOffline ? '当前离线，修改已保存在本地，联网后将自动同步' : msg,
        });
        if (!silent && !isOffline) {
          useTripStore.getState().showToast(`云同步失败：${msg}`, 'error');
        }
        return false;
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [client]
  );

  const performInitialMerge = useCallback(
    async (userId: string) => {
      if (!client || syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      useTripStore
        .getState()
        .setCloudSyncMeta({ status: 'syncing', errorMessage: null });

      try {
        const st = useTripStore.getState();
        const res = await mergeLocalAndCloudOnLogin(
          client,
          userId,
          st.trips,
          st.cloudOwnerUserId
        );

        useTripStore.getState().applyCloudSnapshot(res.mergedTrips, userId);
        mergedForUserRef.current = userId;
        lastPullTsRef.current = Date.now();

        if (res.conflicts.length > 0) {
          useTripStore.getState().setCloudConflict(res.conflicts[0]);
          useTripStore.getState().setCloudSyncMeta({
            status: 'conflict',
            errorMessage: '合并时检测到版本冲突，请选择保留版本',
          });
        } else {
          useTripStore.getState().setCloudSyncMeta({
            status: 'synced',
            lastSyncAt: Date.now(),
            ownerUserId: userId,
            errorMessage: null,
          });
          if (res.uploaded > 0 || res.downloaded > 0) {
            useTripStore.getState().showToast(
              `云同步完成：上传 ${res.uploaded} 个、拉取 ${res.downloaded} 个行程`,
              'success'
            );
          }
        }
      } catch (err) {
        const msg = (err as Error).message || '登录合并失败';
        useTripStore.getState().setCloudSyncMeta({
          status: 'error',
          errorMessage: msg,
        });
        useTripStore.getState().showToast(`云同步失败：${msg}`, 'error');
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [client]
  );

  // 1. Restore persisted auth session on mount & listen for auth changes
  useEffect(() => {
    if (!client) {
      useTripStore.getState().setCloudUser(null);
      return;
    }

    let active = true;

    void (async () => {
      try {
        const { data } = await client.auth.getSession();
        if (!active) return;
        const user = data.session?.user;
        if (user) {
          useTripStore
            .getState()
            .setCloudUser({ id: user.id, email: user.email || '' });
          if (mergedForUserRef.current !== user.id) {
            await performInitialMerge(user.id);
          }
        } else {
          useTripStore.getState().setCloudUser(null);
        }
      } catch {
        // Keep local mode seamlessly if offline at boot
      }
    })();

    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const user = session?.user;
      if (user) {
        useTripStore
          .getState()
          .setCloudUser({ id: user.id, email: user.email || '' });
        if (mergedForUserRef.current !== user.id) {
          void performInitialMerge(user.id);
        }
      } else {
        mergedForUserRef.current = null;
        useTripStore.getState().setCloudUser(null);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [client, performInitialMerge]);

  // 2. Debounced cloud write (1200ms) after every local edit when logged in
  useEffect(() => {
    if (!client || !cloudUser || localMutationNonce === 0) return;
    const timer = window.setTimeout(() => {
      void runPushAndPull('push-only', true);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [client, cloudUser, localMutationNonce, runPushAndPull]);

  // 3. Pull latest cloud trips when entering trip list / switching trips
  useEffect(() => {
    if (!client || !cloudUser || cloudPullRequestNonce === 0) return;
    void runPushAndPull('full', true);
  }, [client, cloudUser, cloudPullRequestNonce, runPushAndPull]);

  // 4. Auto-sync on network reconnect & window focus/visibility return (throttled >= 15s)
  useEffect(() => {
    if (!client || !cloudUser) return;

    const onOnline = () => {
      void runPushAndPull('full', true);
    };
    const onOffline = () => {
      useTripStore
        .getState()
        .setCloudSyncMeta({ status: 'offline', errorMessage: null });
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastPullTsRef.current < 15000) return;
      void runPushAndPull('full', true);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [client, cloudUser, runPushAndPull]);

  // Auth handlers
  const signIn = useCallback(
    async (email: string, password: string) => {
      if (!client) throw new Error('尚未配置有效的 Supabase 项目地址与 anon key');
      const { data, error } = await client.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        throw new Error(error.message || '邮箱或密码不正确');
      }
      if (data.user) {
        useTripStore
          .getState()
          .setCloudUser({ id: data.user.id, email: data.user.email || email });
        await performInitialMerge(data.user.id);
      }
    },
    [client, performInitialMerge]
  );

  const signUp = useCallback(
    async (email: string, password: string) => {
      if (!client) throw new Error('尚未配置有效的 Supabase 项目地址与 anon key');
      const { data, error } = await client.auth.signUp({
        email: email.trim(),
        password,
      });
      if (error) {
        throw new Error(error.message || '注册失败');
      }
      if (data.session && data.user) {
        useTripStore
          .getState()
          .setCloudUser({ id: data.user.id, email: data.user.email || email });
        await performInitialMerge(data.user.id);
        return { needsEmailConfirm: false };
      }
      return { needsEmailConfirm: true };
    },
    [client, performInitialMerge]
  );

  const signOut = useCallback(async () => {
    if (client && useTripStore.getState().cloudUser) {
      // Flush pending changes best-effort before signing out
      try {
        await runPushAndPull('push-only', true);
      } catch {
        // Allow sign-out even offline
      }
      await client.auth.signOut();
    }
    mergedForUserRef.current = null;
    useTripStore.getState().prepareGuestSignOut();
    useTripStore
      .getState()
      .showToast('已退出登录，当前保留本地数据并切换回本地模式', 'info');
  }, [client, runPushAndPull]);

  const syncNow = useCallback(async () => {
    return runPushAndPull('full', false);
  }, [runPushAndPull]);

  // Conflict resolution handlers
  const resolveKeepRemote = useCallback(() => {
    const conflict = useTripStore.getState().cloudConflict;
    if (!conflict) return;
    useTripStore.getState().resolveConflictUseRemote(conflict);
  }, []);

  const resolveKeepLocal = useCallback(async () => {
    const state = useTripStore.getState();
    const conflict = state.cloudConflict;
    const userId = state.cloudUser?.id;
    if (!client || !conflict || !userId) return;

    state.setCloudSyncMeta({ status: 'syncing', errorMessage: null });
    try {
      const { version, updatedAt } = await forceOverwriteCloudWithLocal(
        client,
        userId,
        conflict.localTrip,
        conflict.remoteVersion
      );
      useTripStore
        .getState()
        .resolveConflictAfterForceLocal(conflict.tripId, version, updatedAt);
    } catch (err) {
      const msg = (err as Error).message || '覆盖云端失败';
      useTripStore
        .getState()
        .setCloudSyncMeta({ status: 'conflict', errorMessage: msg });
      useTripStore.getState().showToast(msg, 'error');
    }
  }, [client]);

  const resolveSaveLocalCopy = useCallback(() => {
    const conflict = useTripStore.getState().cloudConflict;
    if (!conflict) return;
    useTripStore.getState().resolveConflictSaveCopy(conflict);
  }, []);

  // Muse API token handlers
  const listApiTokens = useCallback(async () => {
    if (!client) throw new Error('尚未连接 Supabase');
    return listTriparcApiTokens(client);
  }, [client]);

  const createApiToken = useCallback(
    async (label: string) => {
      if (!client) throw new Error('尚未连接 Supabase');
      return createTriparcApiToken(client, label);
    },
    [client]
  );

  const revokeApiToken = useCallback(
    async (tokenId: string) => {
      if (!client) throw new Error('尚未连接 Supabase');
      return revokeTriparcApiToken(client, tokenId);
    },
    [client]
  );

  return {
    config,
    configured,
    keyRejected,
    signIn,
    signUp,
    signOut,
    syncNow,
    resolveKeepRemote,
    resolveKeepLocal,
    resolveSaveLocalCopy,
    listApiTokens,
    createApiToken,
    revokeApiToken,
  };
}
