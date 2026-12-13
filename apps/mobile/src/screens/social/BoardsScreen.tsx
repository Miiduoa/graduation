/* eslint-disable */
/** 依類型列出校園看板，並管理目前帳號的訂閱。 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  StyleSheet,
  Image,
  TextInput,
  Alert,
  Modal,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Switch,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../../ui/navigationTheme';
import { useSchool } from '../../state/school';
import { useAuth } from '../../state/auth';
import { isFirebaseMockMode } from '../../firebase';
import { canManageSchoolContent } from '../../ui/SchoolManagementGuard';
import {
  listBoards,
  readSubscribedBoardIds,
  isSubscribedToBoard,
  subscribeToBoard,
  unsubscribeFromBoard,
  groupBoardsByType,
  createBoard,
  CAMPUS_BOARD_TYPE_LABEL,
  type CampusBoard,
  type CampusBoardType,
} from '../../services/boards';
import { useCampusSocialStackNav } from './CampusSocialNavContext';

type RowItem = { kind: 'header'; type: CampusBoardType } | { kind: 'board'; board: CampusBoard };

const TYPE_ICON: Record<CampusBoardType, keyof typeof import('@expo/vector-icons').Ionicons.glyphMap> = {
  department: 'school-outline',
  course: 'book-outline',
  topic: 'pricetag-outline',
  anon: 'eye-off-outline',
};

export function BoardsScreen() {
  const { user, loading } = useAuth();
  const { school } = useSchool();
  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
        <ActivityIndicator color={theme.colors.accent} />
        <Text style={{ color: theme.colors.textSecondary }}>正在確認登入狀態…</Text>
      </View>
    );
  }
  return <BoardsContent key={JSON.stringify([user?.uid, school?.id])} />;
}

type SubscriptionListRead = {
  subscribedIds: ReadonlySet<string>;
  serverConfirmedIds: ReadonlySet<string>;
  writeRevisionAtDispatch: number;
  serverRevisionAtDispatch: number;
};

function BoardsContent() {
  const styles = useThemeStyleSheet(createStyles);
  const injectedNav = useCampusSocialStackNav();
  const fb = useNavigation<any>();
  const nav = injectedNav ?? fb;
  const { school } = useSchool();
  const auth = useAuth();
  const insets = useSafeAreaInsets();
  const [boards, setBoards] = useState<CampusBoard[]>([]);
  const [subscribed, setSubscribed] = useState<Set<string>>(new Set());
  const [subscriptionReady, setSubscriptionReady] = useState(false);
  const subscriptionReadyRef = useRef(false);
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const canCreate = canManageSchoolContent(auth) && !isFirebaseMockMode();
  useEffect(() => {
    if (!canCreate) setComposeOpen(false);
  }, [canCreate]);
  const [loadError, setLoadError] = useState('');
  const loadVersion = useRef(0);
  const accessGeneration = useRef(0);
  // Order query dispatch, snapshot capture, and result application.
  const serverReadRevision = useRef(0);
  // Writes still in flight per board (several may be queued while offline).
  const pendingSubscriptionCounts = useRef(new Map<string, number>());
  // Per-board write revision: only boards written after a read started keep
  // their local state; every other board still takes the server snapshot.
  const subscriptionRevision = useRef(0);
  const boardWriteRevision = useRef(new Map<string, number>());
  // Last server read that applied membership for this board.
  const boardServerAppliedRevision = useRef(new Map<string, number>());
  // Completion order is separate from dispatch order: a confirmation can
  // start before a list snapshot and still supersede it when it succeeds.
  const boardConfirmationAppliedAt = useRef(new Map<string, number>());
  // Boards whose current membership (including absence) came from a single-board server read.
  const confirmedByBoardRead = useRef(new Set<string>());
  // A list started before this board's last successful write used keepLocal.
  // After that write settles, re-check so a later server change is not dropped.
  const keepLocalFromStaleList = useRef(new Set<string>());
  const lastSettledWriteSucceeded = useRef(new Set<string>());
  // Track the failed intent behind each rollback until a from-server re-check
  // lands. A later list may still be served from cache and omit the board.
  const awaitingServerConfirm = useRef(new Map<string, number>());
  const pendingServerConfirmCounts = useRef(new Map<string, number>());
  // List membership skipped by keepLocal during reconciliation. If the
  // follow-up from-server re-check fails, a list that already included a newer
  // subscription must still be applied.
  const deferredListMembership = useRef(new Map<string, SubscriptionListRead>());
  const lastSuccessfulUnsubscribeRevision = useRef(new Map<string, number>());
  const reconcileBoardSubscriptionRef = useRef<(boardId: string, uid: string, sid: string) => void>(() => {});
  // Latest tap per board; only its outcome may roll back or alert.
  const latestIntent = useRef(new Map<string, number>());
  const intentCounter = useRef(0);
  // Boards whose current batch of in-flight writes included a failure.
  const failedSinceIdle = useRef(new Set<string>());
  // Last server-confirmed subscription set. Optimistic taps never write this;
  // a failed latest write rolls back here instead of to the previous tap.
  const confirmedSubscribedRef = useRef<Set<string>>(new Set());
  const lastConfirmedIntent = useRef(new Map<string, number>());
  // Mirrors `subscribed` synchronously so two presses before a rerender toggle
  // from the newest optimistic state instead of a stale closure.
  const subscribedRef = useRef<Set<string>>(new Set());
  const applySubscribed = useCallback((update: (previous: Set<string>) => Set<string>) => {
    const next = update(subscribedRef.current);
    subscribedRef.current = next;
    setSubscribed(next);
  }, []);
  const [pendingSubscriptions, setPendingSubscriptions] = useState<ReadonlySet<string>>(new Set());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const clearBoardAccess = useCallback(() => {
    // Writes and confirmations from this access period can still settle.
    // Invalidate their results and keep confirmation cleanup on the old map.
    accessGeneration.current += 1;
    subscriptionReadyRef.current = false;
    setSubscriptionReady(false);
    pendingServerConfirmCounts.current = new Map();
    pendingSubscriptionCounts.current.clear();
    boardWriteRevision.current.clear();
    lastSettledWriteSucceeded.current.clear();
    lastSuccessfulUnsubscribeRevision.current.clear();
    latestIntent.current.clear();
    lastConfirmedIntent.current.clear();
    failedSinceIdle.current.clear();
    awaitingServerConfirm.current.clear();
    boardServerAppliedRevision.current.clear();
    boardConfirmationAppliedAt.current.clear();
    keepLocalFromStaleList.current.clear();
    deferredListMembership.current.clear();
    confirmedByBoardRead.current.clear();
    confirmedSubscribedRef.current = new Set();
    subscribedRef.current = new Set();
    setPendingSubscriptions(new Set());
    setBoards([]);
    applySubscribed(() => new Set());
  }, [applySubscribed]);

  const applySubscriptionList = useCallback((
    membership: SubscriptionListRead,
    overlappingReconciliations: Set<string>,
    uid: string,
    sid: string,
    boardRowsSucceeded: boolean,
  ) => {
    const { serverRevisionAtDispatch, subscribedIds, serverConfirmedIds } = membership;
    const keepLocal = new Set(pendingSubscriptionCounts.current.keys());
    for (const id of awaitingServerConfirm.current.keys()) overlappingReconciliations.add(id);
    for (const id of pendingServerConfirmCounts.current.keys()) overlappingReconciliations.add(id);
    // Both successful and failed writes can settle before a list spanning
    // the write and its confirmation finishes.
    for (const [id, revision] of boardWriteRevision.current) {
      if (revision > membership.writeRevisionAtDispatch) overlappingReconciliations.add(id);
    }
    // Keep the entire overlap out of list sequencing, including omissions
    // that agree with a rollback while a server confirmation is in flight.
    for (const id of overlappingReconciliations) keepLocal.add(id);
    for (const [id, appliedAt] of boardConfirmationAppliedAt.current) {
      if (appliedAt > serverRevisionAtDispatch) keepLocal.add(id);
    }
    // A server list dispatched after the writes settled and the latest
    // single-board confirmation applied can publish positive membership.
    // Keep the overlap out of list sequencing so an in-flight single-board
    // read can still apply.
    const keepLocalMembership = new Set(keepLocal);
    for (const id of serverConfirmedIds) {
      if (
        keepLocal.has(id) &&
        !pendingSubscriptionCounts.current.has(id) &&
        (boardWriteRevision.current.get(id) ?? 0) <= membership.writeRevisionAtDispatch &&
        (boardConfirmationAppliedAt.current.get(id) ?? 0) <= serverRevisionAtDispatch
      ) {
        keepLocalMembership.delete(id);
        deferredListMembership.current.delete(id);
      }
    }
    const tracked = new Set([
      ...subscribedIds,
      ...keepLocal,
      ...subscribedRef.current,
      ...confirmedSubscribedRef.current,
      ...boardWriteRevision.current.keys(),
    ]);
    // Until the board read succeeds, only server-confirmed entries can
    // update membership, the rollback baseline, or read sequencing.
    const deferredMembership = new Set<string>();
    if (!boardRowsSucceeded) {
      for (const id of tracked) {
        if (!serverConfirmedIds.has(id) && !keepLocal.has(id)) {
          deferredMembership.add(id);
          keepLocalMembership.add(id);
        }
      }
    }
    const immediateIds = boardRowsSucceeded ? subscribedIds : serverConfirmedIds;
    const nextConfirmed = new Set(immediateIds);
    for (const id of keepLocalMembership) {
      if (confirmedSubscribedRef.current.has(id)) nextConfirmed.add(id);
      else nextConfirmed.delete(id);
    }
    confirmedSubscribedRef.current = nextConfirmed;
    const applied = ++serverReadRevision.current;
    const markListApplied = (id: string) => {
      boardServerAppliedRevision.current.set(id, applied);
      confirmedByBoardRead.current.delete(id);
      deferredListMembership.current.delete(id);
    };
    for (const id of tracked) {
      if (!keepLocal.has(id) && !deferredMembership.has(id)) markListApplied(id);
    }
    applySubscribed((previous) => {
      const next = new Set(immediateIds);
      for (const id of keepLocalMembership) {
        if (previous.has(id)) next.add(id);
        else next.delete(id);
      }
      return next;
    });
    for (const id of keepLocal) {
      keepLocalFromStaleList.current.add(id);
      // A list superseded by a single-board confirmation can trigger a
      // new server read. Only that successful read can replace the
      // confirmed state during reconciliation.
      if (
        keepLocalMembership.has(id) &&
        !confirmedByBoardRead.current.has(id) &&
        (boardConfirmationAppliedAt.current.get(id) ?? 0) <= membership.serverRevisionAtDispatch
      ) {
        deferredListMembership.current.set(id, membership);
      }
      // Recheck overlaps regardless of membership: a pending confirmation
      // can still change the state, even when the list agrees with the rollback.
      // An omission from the capped list cannot establish cancellation on its own.
      const listed = subscribedIds.has(id);
      const listClaimsUnkeptSubscription = listed && !nextConfirmed.has(id);
      const listOmitsConfirmed = !listed && nextConfirmed.has(id) && confirmedByBoardRead.current.has(id);
      const needsConfirmation =
        overlappingReconciliations.has(id) ||
        listClaimsUnkeptSubscription ||
        (!listOmitsConfirmed && lastSettledWriteSucceeded.current.has(id));
      if (!pendingSubscriptionCounts.current.has(id) && needsConfirmation) {
        keepLocalFromStaleList.current.delete(id);
        void reconcileBoardSubscriptionRef.current(id, uid, sid);
      }
    }
    if (deferredMembership.size === 0) return;
    return () => {
      const applicableIds = [...deferredMembership].filter((id) =>
        !pendingSubscriptionCounts.current.has(id) &&
        !pendingServerConfirmCounts.current.has(id) &&
        (boardWriteRevision.current.get(id) ?? 0) <= membership.writeRevisionAtDispatch &&
        (boardConfirmationAppliedAt.current.get(id) ?? 0) <= serverRevisionAtDispatch
      );
      if (applicableIds.length === 0) return;
      const applyMembership = (previous: Set<string>) => {
        const next = new Set(previous);
        for (const id of applicableIds) {
          if (subscribedIds.has(id)) next.add(id);
          else next.delete(id);
        }
        return next;
      };
      confirmedSubscribedRef.current = applyMembership(confirmedSubscribedRef.current);
      for (const id of applicableIds) markListApplied(id);
      applySubscribed(applyMembership);
    };
  }, [applySubscribed]);

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    const generation = accessGeneration.current;
    const isCurrent = () =>
      loadVersion.current === version && accessGeneration.current === generation;
    const finishLoading = () => {
      if (loadVersion.current !== version) return;
      setLoading(false);
      setRefreshing(false);
    };
    const handleError = (cause: unknown) => {
      if (!isCurrent()) return;
      const code = (cause as { code?: string })?.code ?? '';
      if (code.endsWith('permission-denied') || code.endsWith('unauthenticated')) {
        clearBoardAccess();
      }
      finishLoading();
      setLoadError('暫時無法更新看板。請確認網路與登入狀態，再試一次。');
    };

    setLoadError('');
    try {
      const uid = auth.user?.uid;
      const sid = school?.id;
      if (isFirebaseMockMode() || !sid || !uid) {
        clearBoardAccess();
        return;
      }
      const writeRevisionAtDispatch = subscriptionRevision.current;
      const serverRevisionAtDispatch = serverReadRevision.current;
      const overlappingReconciliations = new Set([
        ...awaitingServerConfirm.current.keys(),
        ...pendingServerConfirmCounts.current.keys(),
      ]);
      let boardRowsSucceeded = false;
      let subscriptionListSucceeded = false;
      let applyDeferredMembership: (() => void) | undefined;
      const completeSubscriptionLoad = () => {
        if (!boardRowsSucceeded || !subscriptionListSucceeded) return;
        applyDeferredMembership?.();
        subscriptionReadyRef.current = true;
        setSubscriptionReady(true);
      };
      // Apply each result on arrival. Either read can revoke access to both.
      await Promise.all([
        listBoards(sid, 120).then((rows) => {
          if (!isCurrent()) return;
          boardRowsSucceeded = true;
          setBoards(rows);
          completeSubscriptionLoad();
        }).catch(handleError),
        readSubscribedBoardIds(uid, sid).then(({ ids, serverConfirmedIds }) => {
          if (!isCurrent()) return;
          applyDeferredMembership = applySubscriptionList({
            subscribedIds: new Set(ids),
            serverConfirmedIds: new Set(serverConfirmedIds),
            writeRevisionAtDispatch,
            serverRevisionAtDispatch,
          }, overlappingReconciliations, uid, sid, boardRowsSucceeded);
          subscriptionListSucceeded = true;
          completeSubscriptionLoad();
        }).catch(handleError),
      ]);
    } catch (cause) {
      handleError(cause);
    } finally {
      finishLoading();
    }
  }, [school?.id, auth.user?.uid, applySubscriptionList, clearBoardAccess]);

  // Re-read one board's subscription after a failed write without touching the
  // list refresh pipeline (loadVersion, error banner, spinner), so an in-flight
  // pull-to-refresh is never discarded. Best effort: errors keep the rollback.
  const reconcileBoardSubscription = useCallback(async (boardId: string, uid: string, sid: string) => {
    const revisionAtRead = subscriptionRevision.current;
    const readRevision = ++serverReadRevision.current;
    // latestIntent only moves forward and is never restored after a failed
    // write, so an older re-read cannot clobber a newer one for this board.
    const intentAtStart = latestIntent.current.get(boardId);
    const deferredMembership = deferredListMembership.current.get(boardId);
    const generation = accessGeneration.current;
    const pending = pendingServerConfirmCounts.current;
    // Only a successful confirmation occupies the sequence. A newer query that
    // fails must not discard an older successful result.
    const canApply = () =>
      mounted.current &&
      accessGeneration.current === generation &&
      !pendingSubscriptionCounts.current.has(boardId) &&
      (boardWriteRevision.current.get(boardId) ?? -1) <= revisionAtRead &&
      (boardServerAppliedRevision.current.get(boardId) ?? 0) < readRevision &&
      latestIntent.current.get(boardId) === intentAtStart;
    pending.set(boardId, (pending.get(boardId) ?? 0) + 1);
    try {
      // Read this board only. listSubscribedBoardIds is capped at 100 and
      // must not treat a missing id as "unsubscribed".
      const serverSubscribed = await isSubscribedToBoard(uid, sid, boardId, { fromServer: true });
      if (!canApply()) return;
      boardServerAppliedRevision.current.set(boardId, readRevision);
      boardConfirmationAppliedAt.current.set(boardId, ++serverReadRevision.current);
      const nextConfirmed = new Set(confirmedSubscribedRef.current);
      if (serverSubscribed) nextConfirmed.add(boardId);
      else nextConfirmed.delete(boardId);
      confirmedByBoardRead.current.add(boardId);
      confirmedSubscribedRef.current = nextConfirmed;
      awaitingServerConfirm.current.delete(boardId);
      // A successful server read supersedes any list deferred for this board,
      // including one held by a newer confirmation that is still in flight.
      deferredListMembership.current.delete(boardId);
      applySubscribed((previous) => {
        if (previous.has(boardId) === serverSubscribed) return previous;
        const next = new Set(previous);
        if (serverSubscribed) next.add(boardId);
        else next.delete(boardId);
        return next;
      });
    } catch {
      if (!canApply() || deferredListMembership.current.get(boardId) !== deferredMembership) return;
      deferredListMembership.current.delete(boardId);
      if (
        deferredMembership?.serverConfirmedIds.has(boardId) &&
        deferredMembership.writeRevisionAtDispatch >= (lastSuccessfulUnsubscribeRevision.current.get(boardId) ?? 0) &&
        lastSettledWriteSucceeded.current.has(boardId) &&
        !confirmedSubscribedRef.current.has(boardId)
      ) {
        const nextConfirmed = new Set(confirmedSubscribedRef.current);
        nextConfirmed.add(boardId);
        confirmedSubscribedRef.current = nextConfirmed;
        applySubscribed((previous) => {
          if (previous.has(boardId)) return previous;
          const next = new Set(previous);
          next.add(boardId);
          return next;
        });
        return;
      }
      // Keep the current membership; the next refresh will reconcile.
    } finally {
      const remaining = (pending.get(boardId) ?? 1) - 1;
      if (remaining > 0) pending.set(boardId, remaining);
      else pending.delete(boardId);
    }
  }, [applySubscribed]);
  reconcileBoardSubscriptionRef.current = reconcileBoardSubscription;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
  }, [load]);

  useEffect(() => {
    setLoading(true);
    void load();
    return () => {
      loadVersion.current += 1;
    };
  }, [load]);

  const q = filter.trim().toLowerCase();
  const visibleBoards = useMemo(
    () =>
      q
        ? boards.filter((b) =>
            `${b.name} ${b.slug ?? ''} ${b.rules ?? ''}`.toLowerCase().includes(q),
          )
        : boards,
    [boards, q],
  );

  const items = useMemo<RowItem[]>(() => {
    const grouped = groupBoardsByType(visibleBoards);
    const order: CampusBoardType[] = ['department', 'course', 'topic', 'anon'];
    const out: RowItem[] = [];
    for (const t of order) {
      const arr = grouped[t];
      if (!arr || arr.length === 0) continue;
      out.push({ kind: 'header', type: t });
      arr.forEach((b) => out.push({ kind: 'board', board: b }));
    }
    return out;
  }, [visibleBoards]);

  const onToggleSubscribe = useCallback(
    async (b: CampusBoard) => {
      const uid = auth.user?.uid;
      const sid = school?.id;
      if (!uid || !sid || isFirebaseMockMode()) {
        if (!uid) Alert.alert('請登入', '登入後即可訂閱看板');
        return;
      }
      if (!subscriptionReadyRef.current && !boardServerAppliedRevision.current.has(b.id)) return;
      const generation = accessGeneration.current;
      const wasSub = subscribedRef.current.has(b.id);
      const target = !wasSub;
      const intent = ++intentCounter.current;
      latestIntent.current.set(b.id, intent);
      pendingSubscriptionCounts.current.set(b.id, (pendingSubscriptionCounts.current.get(b.id) ?? 0) + 1);
      subscriptionRevision.current += 1;
      boardWriteRevision.current.set(b.id, subscriptionRevision.current);
      setPendingSubscriptions(new Set(pendingSubscriptionCounts.current.keys()));
      applySubscribed((previous) => {
        const next = new Set(previous);
        if (target) next.add(b.id);
        else next.delete(b.id);
        return next;
      });
      let failed = false;
      try {
        // Writes are not blocked while pending: offline Firestore queues them in
        // order, so the student can still undo a mistaken tap before reconnecting.
        if (wasSub) await unsubscribeFromBoard(uid, sid, b.id);
        else await subscribeToBoard(uid, sid, b.id);
      } catch (error: any) {
        if (!mounted.current || accessGeneration.current !== generation) return;
        failed = true;
        failedSinceIdle.current.add(b.id);
        const isLatest = latestIntent.current.get(b.id) === intent;
        // Do not restore boardWriteRevision on failure: a list read that
        // started during this write may still be carrying an unconfirmed
        // cache snapshot, and must not overwrite the rollback later.
        // A delayed failure from the previous user/school must not alert or
        // revert the currently mounted student's board subscriptions. An older
        // failure is superseded by the student's newer tap on the same board.
        if (isLatest) {
          applySubscribed((previous) => {
            const next = new Set(previous);
            if (confirmedSubscribedRef.current.has(b.id)) next.add(b.id);
            else next.delete(b.id);
            return next;
          });
          Alert.alert('訂閱失敗', error?.message ?? String(error));
        }
      }
      if (!mounted.current || accessGeneration.current !== generation) return;

      const latestBoardIntent = latestIntent.current.get(b.id);
      const remaining = (pendingSubscriptionCounts.current.get(b.id) ?? 1) - 1;
      if (remaining > 0) pendingSubscriptionCounts.current.set(b.id, remaining);
      else pendingSubscriptionCounts.current.delete(b.id);
      // A list started during any pending write still needs keepLocal
      // after that write settles, including when a newer tap settled first.
      const settledRevision = ++subscriptionRevision.current;
      boardWriteRevision.current.set(b.id, settledRevision);
      if (latestBoardIntent === intent) {
        if (failed) {
          lastSettledWriteSucceeded.current.delete(b.id);
          awaitingServerConfirm.current.set(b.id, intent);
        } else {
          lastSettledWriteSucceeded.current.add(b.id);
          awaitingServerConfirm.current.delete(b.id);
        }
      }
      if (!failed && (lastConfirmedIntent.current.get(b.id) ?? 0) < intent) {
        lastConfirmedIntent.current.set(b.id, intent);
        confirmedByBoardRead.current.delete(b.id);
        const nextConfirmed = new Set(confirmedSubscribedRef.current);
        if (target) nextConfirmed.add(b.id);
        else {
          nextConfirmed.delete(b.id);
          lastSuccessfulUnsubscribeRevision.current.set(b.id, settledRevision);
        }
        confirmedSubscribedRef.current = nextConfirmed;
        // Once the latest tap has failed, its rollback follows the newest
        // successful write, including earlier writes that settle afterward.
        const failedIntent = awaitingServerConfirm.current.get(b.id);
        if (failedIntent !== undefined && failedIntent === latestBoardIntent) {
          applySubscribed((previous) => {
            const next = new Set(previous);
            if (target) next.add(b.id);
            else next.delete(b.id);
            return next;
          });
        }
      }
      setPendingSubscriptions(new Set(pendingSubscriptionCounts.current.keys()));
      // The rollback above is only the pre-tap guess; a snapshot taken during
      // the write may have included the unconfirmed local change. Re-read the
      // server once this board has no writes left in flight, even if the last
      // write to settle succeeded but an earlier one in the batch failed.
      if (!pendingSubscriptionCounts.current.has(b.id)) {
        if (failedSinceIdle.current.delete(b.id)) {
          void reconcileBoardSubscription(b.id, uid, sid);
        } else if (!failed && keepLocalFromStaleList.current.delete(b.id)) {
          // The in-flight list kept the pre-write local state. Re-read so a
          // later server change (for example another device re-subscribing)
          // is not dropped after this successful write.
          void reconcileBoardSubscription(b.id, uid, sid);
        }
      }
    },
    [auth.user?.uid, school?.id, applySubscribed, reconcileBoardSubscription],
  );

  if (!auth.user?.uid) {
    return (
      <View style={styles.center}>
        <Text style={{ color: theme.colors.textSecondary }}>請先登入以瀏覽看板</Text>
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + insets.bottom }]}>
      <View style={styles.searchBox}>
        <Ionicons name="search" size={16} color={theme.colors.muted} />
        <TextInput
          value={filter}
          onChangeText={setFilter}
          placeholder="搜尋看板"
          placeholderTextColor={theme.colors.muted}
          style={styles.searchInput}
        />
        {filter.length > 0 && (
          <Pressable onPress={() => setFilter('')}>
            <Ionicons name="close-circle" size={16} color={theme.colors.muted} />
          </Pressable>
        )}
      </View>

      {!!loadError && (
        <View style={{ padding: 16, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: theme.colors.textSecondary }}>
            {loadError}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void onRefresh()}
            style={{ paddingVertical: 10 }}
          >
            <Text style={{ color: theme.colors.accent, fontWeight: '600' }}>重新讀取看板</Text>
          </Pressable>
        </View>
      )}
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.accent} />
        </View>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          data={items}
          keyExtractor={(it, idx) =>
            it.kind === 'header' ? `h_${it.type}` : `b_${it.board.id}_${idx}`
          }
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ListEmptyComponent={
            loadError ? null : (
              <View style={styles.emptyWrap}>
                <Ionicons name="layers-outline" size={36} color={theme.colors.textSecondary} />
                <Text style={styles.emptyTitle}>
                  {boards.length === 0 ? '尚無任何看板' : '沒有符合條件的看板'}
                </Text>
                <Text style={styles.emptyDesc}>
                  {boards.length === 0
                    ? (canCreate ? '你可以建立看板，邀請同學一起討論。' : '校方建立看板後，就能在這裡瀏覽。')
                    : '試試其他關鍵字，或清除搜尋。'}
                </Text>
              </View>
            )
          }
          ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
          renderItem={({ item }) => {
            if (item.kind === 'header') {
              return (
                <View style={styles.sectionHeader}>
                  <Ionicons name={TYPE_ICON[item.type]} size={14} color={theme.colors.textSecondary} />
                  <Text style={styles.sectionHeaderTxt}>{CAMPUS_BOARD_TYPE_LABEL[item.type]}</Text>
                </View>
              );
            }
            const b = item.board;
            const isSub = subscribed.has(b.id);
            const isPending = pendingSubscriptions.has(b.id);
            // A partial load can establish membership for individual boards.
            const canToggleSubscription = subscriptionReady || boardServerAppliedRevision.current.has(b.id);
            const subscriptionLabel = canToggleSubscription ? (isSub ? '已訂閱' : '訂閱') : '訂閱狀態未確認';
            return (
              <Pressable
                style={styles.row}
                onPress={() =>
                  nav?.navigate?.('BoardDetail' as never, {
                    boardId: b.id,
                    boardName: b.name,
                    defaultAnonymous: b.defaultAnonymous,
                  })
                }
              >
                {b.coverImage ? (
                  <Image source={{ uri: b.coverImage }} style={styles.cover} />
                ) : (
                  <View style={[styles.cover, styles.coverFallback]}>
                    <Ionicons name={TYPE_ICON[(b.type ?? 'topic') as CampusBoardType]} size={22} color={theme.colors.textSecondary} />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <View style={styles.rowTitleLine}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {b.name}
                    </Text>
                    {(b.requiresSignedPosts === true || b.defaultAnonymous) ? (
                      <View style={styles.anonChip}>
                        <Ionicons name={b.requiresSignedPosts === true ? "person" : "eye-off"} size={10} color={theme.colors.textSecondary} />
                        <Text style={styles.anonChipTxt}>{b.requiresSignedPosts === true ? '發文必須署名' : '匿名'}</Text>
                      </View>
                    ) : null}
                  </View>
                  {b.rules ? (
                    <Text numberOfLines={2} style={styles.rulePreview}>
                      {b.rules}
                    </Text>
                  ) : (
                    <Text style={styles.subtle}>{CAMPUS_BOARD_TYPE_LABEL[(b.type ?? 'topic') as CampusBoardType]}板</Text>
                  )}
                </View>
                <Pressable
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`${canToggleSubscription && isSub ? '取消訂閱' : subscriptionLabel}${b.name}`}
                  accessibilityHint={canToggleSubscription
                    ? (isPending ? '正在同步訂閱狀態，可再點一次撤銷' : '向伺服器更新本校看板訂閱')
                    : '重新讀取看板以取得訂閱狀態'}
                  accessibilityState={{ busy: isPending, disabled: !canToggleSubscription }}
                  disabled={!canToggleSubscription}
                  onPress={(e) => {
                    e?.stopPropagation?.();
                    void onToggleSubscribe(b);
                  }}
                  style={[styles.subBtn, isSub && styles.subBtnOn, (isPending || !canToggleSubscription) && { opacity: 0.65 }]}
                >
                  <Ionicons
                    name={isSub ? 'notifications' : 'notifications-outline'}
                    size={14}
                    color={isSub ? theme.colors.onAccent : theme.colors.accent}
                  />
                  <Text style={[styles.subBtnTxt, isSub && { color: theme.colors.onAccent }]}>
                    {subscriptionLabel}
                  </Text>
                </Pressable>
              </Pressable>
            );
          }}
        />
      )}

      {canCreate && (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="建立新看板"
            style={[styles.fab, { bottom: insets.bottom + TAB_BAR_CONTENT_BOTTOM_PADDING + 16 }]}
            onPress={() => setComposeOpen(true)}
          >
            <Ionicons name="add" size={24} color={theme.colors.onAccent} />
          </Pressable>

          <CreateBoardModal
            visible={composeOpen}
            existingNames={boards.map((b) => b.name)}
            onDismiss={() => setComposeOpen(false)}
            onCreated={async () => {
              setComposeOpen(false);
              await load();
            }}
            onOpenBoard={(created) => {
              setComposeOpen(false);
              void load();
              nav?.navigate?.('BoardDetail' as never, {
                boardId: created.id,
                boardName: created.name,
                defaultAnonymous: created.defaultAnonymous,
              });
            }}
          />
        </>
      )}
    </View>
  );
}

// ─── CreateBoardModal ──────────────────────────────────────

type CreateBoardResult =
  | { kind: 'duplicate' }
  | { kind: 'denied' }
  | { kind: 'unknown' }
  | { kind: 'created'; id: string; name: string; defaultAnonymous: boolean };

const BOARD_VERIFY_LIMIT = 120;

const sameBoardName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('zh-TW') === b.trim().toLocaleLowerCase('zh-TW');

/** Rejections the rules definitely refused; anything else may have been written. */
function isBoardWriteRefused(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /(permission-denied|unauthenticated|invalid-argument)$/.test(code);
}

