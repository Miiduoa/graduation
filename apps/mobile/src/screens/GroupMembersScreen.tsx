/**
 * 群組成員（Figma R923–R958）。名單 → 管理 → 更改角色／移除 → 確認 → 結果，每一步分開；
 * 兩段寫入只完成一段時顯示「需要重新確認」，不當成成功。擁有權轉讓仍走伺服器 callable。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import {
  ActionButton,
  ActionFooter,
  ButtonPair,
  EntryGroup,
  EntryRow,
  FieldInput,
  FieldPicker,
  PageTitle,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
  TaskCard,
  type SummaryRowProps,
} from '../ui/kit';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { theme } from '../ui/theme';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { getDb, isFirebaseMockMode } from '../firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  setDoc,
  deleteDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { useAsyncList } from '../hooks/useAsyncList';
import { loadClubRoster } from '../services/clubRoster';
import { fetchSchoolDirectoryProfiles } from '../services/memberDirectory';
import {
  createGroupOwnershipOrigin,
  isGroupOwnershipOriginCurrent,
  transferGroupOwnership,
  transferGroupOwnershipErrorMessage,
  type GroupOwnershipOrigin,
} from '../services/groupOwnership';
import {
  GroupOwnershipStatePage,
  type GroupOwnershipView,
} from '../components/groups/GroupOwnershipStatePage';
import {
  classifyGroupOwnershipFailure,
  groupOwnershipRoleAfter,
} from '@campus/shared/src/groupOwnershipStates';

type MemberRole = 'admin' | 'owner' | 'instructor' | 'moderator' | 'member';

type ManageStep =
  | 'manage'
  | 'role'
  | 'confirm-role'
  | 'role-done'
  | 'role-partial'
  | 'remove'
  | 'remove-done'
  | 'remove-partial'
  | 'info';

type Member = {
  uid: string;
  publicName?: string;
  role?: MemberRole;
  status?: string;
  joinedAt?: any;
};

type UserProfile = {
  uid: string;
  displayName?: string | null;
  department?: string | null;
  avatarUrl?: string | null;
};

type Group = {
  id: string;
  type: 'course' | 'club' | 'admin';
  name: string;
  createdBy?: string;
};

function getRoleLabel(role?: string): string {
  switch (role) {
    case 'owner':
      return '擁有者';
    case 'instructor':
      return '教師';
    case 'admin':
    case 'moderator':
      return '管理員';
    case 'member':
    default:
      return '成員';
  }
}

export function GroupMembersScreen(props: any) {
  const nav = props?.navigation;
  const groupId: string | undefined = props?.route?.params?.groupId;
  const auth = useAuth();
  const { school } = useSchool();
  const db = getDb();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'instructors' | 'members'>('all');
  const [managingMember, setManagingMember] = useState<string | null>(null);
  const [manageStep, setManageStep] = useState<ManageStep>('manage');
  const [draftRole, setDraftRole] = useState<MemberRole>('member');
  const [writing, setWriting] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  /** Snapshot of the member the last write touched, so a result survives the reload. */
  const [written, setWritten] = useState<{ uid: string; name: string; from?: string; to?: string } | null>(
    null,
  );
  const s = useThemeStyleSheet(createStyles);
  const [transferringOwnership, setTransferringOwnership] = useState(false);
  const [pendingTransferTarget, setPendingTransferTarget] = useState<string | null>(null);
  const [ownershipView, setOwnershipView] = useState<GroupOwnershipView | null>(null);
  const ownershipInFlight = useRef(false);
  const ownershipGeneration = useRef(0);
  const ownershipMounted = useRef(true);
  useEffect(() => {
    ownershipMounted.current = true;
    ownershipGeneration.current += 1;
    // New scope gets a clean transfer UI; in-flight origins keep their own operationId.
    // A transfer still running for the old scope is shown as stale (R943), never applied.
    setOwnershipView(ownershipInFlight.current ? { kind: 'stale' } : null);
    ownershipInFlight.current = false;
    setTransferringOwnership(false);
    setPendingTransferTarget(null);
    setManagingMember(null);
    return () => {
      ownershipMounted.current = false;
      ownershipGeneration.current += 1;
    };
  }, [auth.user?.uid, school.id, groupId]);

  const { items: groupMeta, reload: reloadGroup } = useAsyncList<Group>(async () => {
    if (isFirebaseMockMode()) return [];
    if (!groupId) return [];
    const snap = await getDoc(doc(db, 'groups', groupId));
    if (!snap.exists()) return [];
    return [{ id: snap.id, ...(snap.data() as any) }];
  }, [db, groupId, auth.user?.uid, school.id]);

  const group = groupMeta[0];

  const { items, loading, error, reload } = useAsyncList<Member>(async () => {
    if (isFirebaseMockMode()) return [];
    if (!groupId || !group || !auth.user) return [];
    if (group.type === 'club') {
      const mine = await getDoc(doc(db, 'groups', groupId, 'members', auth.user.uid));
      if (!['owner', 'admin', 'instructor', 'moderator'].includes(mine.data()?.role)) {
        try {
          const roster = await loadClubRoster(auth.user.uid, school.id, groupId);
          return roster.map((m, i) => ({ uid: `public-${i}`, role: m.role, publicName: m.name }));
        } catch {
          // Spark 未部署 callable 時沿用既有社員查詢，由規則核對讀權。
        }
      }
    }
    const ref = collection(db, 'groups', groupId, 'members');
    const qy = query(ref, where('status', '==', 'active'));
    const snap = await getDocs(qy);
    return snap.docs.map((d) => ({ uid: d.id, ...(d.data() as any) }));
  }, [db, groupId, group?.type, auth.user?.uid, school.id]);

  const { items: myMemberRows, reload: reloadMyMembership } = useAsyncList<{
    role?: MemberRole;
    status?: string;
  }>(async () => {
    if (isFirebaseMockMode()) return [];
    if (!groupId || !auth.user) return [];
    const snap = await getDoc(doc(db, 'groups', groupId, 'members', auth.user.uid));
    if (!snap.exists()) return [];
    return [snap.data() as any];
  }, [db, groupId, auth.user?.uid, school.id]);

  const myRole = myMemberRows[0]?.role;
  const canManageMembers =
    myRole === 'owner' || myRole === 'admin' || myRole === 'instructor' || myRole === 'moderator';

  const { items: userProfiles } = useAsyncList<UserProfile>(async () => {
    if (isFirebaseMockMode()) return [];
    if (items.length === 0 || items[0]?.publicName !== undefined) return [];
    return fetchSchoolDirectoryProfiles(
      school.id,
      items.map((member) => member.uid),
      db,
    );
  }, [db, school.id, items.map((m) => m.uid).join(',')]);

  const profilesById = useMemo(() => {
    const map: Record<string, UserProfile> = {};
    for (const p of userProfiles) {
      map[p.uid] = p;
    }
    return map;
  }, [userProfiles]);

  const rows = useMemo(() => {
    let list = [...items];
    const roleOrder: Record<string, number> = { owner: 0, instructor: 1, moderator: 2, member: 3 };

    if (selectedFilter === 'instructors') {
      list = list.filter(
        (m) => m.role === 'owner' || m.role === 'instructor' || m.role === 'moderator',
      );
    } else if (selectedFilter === 'members') {
      list = list.filter((m) => m.role === 'member' || !m.role);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter((m) => {
        const profile = profilesById[m.uid];
        const searchStr =
          `${m.publicName ?? profile?.displayName ?? ''} ${profile?.department ?? ''} ${m.uid}`.toLowerCase();
        return searchStr.includes(q);
      });
    }

    list.sort((a, b) => {
      if (a.uid === auth.user?.uid) return -1;
      if (b.uid === auth.user?.uid) return 1;
      const roleA = roleOrder[a.role ?? 'member'] ?? 3;
      const roleB = roleOrder[b.role ?? 'member'] ?? 3;
      if (roleA !== roleB) return roleA - roleB;
      return a.uid.localeCompare(b.uid);
    });
    return list;
  }, [items, auth.user?.uid, searchQuery, selectedFilter, profilesById]);



  const nameOf = (m: Member) =>
    m.publicName ?? profilesById[m.uid]?.displayName ?? `${m.uid.slice(0, 8)}…`;
  const openMember = (uid: string | null, next: ManageStep = 'manage') => {
    setWriteError(null);
    setManageStep(next);
    setManagingMember(uid);
  };

  /** 兩段寫入：群組成員列 → 個人群組索引。只完成第一段時回報 partial。 */
  const commitRole = async (member: Member, newRole: MemberRole) => {
    if (!groupId || !auth.user || !canManageMembers) return;
    // Owner changes go through the privileged transfer callable — never client role writes.
    if (member.role === 'owner' || newRole === 'owner') return;
    setWriting(true);
    setWriteError(null);
    setWritten({ uid: member.uid, name: nameOf(member), from: getRoleLabel(member.role), to: getRoleLabel(newRole) });
    let firstDone = false;
    try {
      await setDoc(
        doc(db, 'groups', groupId, 'members', member.uid),
        { role: newRole, updatedAt: serverTimestamp() },
        { merge: true },
      );
      firstDone = true;
      await setDoc(doc(db, 'users', member.uid, 'groups', groupId), { role: newRole }, { merge: true });
      setManageStep('role-done');
    } catch (e: any) {
      if (firstDone) setManageStep('role-partial');
      else setWriteError(e?.message ? `更改角色未完成：${e.message}` : '更改角色未完成');
    } finally {
      setWriting(false);
      reload();
    }
  };

  const commitRemove = async (member: Member) => {
    if (!groupId || !auth.user || !canManageMembers || member.role === 'owner') return;
    setWriting(true);
    setWriteError(null);
    setWritten({ uid: member.uid, name: nameOf(member) });
    let firstDone = false;
    try {
      await deleteDoc(doc(db, 'groups', groupId, 'members', member.uid));
      firstDone = true;
      await deleteDoc(doc(db, 'users', member.uid, 'groups', groupId));
      setManageStep('remove-done');
    } catch (e: any) {
      if (firstDone) setManageStep('remove-partial');
      else setWriteError(e?.message ? `移除成員未完成：${e.message}` : '移除成員未完成');
    } finally {
      setWriting(false);
      reload();
    }
  };

  const ownershipOriginLive = (origin: GroupOwnershipOrigin) =>
    ownershipMounted.current &&
    isGroupOwnershipOriginCurrent(origin, {
      generation: ownershipGeneration.current,
      uid: auth.user?.uid,
      schoolId: school.id,
      groupId,
    });

  /** Re-read the actor seat: the callable reply alone is not proof of the new role. */
  const confirmActorSeat = async (origin: GroupOwnershipOrigin, targetName: string, actorNewRole?: string) => {
    const actorSnap = await getDoc(doc(db, 'groups', origin.groupId, 'members', origin.uid));
    if (!ownershipOriginLive(origin)) return;
    const actorNow = actorSnap.exists() ? (actorSnap.data() as { role?: string; status?: string }) : {};
    reload();
    reloadGroup();
    reloadMyMembership();
    if (actorNow.status !== 'active' || actorNow.role === 'owner') {
      setOwnershipView({ kind: 'unconfirmed', targetName, origin });
      return;
    }
    setManagingMember(null);
    setPendingTransferTarget(null);
    setOwnershipView({
      kind: 'done',
      targetName,
      actorRole: getRoleLabel(
        typeof actorNewRole === 'string' && actorNewRole ? actorNewRole : actorNow.role || 'member',
      ),
    });
  };

  const recheckOwnership = async (origin: GroupOwnershipOrigin, targetName: string) => {
    if (!ownershipOriginLive(origin)) return;
    setOwnershipView({ kind: 'checking', targetName, origin });
    try {
      await confirmActorSeat(origin, targetName);
    } catch (error) {
      if (!ownershipOriginLive(origin)) return;
      setOwnershipView({
        kind: 'unconfirmed',
        targetName,
        origin,
        message: transferGroupOwnershipErrorMessage(error),
      });
    }
  };

  const runOwnershipTransfer = async (origin: GroupOwnershipOrigin, displayName: string) => {
    if (!ownershipOriginLive(origin)) return;
    setTransferringOwnership(true);
    setPendingTransferTarget(origin.targetUid);
    ownershipInFlight.current = true;
    setOwnershipView({ kind: 'pending', targetName: displayName, groupName: group?.name ?? '' });
    let replied = false;
    try {
      const result = await transferGroupOwnership({
        groupId: origin.groupId,
        targetUid: origin.targetUid,
        operationId: origin.operationId,
        expectedCurrentOwnerUid: origin.uid,
      });
      replied = true;
      if (!ownershipOriginLive(origin)) return;
      await confirmActorSeat(origin, displayName, result.actorNewRole);
    } catch (error) {
      if (!ownershipOriginLive(origin)) return;
      if (replied) {
        // The server replied but the seat re-read failed: do not offer a second transfer.
        setOwnershipView({
          kind: 'unconfirmed',
          targetName: displayName,
          origin,
          message: transferGroupOwnershipErrorMessage(error),
        });
        return;
      }
      const rawMessage = error instanceof Error ? error.message : '';
      const code =
        error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
      const failure = code.includes('deadline-exceeded') ? 'unknown' : classifyGroupOwnershipFailure(rawMessage);
      const message = transferGroupOwnershipErrorMessage(error);
      if (failure === 'ineligible') {
        setOwnershipView({ kind: 'ineligible', targetName: displayName, message });
        return;
      }
      setOwnershipView({ kind: failure === 'unknown' ? 'unknown' : 'failed', targetName: displayName, origin, message });
    } finally {
      if (ownershipOriginLive(origin)) {
        ownershipInFlight.current = false;
        setTransferringOwnership(false);
      }
    }
  };

  const promptTransferOwnership = (member: Member) => {
    if (!groupId || !auth.user || myRole !== 'owner') return;
    if (member.uid === auth.user.uid || member.role === 'owner') return;
    if (auth.loading || auth.profileLoading) {
      setOwnershipView({ kind: 'identity' });
      return;
    }

    const profile = profilesById[member.uid];
    const displayName = profile?.displayName || member.uid.slice(0, 8);
    const origin = createGroupOwnershipOrigin({
      generation: ownershipGeneration.current,
      uid: auth.user.uid,
      schoolId: school.id,
      groupId,
      targetUid: member.uid,
    });

    Alert.alert(
      '確認轉讓擁有權',
      `接任人：${displayName}\n轉讓後角色：${groupOwnershipRoleAfter(displayName)}`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確認轉讓',
          style: 'destructive',
          onPress: () => void runOwnershipTransfer(origin, displayName),
        },
      ],
    );
  };


  const goBack = () => (nav?.canGoBack?.() ? nav.goBack() : undefined);
  const page = (content: React.ReactNode, footer?: React.ReactNode) => (
    <View style={s.page}>
      <ScrollView
        style={s.page}
        contentContainerStyle={[s.content, footer ? s.contentWithFooter : null]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {content}
      </ScrollView>
      {footer ? <ActionFooter row>{footer}</ActionFooter> : null}
    </View>
  );

  if (ownershipView) {
    const backToOwnershipList = () => {
      setOwnershipView(null);
      setPendingTransferTarget(null);
    };
    return page(
      <GroupOwnershipStatePage
        view={ownershipView}
        groupName={group?.name ?? ''}
        identityLoading={Boolean(auth.loading || auth.profileLoading)}
        onBack={backToOwnershipList}
        onRetry={(origin, targetName) => void runOwnershipTransfer(origin, targetName)}
        onRecheck={(origin, targetName) => void recheckOwnership(origin, targetName)}
        onReloadScope={() => {
          backToOwnershipList();
          reload();
          reloadGroup();
          reloadMyMembership();
        }}
        onRechoose={() => {
          backToOwnershipList();
          setManagingMember(null);
          reload();
        }}
      />,
    );
  }

  if (loading) {
    return page(<StatePanel kind="loading" title="正在讀取群組成員" testID="group-members-loading" />);
  }
  if (error) {
    return page(
      <>
        <PageTitle title="群組成員" />
        <StatePanel
          kind="error"
          title="群組成員尚未取得"
          message="請確認連線與目前群組權限。"
          primaryAction={{ label: '重新讀取', onPress: reload }}
          testID="group-members-error"
        />
      </>,
    );
  }

  const isPublicRoster = items.length > 0 && items[0]?.publicName !== undefined;
  const groupName = group?.name ?? '群組';
  const identityRows = (uid: string, name: string): SummaryRowProps[] => [
    { label: '群組', value: groupName },
    { label: '成員', value: name },
    { label: '帳號識別', value: `${uid.slice(0, 12)}${uid.length > 12 ? '…' : ''}` },
  ];
  const backToList = () => {
    setWritten(null);
    openMember(null);
  };

  // ── 寫入結果（成員列可能已因重讀消失，用 written 快照顯示） ────────────────
  if (written && ['role-done', 'role-partial', 'remove-done', 'remove-partial'].includes(manageStep)) {
    const rows = identityRows(written.uid, written.name);
    if (manageStep === 'role-done') {
      return page(
        <StatePanel
          kind="done"
          title="群組角色已更新"
          rows={[...rows, { label: '目前角色', value: written.to ?? '' }]}
          primaryAction={{ label: '返回成員名單', onPress: backToList }}
          testID="group-members-role-done"
        />,
      );
    }
    if (manageStep === 'role-partial') {
      return page(
        <StatePanel
          kind="pending"
          title="群組角色需要重新確認"
          message="可能只完成部分更新，請先重新讀取角色。"
          rows={[...rows, { label: '送出角色', value: written.to ?? '' }, { label: '結果', value: '待確認', tone: 'warning' }]}
          primaryAction={{ label: '重新讀取成員名單', onPress: () => { reload(); backToList(); } }}
          testID="group-members-role-partial"
        />,
      );
    }
    if (manageStep === 'remove-done') {
      return page(
        <StatePanel
          kind="done"
          title="成員已從群組移除"
          rows={rows}
          primaryAction={{ label: '返回成員名單', onPress: backToList }}
          testID="group-members-remove-done"
        />,
      );
    }
    return page(
      <StatePanel
        kind="pending"
        title="移除結果尚未確認"
        message="部分成員資料可能已移除，請先更新名單。"
        rows={rows}
        primaryAction={{ label: '重新讀取成員名單', onPress: () => { reload(); backToList(); } }}
        testID="group-members-remove-partial"
      />,
    );
  }

  const selected = managingMember ? items.find((m) => m.uid === managingMember) : undefined;
  if (managingMember && selected) {
    const name = nameOf(selected);
    const isMe = selected.uid === auth.user?.uid;
    const errorPanel = writeError ? (
      <StatePanel kind="error" title="這次變更未完成" message={writeError} testID="group-members-write-error" />
    ) : null;

    if (isMe || selected.role === 'owner' || manageStep === 'info' || !canManageMembers) {
      return page(
        <StatePanel
          kind="unavailable"
          title={isMe ? '我的群組身分' : '群組擁有者'}
          message={
            isMe
              ? '自己的成員列不提供角色更改、私訊或移除。'
              : '擁有者不能降級或移除，需由目前擁有者轉讓。'
          }
          rows={[
            { label: '成員', value: name },
            { label: '角色', value: getRoleLabel(selected.role) },
          ]}
          primaryAction={{ label: '返回成員名單', onPress: () => openMember(null) }}
          testID="group-members-info"
        />,
      );
    }

    if (manageStep === 'role') {
      const choices: MemberRole[] = ['member', 'moderator', 'instructor'];
      return page(
        <>
          <PageTitle title="更改群組角色" />
          <SummaryCard rows={identityRows(selected.uid, name)} />
          <EntryGroup testID="group-members-role-options">
            {choices.map((role) => (
              <EntryRow
                key={role}
                grouped
                name={getRoleLabel(role)}
                selected={draftRole === role}
                onPress={() => setDraftRole(role)}
                testID={`group-members-role-${role}`}
              />
            ))}
          </EntryGroup>
          <EntryRow
            name="擁有權"
            icon="key-outline"
            disabled={myRole !== 'owner'}
            onPress={myRole === 'owner' ? () => promptTransferOwnership(selected) : undefined}
            accessibilityHint="擁有者需使用獨立轉讓流程，不能直接指定"
          />
        </>,
        <ButtonPair>
          <ActionButton variant="secondary" label="取消" onPress={() => setManageStep('manage')} />
          <ActionButton
            label="核對角色變更"
            disabled={draftRole === (selected.role ?? 'member')}
            onPress={() => setManageStep('confirm-role')}
          />
        </ButtonPair>,
      );
    }

    if (manageStep === 'confirm-role') {
      return page(
        <>
          <PageTitle title="確認更改群組角色" />
          {errorPanel}
          <SummaryCard
            rows={[
              ...identityRows(selected.uid, name),
              { label: '原角色', value: getRoleLabel(selected.role) },
              { label: '新角色', value: getRoleLabel(draftRole), tone: 'brand' },
            ]}
          />
        </>,
        <ButtonPair>
          <ActionButton variant="secondary" label="取消" disabled={writing} onPress={() => setManageStep('role')} />
          <ActionButton
            label="確認更改"
            loading={writing}
            disabled={writing}
            onPress={() => void commitRole(selected, draftRole)}
          />
        </ButtonPair>,
      );
    }

    if (manageStep === 'remove') {
      return page(
        <>
          <PageTitle title="移除群組成員" />
          {errorPanel}
          <SummaryCard
            rows={[...identityRows(selected.uid, name), { label: '操作', value: '從群組移除', tone: 'danger' }]}
          />
        </>,
        <ButtonPair>
          <ActionButton variant="secondary" label="取消" disabled={writing} onPress={() => setManageStep('manage')} />
          <ActionButton
            variant="danger"
            label="確認移除"
            loading={writing}
            disabled={writing}
            onPress={() => void commitRemove(selected)}
          />
        </ButtonPair>,
      );
    }

    // manage (R924)
    return page(
      <>
        <PageTitle title="管理群組成員" />
        <SummaryCard rows={[...identityRows(selected.uid, name), { label: '目前角色', value: getRoleLabel(selected.role) }]} />
        <EntryGroup>
          {myRole === 'owner' ? (
            <EntryRow
              grouped
              name={transferringOwnership && pendingTransferTarget === selected.uid ? '轉讓中...' : '轉讓擁有權'}
              icon="key-outline"
              disabled={transferringOwnership || Boolean(auth.loading) || Boolean(auth.profileLoading)}
              onPress={() => promptTransferOwnership(selected)}
              accessibilityHint="轉讓後對方會成為唯一擁有者；你會改為一般成員"
            />
          ) : null}
          {selected.publicName === undefined ? (
            <EntryRow
              grouped
              name="私訊"
              icon="chatbubble-outline"
              onPress={() => nav?.navigate?.('Chat', { kind: 'dm', peerId: selected.uid })}
            />
          ) : null}
          <EntryRow
            grouped
            danger
            name="移除成員"
            icon="person-remove-outline"
            onPress={() => setManageStep('remove')}
          />
        </EntryGroup>
      </>,
      <ButtonPair>
        <ActionButton variant="secondary" label="返回名單" onPress={() => openMember(null)} />
        <ActionButton
          label="更改角色"
          onPress={() => {
            setDraftRole(selected.role && selected.role !== 'owner' ? selected.role : 'member');
            setManageStep('role');
          }}
        />
      </ButtonPair>,
    );
  }

  // ── 名單 ─────────────────────────────────────────────────────────────────
  const filtering = searchQuery.trim().length > 0 || selectedFilter !== 'all';
  return page(
    <>
      <PageTitle title={isPublicRoster ? '社團公開名冊' : '群組成員'} />
      <FieldPicker label={group?.type === 'club' ? '社團' : '群組'} value={groupName} />
      <FieldInput
        label={isPublicRoster ? '搜尋公開姓名' : '搜尋姓名、系所或 UID'}
        value={searchQuery}
        onChangeText={setSearchQuery}
        testID="group-members-search"
      />
      {canManageMembers && !isPublicRoster ? (
        <SegmentedTabs
          tabs={[
            { id: 'all', label: '全部' },
            { id: 'instructors', label: '教師與管理員' },
            { id: 'members', label: '一般成員' },
          ]}
          selected={selectedFilter}
          onSelect={(id) => setSelectedFilter(id as typeof selectedFilter)}
          accessibilityLabel="篩選"
          testID="group-members-filter"
        />
      ) : null}
      {searchQuery.trim() && rows.length ? (
        <StatusPill label={`${rows.length} 位成員`} tone="neutral" icon={null} />
      ) : null}
      {rows.length ? (
        <View style={{ gap: 12 }}>
          {rows.map((m) => {
            const isMe = m.uid === auth.user?.uid;
            const profile = profilesById[m.uid];
            const meta = isMe
              ? '我'
              : m.publicName !== undefined
                ? undefined
                : [profile?.department, m.uid.slice(0, 12)].filter(Boolean).join(' · ');
            const pill =
              m.role === 'owner' || m.role === 'instructor' ? (
                <StatusPill label={getRoleLabel(m.role)} tone="brand" icon={null} />
              ) : (
                <StatusPill label={getRoleLabel(m.role)} tone="neutral" icon={null} />
              );
            const canOpen = Boolean(auth.user) && m.publicName === undefined;
            return (
              <TaskCard
                key={m.uid}
                title={nameOf(m)}
                status={pill}
                meta={meta}
                onPress={
                  canOpen
                    ? () => {
                        if (canManageMembers || isMe) openMember(m.uid);
                        else nav?.navigate?.('Chat', { kind: 'dm', peerId: m.uid });
                      }
                    : undefined
                }
                accessibilityHint={
                  canOpen && !canManageMembers && !isMe ? '開啟私訊' : undefined
                }
                testID={`group-member-${m.uid}`}
              />
            );
          })}
        </View>
      ) : items.length === 0 ? (
        <StatePanel
          kind="empty"
          title="群組目前沒有成員"
          rows={[{ label: '資料範圍', value: '有效成員' }]}
          primaryAction={{ label: '重新讀取', onPress: reload }}
          testID="group-members-empty"
        />
      ) : (
        <StatePanel
          kind="empty"
          title="找不到符合的群組成員"
          primaryAction={
            filtering
              ? {
                  label: '清除篩選',
                  onPress: () => {
                    setSearchQuery('');
                    setSelectedFilter('all');
                  },
                }
              : undefined
          }
          testID="group-members-no-match"
        />
      )}
    </>,
    nav?.canGoBack?.() ? (
      <ActionButton variant="secondary" label={group?.type === 'club' ? '返回社團' : '返回群組'} onPress={goBack} />
    ) : undefined,
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      padding: theme.layout.screenHorizontalPadding,
      gap: 16,
      paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24,
    },
    contentWithFooter: { paddingBottom: 32 },
  });