function CreateBoardModal(props: {
  visible: boolean;
  existingNames: string[];
  onDismiss: () => void;
  onCreated: () => void;
  onOpenBoard: (created: { id: string; name: string; defaultAnonymous: boolean }) => void;
}) {
  const styles = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const { school } = useSchool();
  const [name, setName] = useState('');
  const [type, setType] = useState<CampusBoardType>('topic');
  const [rules, setRules] = useState('');
  const [anon, setAnon] = useState(false);
  const [requiresSignedPosts, setRequiresSignedPosts] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CreateBoardResult | null>(null);

  useEffect(() => {
    if (!props.visible) {
      setName('');
      setRules('');
      setType('topic');
      setAnon(false);
      setRequiresSignedPosts(false);
      setResult(null);
    }
  }, [props.visible]);

  useEffect(() => {
    setAnon(type === 'anon');
  }, [type]);

  const submit = async () => {
    if (pending.current || !canManageSchoolContent(auth)) return;
    const uid = auth.user?.uid;
    const sid = school?.id;
    if (!uid || !sid || isFirebaseMockMode()) {
      Alert.alert(
        '無法建立',
        isFirebaseMockMode() ? '模擬模式下無法寫入 Firestore' : '需要登入並選擇學校',
      );
      return;
    }
    if (name.trim().length < 2) {
      Alert.alert('看板名稱', '請至少 2 個字');
      return;
    }
    if (busy || result?.kind === 'created' || result?.kind === 'unknown') return;
    if (props.existingNames.some((existing) => sameBoardName(existing, name))) {
      setResult({ kind: 'duplicate' });
      return;
    }
    setResult(null);
    pending.current = true;
    setBusy(true);
    try {
      const id = await createBoard({
        schoolId: sid,
        name: name.trim(),
        type,
        rules: rules.trim(),
        defaultAnonymous: !requiresSignedPosts && anon,
        ...(requiresSignedPosts && { requiresSignedPosts: true }),
        createdBy: uid,
      });
      if (!mounted.current) return;
      setResult({
        kind: 'created',
        id,
        name: name.trim(),
        defaultAnonymous: !requiresSignedPosts && anon,
      });
    } catch (e: unknown) {
      if (mounted.current)
        setResult(isBoardWriteRefused(e) ? { kind: 'denied' } : { kind: 'unknown' });
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  // An unconfirmed write is checked by rereading the school's boards, never by resending.
  const verify = async () => {
    const uid = auth.user?.uid;
    const sid = school?.id;
    if (!uid || !sid || busy) return;
    setBusy(true);
    try {
      const rows = await listBoards(sid, BOARD_VERIFY_LIMIT);
      const match = rows.find((b) => b.createdBy === uid && sameBoardName(b.name, name));
      if (match) {
        setResult({
          kind: 'created',
          id: match.id,
          name: match.name,
          defaultAnonymous: match.defaultAnonymous === true,
        });
      } else if (rows.length < BOARD_VERIFY_LIMIT) {
        // The full list was read and the board is not there: the form may be sent again.
        setResult(null);
      }
    } catch {
      // Still unknown; keep the form locked.
    } finally {
      setBusy(false);
    }
  };
  // Closing after a write (confirmed or not) refreshes the list so the new board is not missed.
  const dismiss =
    result?.kind === 'created' || result?.kind === 'unknown' ? props.onCreated : props.onDismiss;
  const resultTitle =
    result?.kind === 'duplicate'
      ? '看板名稱已被使用'
      : result?.kind === 'denied'
        ? '目前無法建立看板'
        : result?.kind === 'unknown'
          ? '確認看板建立結果'
          : result?.kind === 'created'
            ? `${result.name}已建立`
            : '';

  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="formSheet" onRequestClose={dismiss}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.colors.bg }}>
        <ScrollView contentContainerStyle={{ padding: theme.layout.screenPadding }}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>建立看板</Text>
            <Pressable hitSlop={8} accessibilityRole="button" accessibilityLabel="關閉" onPress={dismiss}>
              <Ionicons name="close" size={22} color={theme.colors.textSecondary} />
            </Pressable>
          </View>
          {result ? (
            <View
              testID="create-board-result"
              accessibilityRole={result.kind === 'created' ? undefined : 'alert'}
              accessibilityLiveRegion="polite"
              style={[
                styles.resultCard,
                result.kind !== 'created' && { borderColor: theme.colors.danger },
              ]}
            >
              <Text
                style={[
                  styles.resultTitle,
                  { color: result.kind === 'created' ? theme.colors.text : theme.colors.danger },
                ]}
              >
                {resultTitle}
              </Text>
              {result.kind === 'created' ? (
                <View style={styles.resultActions}>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.secondaryBtn}
                    onPress={() => props.onOpenBoard(result)}
                  >
                    <Text style={styles.secondaryBtnTxt}>開啟看板</Text>
                  </Pressable>
                </View>
              ) : result.kind === 'unknown' ? (
                <View style={styles.resultActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityHint="重新讀取看板清單，確認這個看板是否已建立，避免重複建立。"
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    style={styles.secondaryBtn}
                    onPress={() => void verify()}
                  >
                    <Text style={styles.secondaryBtnTxt}>查證結果</Text>
                  </Pressable>
                </View>
              ) : result.kind === 'denied' ? (
                <View style={styles.resultActions}>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.secondaryBtn}
                    onPress={props.onDismiss}
                  >
                    <Text style={styles.secondaryBtnTxt}>選擇看板</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}
          <Text style={styles.fieldLabel}>看板名稱</Text>
          <TextInput
            value={name}
            accessibilityLabel="看板名稱"
            editable={result?.kind !== 'created' && result?.kind !== 'unknown'}
            onChangeText={(value) => {
              setName(value);
              if (result?.kind === 'duplicate') setResult(null);
            }}
            placeholder="例：資工系 / 程式甘苦談 / 校隊招新"
            placeholderTextColor={theme.colors.muted}
            style={styles.input}
            maxLength={32}
          />

          <Text style={styles.fieldLabel}>類型</Text>
          <View style={styles.typeRow}>
            {(['department', 'course', 'topic', 'anon'] as CampusBoardType[]).map((t) => {
              const on = type === t;
              return (
                <Pressable
                  key={t}
                  onPress={() => setType(t)}
                  style={[styles.typeChip, on && styles.typeChipOn]}
                >
                  <Ionicons
                    name={TYPE_ICON[t]}
                    size={14}
                    color={on ? theme.colors.onAccent : theme.colors.textSecondary}
                  />
                  <Text style={[styles.typeChipTxt, on && { color: theme.colors.onAccent }]}>
                    {CAMPUS_BOARD_TYPE_LABEL[t]}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.switchRow}>
            <Text style={[styles.fieldLabel, { flex: 1 }]}>發文必須署名</Text>
            <Switch
              accessibilityLabel="發文必須署名"
              value={requiresSignedPosts}
              disabled={busy}
              onValueChange={setRequiresSignedPosts}
            />
          </View>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>預設匿名發文</Text>
              <Text style={styles.hintMuted}>開啟後此看板的發文預設「匿名」</Text>
            </View>
            <Switch
              accessibilityLabel="預設匿名發文"
              value={!requiresSignedPosts && anon}
              disabled={busy || requiresSignedPosts}
              onValueChange={setAnon}
            />
          </View>

          <Text style={styles.fieldLabel}>看板規則（選填）</Text>
          <TextInput
            value={rules}
            onChangeText={setRules}
            placeholder="例：請以友善與尊重為原則，請勿張貼商業廣告。"
            placeholderTextColor={theme.colors.muted}
            multiline
            style={[styles.input, styles.inputMulti]}
            maxLength={400}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="建立看板"
            accessibilityState={{
              disabled: busy || result?.kind === 'created' || result?.kind === 'unknown',
            }}
            style={[
              styles.primaryBtn,
              (busy || result?.kind === 'created' || result?.kind === 'unknown') && {
                opacity: 0.6,
              },
            ]}
            disabled={busy || result?.kind === 'created' || result?.kind === 'unknown'}
            onPress={submit}
          >
            {busy ? (
              <ActivityIndicator color={theme.colors.onAccent} />
            ) : (
              <Text style={styles.primaryBtnTxt}>建立看板</Text>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.bg, paddingHorizontal: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: theme.space.md,
    marginBottom: theme.space.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  searchInput: { flex: 1, color: theme.colors.text, fontSize: 14, paddingVertical: 0 },

  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 4,
    paddingVertical: 6,
    marginTop: theme.space.md,
  },
  sectionHeaderTxt: {
    color: theme.colors.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  cover: { width: 52, height: 52, borderRadius: theme.radius.sm },
  coverFallback: {
    backgroundColor: theme.colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowTitle: { fontSize: 15, fontWeight: '700', color: theme.colors.text },
  anonChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: theme.colors.bg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  anonChipTxt: { fontSize: 11, color: theme.colors.textSecondary, fontWeight: '700' },
  rulePreview: { fontSize: 12, color: theme.colors.textSecondary, marginTop: 4, lineHeight: 16 },
  subtle: { fontSize: 11, color: theme.colors.muted, marginTop: 4 },

  subBtn: {
    flexDirection: 'row',
    minHeight: 44,
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.colors.accent,
  },
  subBtnOn: { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent },
  subBtnTxt: { color: theme.colors.accent, fontSize: 11, fontWeight: '700' },

  emptyWrap: { alignItems: 'center', padding: 32, gap: 6 },
  emptyTitle: { color: theme.colors.text, fontWeight: '700', fontSize: 15, marginTop: 8 },
  emptyDesc: { color: theme.colors.textSecondary, fontSize: 12, textAlign: 'center' },

  fab: {
    position: 'absolute',
    right: 16,
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },

  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.space.md,
  },
  modalTitle: { fontSize: 18, fontWeight: '700', color: theme.colors.text },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.text,
    marginTop: theme.space.md,
    marginBottom: 6,
  },
  hintMuted: { fontSize: 12, color: theme.colors.textSecondary, marginTop: 2 },
  resultCard: {
    gap: 12,
    padding: 16,
    marginBottom: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  resultTitle: { fontSize: 16, lineHeight: 24, fontWeight: '600' },
  resultActions: { flexDirection: 'row', gap: 8 },
  secondaryBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnTxt: { fontSize: 14, fontWeight: '600', color: theme.colors.text },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: theme.colors.text,
    fontSize: 14,
  },
  inputMulti: { minHeight: 92, textAlignVertical: 'top' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: theme.space.md,
  },
  typeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  typeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: theme.colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  typeChipOn: { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent },
  typeChipTxt: { fontSize: 12, color: theme.colors.textSecondary, fontWeight: '700' },

  primaryBtn: {
    marginTop: theme.space.xl,
    backgroundColor: theme.colors.accent,
    paddingVertical: 14,
    borderRadius: theme.radius.md,
    alignItems: 'center',
  },
  primaryBtnTxt: { color: theme.colors.onAccent, fontWeight: '700', fontSize: 16 },
});

export default BoardsScreen;
