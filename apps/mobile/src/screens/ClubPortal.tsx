import { normalizeClubProfileText } from '@campus/shared/src/clubProfile';
import { shareClubCsv } from '../services/clubExport';
import { ClubCheckIn } from './ClubCheckIn';
import { ClubDuesEditor, type ClubDuesSaveResult } from './ClubDuesEditor';
import { findSchoolById } from '@campus/shared/src/schools';
import { ClubAnnouncementComposer } from '../components/ClubAnnouncementComposer';
import { ClubExportPanel } from '../components/clubs/ClubExportPanel';
import React, { useEffect, useRef, useState } from 'react';
import { CLUB_REVIEW_COPY } from '@campus/shared/src/clubMembershipReview';
import { ClubMembershipReview } from '../components/ClubMembershipReview';
import { Linking, Text, TextInput, View } from 'react-native';
import { Button, Card } from '../ui/components';
import { StatePanel } from '../ui/kit';
import { theme } from '../ui/theme';
import { StateCard } from '../ui/StateCard';
import { callClubPortal } from '../services/clubPortal';
import { clubRoleLabel } from '../services/clubSummary';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
import {
  clubProfileFields,
  clubEventFields,
  clubEventInput,
} from '../../../../packages/shared/src/clubForms';

import { writeFlowErrorPhase } from '@campus/shared/src/writeFlow';
import { ActionButton, type SummaryRowProps } from '../ui/kit';
import { WriteConfirmPanel, WriteResultPanel } from '../components/WriteFlowPanels';

type ClubWriteKind = 'profile' | 'official' | 'officer';
type ClubWrite = {
  kind: ClubWriteKind;
  phase: 'confirming' | 'submitting' | 'done' | 'failed' | 'denied';
  input: Record<string, unknown>;
  rows: SummaryRowProps[];
};
const CLUB_WRITE_COPY: Record<
  ClubWriteKind,
  { action: string; done: string; confirm: string; denied: string; deniedHint: string }
> = {
  profile: {
    action: '編輯社團介紹',
    done: '社團介紹已儲存',
    confirm: '儲存社團資料',
    denied: '沒有編輯社團介紹的權限',
    deniedHint: '只有社長與幹部可以編輯社團介紹。',
  },
  official: {
    action: '確認社團官方資料',
    done: '社團官方資料已更新',
    confirm: '確認官方資料',
    denied: '沒有這所學校的核可權限',
    deniedHint: '課外組與平台維運只能在已授權學校處理社團核可。',
  },
  officer: {
    action: '確認官方幹部',
    done: '官方幹部身分已確認',
    confirm: '確認官方幹部',
    denied: '沒有這所學校的核可權限',
    deniedHint: '課外組與平台維運只能在已授權學校處理社團核可。',
  },
};
const OFFICE_SCOPE_HINT = '課外組與平台維運只能在已授權學校處理社團核可。';

const MEETING_TIME_PLACEHOLDER = '社課時間未提供';
const roleOfficeLabel = (role: string) =>
  role === 'owner' ? '社長' : role === 'admin' ? '幹部' : clubRoleLabel(role);

export function ClubPortal({
  uid,
  schoolId,
  groupId,
  onChanged,
  onBack,
  searchQuery,
  onClearSearch,
  onOpen,
}: {
  uid: string;
  schoolId: string;
  groupId?: string;
  onChanged?: () => void;
  onBack?: () => void;
  searchQuery?: string;
  /** Clears the outer search field (when `searchQuery` comes from the parent). */
  onClearSearch?: () => void;
  onOpen?: (groupId: string) => void;
}) {
  const [view, setView] = useState<ClubPortalView | null>(null),
    [selected, setSelected] = useState(groupId || ''),
    [office, setOffice] = useState(false),
    [manage, setManage] = useState(false),
    [showPastEvents, setShowPastEvents] = useState(false),
    [search, setSearch] = useState(''),
    [exporting, setExporting] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    // R956: the write was confirmed but the follow-up read failed.
    [refreshFailed, setRefreshFailed] = useState(false),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0),
    [confirmCancelJoin, setConfirmCancelJoin] = useState(false),
    [confirmLeave, setConfirmLeave] = useState(false),
    // R593: the server refused an officer action. Management closes until access is rechecked.
    [officerDenied, setOfficerDenied] = useState(false),
    [duesMemberId, setDuesMemberId] = useState<string | null>(null),
    [write, setWrite] = useState<ClubWrite | null>(null),
    [officeDenied, setOfficeDenied] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({}),
    [clock, setClock] = useState(Date.now());
  const generation = useRef(0),
    lock = useRef(false),
    operation = useRef<string | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    setSelected(groupId || '');
  }, [groupId]);
  useEffect(() => {
    const current = ++generation.current;
    setView(null);
    setBusy(false);
    lock.current = false;
    setError('');
    setManage(false);
    setOfficerDenied(false);
    setShowPastEvents(false);
    setConfirmLeave(false);
    setExporting(false);
    setConfirmCancelJoin(false);
    setValues({});
    setWrite(null);
    setOfficeDenied(false);
    operation.current = null;
    callClubPortal(
      uid,
      schoolId,
      selected
        ? { action: 'read', groupId: selected }
        : { action: office ? 'office' : 'directory' },
    ).then(
      (data) => {
        if (generation.current === current) {
          setView(data);
          if (data.club)
            setValues({
              ...Object.fromEntries(
                clubProfileFields.map(([key]) => [
                  key,
                  key === 'meetingTime' || key === 'description'
                    ? normalizeClubProfileText(data.club?.[key])
                    : String(data.club?.[key] || ''),
                ]),
              ),
              joinPolicy: data.club.joinPolicy,
              recruiting: String(data.club.recruiting),
            });
        }
      },
      (err: unknown) => {
        if (generation.current !== current) return;
        if (office && !selected && writeFlowErrorPhase(err) === 'denied') setOfficeDenied(true);
        else setError('社團服務暫時無法使用，請稍後重試。');
      },
    );
    return () => {
      generation.current++;
    };
  }, [uid, schoolId, selected, office, revision]);
  async function loadMore(kind: 'member' | 'event' | 'request') {
    if (lock.current || !view) return;
    const cursor =
      view[kind === 'member' ? 'memberCursor' : kind === 'event' ? 'eventCursor' : 'requestCursor'];
    if (!cursor) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const current = generation.current;
    try {
      const next = await callClubPortal(uid, schoolId, {
        action: 'read',
        groupId: selected,
        [`${kind}Cursor`]: cursor,
      });
      if (generation.current === current)
        setView(
          (previous) =>
            previous && {
              ...previous,
              ...(kind === 'member'
                ? {
                    members: [...(previous.members || []), ...(next.members || [])],
                    officialOfficers: [
                      ...(previous.officialOfficers || []),
                      ...(next.officialOfficers || []),
                    ],
                    memberCursor: next.memberCursor,
                  }
                : kind === 'request'
                  ? {
                      requests: [...(previous.requests || []), ...(next.requests || [])],
                      requestCursor: next.requestCursor,
                    }
                  : {
                      events: [...(previous.events || []), ...(next.events || [])],
                      eventCursor: next.eventCursor,
                    }),
            },
        );
    } catch (err) {
      if (generation.current === current)
        setError(err instanceof Error ? err.message : '讀取失敗，請重試');
    } finally {
      if (generation.current === current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  async function loadRegistrations(eventId: string, cursor: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const current = generation.current;
    try {
      const next = await callClubPortal(uid, schoolId, {
        action: 'read',
        groupId: selected,
        rosterEventId: eventId,
        registrationCursor: cursor,
      });
      const row = next.events?.find((event) => event.id === eventId);
      if (generation.current === current && row)
        setView(
          (previous) =>
            previous && {
              ...previous,
              events: previous.events?.map((event) =>
                event.id === eventId
                  ? {
                      ...row,
                      registrations: [...(event.registrations || []), ...(row.registrations || [])],
                    }
                  : event,
              ),
            },
        );
    } catch (err) {
      if (generation.current === current)
        setError(err instanceof Error ? err.message : '讀取失敗，請重試');
    } finally {
      if (generation.current === current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  async function act(input: Record<string, unknown>, tracked?: Omit<ClubWrite, 'phase' | 'input'>) {
    if (lock.current) return;
    if (tracked) setWrite({ ...tracked, input, phase: 'submitting' });
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    setRefreshFailed(false);
    const current = generation.current;
    try {
      await callClubPortal(uid, schoolId, { ...input, groupId: selected });
      if (generation.current !== current) return;
      operation.current = null;
      if (['join', 'leave', 'review', 'profile', 'cancelJoin'].includes(String(input.action)))
        onChanged?.();
      if (input.action === 'leave') {
        setNotice('已退出社團');
        setSelected('');
        return;
      }
      let next: ClubPortalView;
      try {
        next = await callClubPortal(uid, schoolId, { action: 'read', groupId: selected });
      } catch {
        if (generation.current === current) setRefreshFailed(true);
        return;
      }
      if (generation.current === current) {
        setView(next);
        setConfirmLeave(false);
        setConfirmCancelJoin(false);
        if (tracked) setWrite({ ...tracked, input, phase: 'done' });
        setNotice(
          input.action === 'cancelJoin'
            ? '已取消入社申請'
            : next.status === 'pending'
              ? ''
              : '社團操作已收到回覆',
        );
      }
    } catch (err) {
      if (generation.current !== current) return;
      if (manage && (err as { code?: unknown } | null)?.code === 'PERMISSION_DENIED') {
        setManage(false);
        if (tracked) setWrite(null);
        setOfficerDenied(true);
        return;
      }
      setError(err instanceof Error ? err.message : '伺服器尚未確認，請重試');
      if (tracked) setWrite({ ...tracked, input, phase: writeFlowErrorPhase(err) });
    } finally {
      if (generation.current === current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  async function refreshAfterWrite() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    const current = generation.current;
    try {
      const next = await callClubPortal(uid, schoolId, { action: 'read', groupId: selected });
      if (generation.current === current) {
        setView(next);
        setRefreshFailed(false);
      }
    } catch {
      // Still confirmed, still stale: keep the same state and the same next step.
    } finally {
      if (generation.current === current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  /** 社費：dues 呼叫完成才算伺服器回覆；重讀後若值不同則視為未完成。 */
  async function saveDues(targetUid: string, duesPaid: boolean): Promise<ClubDuesSaveResult> {
    if (lock.current) return 'failed';
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const current = generation.current;
    try {
      await callClubPortal(uid, schoolId, { action: 'dues', groupId: selected, targetUid, duesPaid });
      const next = await callClubPortal(uid, schoolId, { action: 'read', groupId: selected });
      if (generation.current !== current) return 'failed';
      setView(next);
      const row = next.members?.find((m) => m.id === targetUid);
      // 重讀後找不到這位社員，無法確認已寫入，不當成完成。
      return row && row.duesPaid === duesPaid ? 'done' : 'failed';
    } catch (err) {
      if (generation.current === current && (err as { code?: unknown } | null)?.code === 'PERMISSION_DENIED') {
        // R593: management closes until access is rechecked.
        setDuesMemberId(null);
        setManage(false);
        setOfficerDenied(true);
      }
      return 'failed';
    } finally {
      if (generation.current === current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  function writePanel(kinds: readonly ClubWriteKind[]) {
    if (!write || !kinds.includes(write.kind)) return null;
    const copy = CLUB_WRITE_COPY[write.kind];
    if (write.phase === 'confirming' || (write.phase === 'submitting' && write.kind !== 'profile'))
      return (
        <WriteConfirmPanel
          title={write.kind === 'officer' ? '核對官方幹部' : '核對社團官方資料'}
          rows={write.rows}
          confirmLabel={copy.confirm}
          busy={write.phase === 'submitting'}
          onBack={() => setWrite(null)}
          onConfirm={() => void act(write.input, { kind: write.kind, rows: write.rows })}
        />
      );
    if (write.phase === 'submitting') return null;
    return (
      <WriteResultPanel
        phase={write.phase}
        action={copy.action}
        title={write.phase === 'done' ? copy.done : copy.denied}
        rows={write.rows}
        deniedHint={copy.deniedHint}
        onCheckStatus={() => setRevision((n) => n + 1)}
        onBack={() => setWrite(null)}
        doneAction={{ label: '完成', onPress: () => setWrite(null) }}
      />
    );
  }
  const style = { color: theme.colors.text, lineHeight: 22 },
    club = view?.club,
    officer = ['owner', 'admin'].includes(view?.role || '');
  const directorySearch = searchQuery ?? search;
  const directoryClubs =
    view?.clubs
      ?.filter((club) => `${club.name} ${club.category}`.includes(directorySearch))
      .sort((a, b) => a.category.localeCompare(b.category)) || [];
  const events = view?.events || [];
  const visibleEvents = events.filter((event) => manage || showPastEvents || event.endsAt >= clock);
  const hasPastEvents = events.some((event) => event.endsAt < clock);
  const button = (label: string, input: Record<string, unknown>, disabled = false) => (
    <Button text={label} disabled={busy || disabled} onPress={() => void act(input)} />
  );
  const field = (key: string, label: string, fallback = '', placeholder?: string) => (
    <View key={key}>
      <Text style={style}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={values[key] ?? fallback}
        onChangeText={(value) => setValues((v) => ({ ...v, [key]: value }))}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.muted}
        style={{
          color: theme.colors.text,
          borderColor: theme.colors.border,
          borderWidth: 1,
          padding: 12,
          minHeight: 44,
        }}
      />
    </View>
  );
  const publishAnnouncement = async (input: { title: string; body: string; operationId: string }) => {
    const current = generation.current;
    try {
      await callClubPortal(uid, schoolId, {
        action: 'announcement',
        groupId: selected,
        title: input.title,
        body: input.body,
        operationId: input.operationId,
      });
    } catch (err) {
      if (generation.current === current && (err as { code?: unknown } | null)?.code === 'PERMISSION_DENIED') {
        // R593: the server refused an officer action. Management is closed until access is rechecked.
        setManage(false);
        setOfficerDenied(true);
      }
      throw err;
    }
    if (generation.current !== current) throw new Error('帳號或社團已變更');
    try {
      const next = await callClubPortal(uid, schoolId, { action: 'read', groupId: selected });
      if (generation.current === current) setView(next);
    } catch {
      // The announcement itself was confirmed; the list refreshes on the next read.
    }
  };
  const create = (action: string) => {
    operation.current ??= `club-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    void act({
      ...(action === 'createEvent'
        ? clubEventInput(values)
        : { title: values.announcementTitle, body: values.announcementBody }),
      action,
      operationId: operation.current,
    });
  };
  return (
    <Card title="社團服務">
      {onBack ? <Button text="回社團介紹" disabled={busy} onPress={onBack} /> : null}
      {view?.memberCursor ? (
        <Button text="載入更多社員" disabled={busy} onPress={() => void loadMore('member')} />
      ) : null}

      {view?.requestCursor ? (
        <Button text="載入更多待審申請" disabled={busy} onPress={() => void loadMore('request')} />
      ) : null}
      {view?.eventCursor ? (
        <Button text="載入更多活動" disabled={busy} onPress={() => void loadMore('event')} />
      ) : null}
      {officerDenied ? (
        <StateCard
          kind="denied"
          title="尚未取得幹部管理權"
          rows={[['存取狀態', '目前僅能檢視社員可見內容，無法管理名冊、公告或活動。']]}
          primary={{
            label: '重新確認權限',
            disabled: busy,
            onPress: () => {
              setOfficerDenied(false);
              setRevision((n) => n + 1);
            },
          }}
          secondary={onBack ? { label: '返回工作台', onPress: onBack } : undefined}
        />
      ) : null}
      {error && !view ? (
        <StatePanel
          kind="error"
          title="社團資料暫時無法讀取"
          message={error}
          primaryAction={{
            label: '重新讀取社團資料',
            onPress: () => setRevision((n) => n + 1),
          }}
        />
      ) : error ? (
        <Text accessibilityRole="alert">{error}</Text>
      ) : null}
      {notice ? <Text accessibilityRole="alert">{notice}</Text> : null}
      {refreshFailed ? (
        <StatePanel
          kind="pending"
          title="社團操作已收到回覆"
          message="先更新社團資料，無須再次建立相同公告或活動。"
          primaryAction={{ label: '更新社團資料', onPress: () => void refreshAfterWrite() }}
          testID="club-refresh-failed"
        />
      ) : null}
      {!view && !error && !officeDenied ? (
        <StatePanel kind="loading" title="正在讀取社團資料" variant="plain" />
      ) : null}
      {officeDenied ? (
        <WriteResultPanel
          phase="denied"
          action="本校社團核可"
          title="沒有這所學校的核可權限"
          deniedHint={OFFICE_SCOPE_HINT}
          onBack={() => setOffice(false)}
          onCheckStatus={() => setRevision((n) => n + 1)}
        />
      ) : null}
      {!view && error ? null : (
        <Button text="重新讀取社團資料" disabled={busy} onPress={() => setRevision((n) => n + 1)} />
      )}
      {selected && !groupId ? (
        <Button text="回找社團" disabled={busy} onPress={() => setSelected('')} />
      ) : null}
      {!selected && view ? (
        <>
          {view.office ? (
            <Button
              text={office ? '回學生目錄' : '課外組／平台維運（依本校授權）'}
              onPress={() => setOffice(!office)}
            />
          ) : null}
          {searchQuery === undefined && (
            <TextInput
              accessibilityLabel="搜尋學校社團"
              placeholder="搜尋名稱或類別"
              value={search}
              onChangeText={setSearch}
              style={style}
            />
          )}
          {!view.clubs?.length ? (
            <StatePanel
              kind="unavailable"
              title="學校尚未提供社團名單"
              primaryAction={{ label: '重新讀取社團', onPress: () => setRevision((n) => n + 1) }}
            />
          ) : null}
          {directoryClubs.map((c) => (
            <View key={c.id} style={{ minHeight: 64, paddingVertical: 8 }}>
              <Text style={style}>
                {[
                  c.name,
                  c.category,
                  normalizeClubProfileText(c.meetingTime) || MEETING_TIME_PLACEHOLDER,
                  c.recruiting ? '招新中' : '',
                  office ? c.approval : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              <Button
                text={`查看社團：${c.name}`}
                onPress={() => (onOpen ? onOpen(c.id) : setSelected(c.id))}
              />
            </View>
          ))}
          {!!view.clubs?.length && !directoryClubs.length && !!directorySearch.trim() && (
            <StatePanel
              kind="empty"
              title="找不到符合的學校社團"
              rows={[{ label: '搜尋', value: directorySearch.trim() }]}
              primaryAction={{
                label: '清除搜尋',
                onPress: () => (searchQuery === undefined ? setSearch('') : onClearSearch?.()),
              }}
            />
          )}
          {office ? (
            <>
              {field('groupId', '待核可社團群組 ID')}
              <Button text="查閱並核可" onPress={() => setSelected(values.groupId || '')} />
            </>
          ) : null}
        </>
      ) : null}
      {club ? (
        <>
          <Text style={{ ...style, fontSize: 28, lineHeight: 34, fontWeight: '700' }}>
            {club.name}
          </Text>
          <Text style={style}>
            {[
              club.category,
              `${club.memberCount ?? '未提供'} 位社員`,
              normalizeClubProfileText(club.meetingTime) || MEETING_TIME_PLACEHOLDER,
              club.recruiting ? '招新中' : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {officer && !normalizeClubProfileText(club.meetingTime) ? (
            <Button text="填寫社課時間" onPress={() => setManage(true)} />
          ) : null}
          {officer ? <Button text="管理" onPress={() => setManage(!manage)} /> : null}
          {view.status === 'active' ? (
            <>
              <Button text="已加入" disabled />
              <Button text="⋯ 退出社團" onPress={() => setConfirmLeave(true)} />
              {confirmLeave ? (
                <>
                  {button('確認退出社團', { action: 'leave' })}
                  <Button text="取消" onPress={() => setConfirmLeave(false)} />
                </>
              ) : null}
            </>
          ) : view.status === 'pending' ? (
            <>
              <Text style={style}>已送出申請，等幹部回覆</Text>
              <Button
                text="取消入社申請"
                disabled={busy}
                onPress={() => setConfirmCancelJoin(true)}
              />
              {confirmCancelJoin ? (
                <>
                  <Text style={style}>確定要取消入社申請嗎？</Text>
                  {button('確認取消入社申請', { action: 'cancelJoin' })}
                  <Button text="取消" onPress={() => setConfirmCancelJoin(false)} />
                </>
              ) : null}
            </>
          ) : (
            <>
              {view.status === 'declined' ? (
                <Text style={style}>申請未通過：{view.reason || '請聯絡幹部'}</Text>
              ) : null}
              {club.approval === 'approved' ? (
                button(club.joinPolicy === 'review' ? '申請加入' : '加入', { action: 'join' })
              ) : (
                <Text style={style}>目前無法直接加入</Text>
              )}
            </>
          )}
          <Text style={style}>近期活動</Text>
          {!visibleEvents.length ? <Text style={style}>目前沒有即將舉行的活動</Text> : null}
          {hasPastEvents && !manage ? (
            <Button
              text={showPastEvents ? '只看近期活動' : '查看過往活動'}
              onPress={() => setShowPastEvents(!showPastEvents)}
            />
          ) : null}
          {visibleEvents.map((e) => (
            <View key={e.id} style={{ gap: 8 }}>
              <Text style={style}>
                {e.title} · {new Date(e.startsAt).toLocaleString('zh-TW')} · {e.location}
              </Text>
              <Text style={style}>
                報名 {e.registered}／{e.capacity} · 簽到 {e.checkedIn} ·{' '}
                {e.myCheckIn ? '已簽到' : e.mine ? '已報名' : ''}
              </Text>
              {button(
                e.mine ? '取消報名' : e.registered >= e.capacity ? '名額已滿' : '報名',
                { action: e.mine ? 'cancel' : 'register', eventId: e.id },
                e.myCheckIn ||
                  clock >= (e.mine ? e.cancellationDeadline : e.registrationDeadline) ||
                  (!e.mine && e.registered >= e.capacity),
              )}
              {e.mine && clock >= e.cancellationDeadline ? (
                <Text style={style}>已過取消時間，請聯絡幹部</Text>
              ) : null}
              {(officer && manage) || (clock >= e.startsAt && clock <= e.endsAt) ? (
                <ClubCheckIn
                  key={`${uid}:${schoolId}:${selected}:${e.id}`}
                  uid={uid}
                  schoolId={schoolId}
                  groupId={selected}
                  eventId={e.id}
                  myCode={e.myCheckInCode}
                  suffix={e.studentSuffix}
                  officer={officer && manage}
                  acceptingCheckIns={clock >= e.startsAt && clock <= e.endsAt}
                  onConfirmed={() => void act({ action: 'read' })}
                />
              ) : null}
              {manage && e.registrationCursor ? (
                <Text style={style}>請先載入完整報名名單，再確認未報名社員。</Text>
              ) : null}
              {manage && !e.registrationCursor
                ? view.members
                    ?.filter((m) => !e.registrations?.some((r) => r.uid === m.id))
                    .map((m) => (
                      <View key={`onsite-${m.id}`}>
                        <Text style={style}>{m.name} · 這位不在報名名單</Text>
                        {button(
                          '仍然簽到',
                          {
                            action: 'checkIn',
                            eventId: e.id,
                            targetUid: m.id,
                            allowWalkIn: true,
                          },
                          clock < e.startsAt || clock > e.endsAt,
                        )}
                      </View>
                    ))
                : null}
              {manage
                ? e.registrations?.map((r) => (
                    <View key={r.uid}>
                      <Text style={style}>{r.name}</Text>
                      {r.checkedInAt ? (
                        <Text style={style}>
                          已簽到 {new Date(r.checkedInAt).toLocaleTimeString('zh-TW')}
                        </Text>
                      ) : (
                        button(
                          '確認簽到',
                          { action: 'checkIn', eventId: e.id, targetUid: r.uid },
                          clock < e.startsAt || clock > e.endsAt,
                        )
                      )}
                    </View>
                  ))
                : null}
              {manage && e.registrationCursor ? (
                <Button
                  text="載入更多報名者"
                  disabled={busy}
                  onPress={() => void loadRegistrations(e.id, e.registrationCursor!)}
                />
              ) : null}
            </View>
          ))}
          <Text style={style}>公告</Text>
          {view.announcements?.length ? (
            view.announcements.map((p) => (
              <View key={p.id}>
                <Text style={style}>{p.title}</Text>
                <Text style={style}>{p.body}</Text>
              </View>
            ))
          ) : (
            <Text style={style}>
              {view.status === 'active' ? '近期沒有公告。' : '加入後可閱讀內部公告。'}
            </Text>
          )}
          <Text style={style}>介紹</Text>
          <Text style={style}>
            {normalizeClubProfileText(club.description) || '社團介紹待補齊'}
          </Text>
          {officer && !normalizeClubProfileText(club.description) ? (
            <Button text="填寫社團介紹" onPress={() => setManage(true)} />
          ) : null}
          {club.instagram ? (
            <Button
              text="IG ↗ 外部連結"
              onPress={() => {
                void Linking.openURL(club.instagram);
              }}
            />
          ) : null}
          {club.line ? (
            <Button
              text="LINE ↗ 外部連結"
              onPress={() => {
                void Linking.openURL(club.line);
              }}
            />
          ) : null}
          {manage && officer ? (
            <>
              <Text accessibilityRole="header" style={style}>
                {CLUB_REVIEW_COPY.listTitle}
              </Text>
              <ClubMembershipReview
                key={selected}
                clubName={club.name}
                requests={view.requests || []}
                disabled={busy}
                review={async (input) => {
                  const current = generation.current;
                  try {
                    return await callClubPortal(uid, schoolId, { ...input, groupId: selected });
                  } catch (err) {
                    if (
                      generation.current === current &&
                      (err as { code?: unknown } | null)?.code === 'PERMISSION_DENIED'
                    ) {
                      // R593: management closes until access is rechecked.
                      setManage(false);
                      setOfficerDenied(true);
                    }
                    throw err;
                  }
                }}
                onReviewed={() => {
                  const current = generation.current;
                  onChanged?.();
                  void callClubPortal(uid, schoolId, { action: 'read', groupId: selected }).then(
                    (next) => {
                      if (generation.current === current) setView(next);
                    },
                    () => undefined,
                  );
                }}
              />
              <Text style={style}>社員</Text>
              {(() => {
                const editing = view.members?.find((m) => m.id === duesMemberId);
                return editing ? (
                  <ClubDuesEditor
                    key={editing.id}
                    clubName={club.name}
                    member={editing}
                    onSave={(value) => saveDues(editing.id, value)}
                    onRefresh={() => {
                      setDuesMemberId(null);
                      void act({ action: 'read' });
                    }}
                    onClose={() => setDuesMemberId(null)}
                  />
                ) : null;
              })()}
              {view.members?.map((m) => (
                <View key={m.id} style={{ minHeight: 56 }}>
                  <Text style={style}>
                    {m.name} · {roleOfficeLabel(m.role)} · 電話 {m.phone || '未提供'}
                  </Text>
                  <Text style={style}>{m.duesPaid ? '社費已繳' : '社費未繳'}</Text>
                  <Button
                    text="更新社費紀錄"
                    disabled={busy}
                    accessibilityLabel={`更新社費紀錄：${m.name}`}
                    onPress={() => setDuesMemberId(m.id)}
                  />
                </View>
              ))}
              <Text style={style}>編輯社團介紹</Text>
              {clubProfileFields.map(([key, label]) =>
                field(
                  key,
                  label,
                  key === 'meetingTime' || key === 'description'
                    ? normalizeClubProfileText(club[key])
                    : '',
                  key === 'meetingTime' ? MEETING_TIME_PLACEHOLDER : undefined,
                ),
              )}
              <Button
                text={
                  values.joinPolicy === 'review' ? '入社方式：需幹部審核' : '入社方式：開放入社'
                }
                onPress={() =>
                  setValues((v) => ({
                    ...v,
                    joinPolicy: v.joinPolicy === 'review' ? 'open' : 'review',
                  }))
                }
              />
              <Button
                text={values.recruiting === 'true' ? '招新中' : '未招新'}
                onPress={() =>
                  setValues((v) => ({ ...v, recruiting: String(v.recruiting !== 'true') }))
                }
              />
              <Button
                text="儲存社團資料"
                disabled={busy}
                onPress={() =>
                  void act(
                    { ...values, action: 'profile', recruiting: values.recruiting === 'true' },
                    {
                      kind: 'profile',
                      rows: [
                        { label: '社名', value: values.name || club.name },
                        { label: '社課時間', value: values.meetingTime || '—' },
                        {
                          label: '入社方式',
                          value: values.joinPolicy === 'review' ? '需幹部審核' : '開放入社',
                        },
                        { label: '招新', value: values.recruiting === 'true' ? '招新中' : '未招新' },
                      ],
                    },
                  )
                }
              />
              {writePanel(['profile'])}
              <ClubAnnouncementComposer
                schoolName={findSchoolById(schoolId)?.name ?? ''}
                clubName={club.name}
                disabled={busy}
                publish={publishAnnouncement}
                onRecheck={() => setRevision((n) => n + 1)}
              />
              <Text style={style}>新增活動</Text>
              <Text style={style}>
                時間請填 YYYY-MM-DDTHH:mm，例如 2026-12-01T18:00（本機時區）。
              </Text>
              {clubEventFields.map(([key, label]) => field(key, label))}
              <Button
                text={
                  values.visibility === 'public' ? '活動對象：公開給本校學生' : '活動對象：只限社員'
                }
                onPress={() =>
                  setValues((v) => ({
                    ...v,
                    visibility: v.visibility === 'public' ? 'members' : 'public',
                  }))
                }
              />
              <Button
                text="建立活動"
                disabled={busy}
                onPress={() => {
                  if (!values.visibility) {
                    void act({
                      ...clubEventInput(values),
                      visibility: 'members',
                      action: 'createEvent',
                      operationId:
                        operation.current ??
                        (operation.current = `club-${Date.now()}-${Math.random().toString(36).slice(2)}`),
                    });
                  } else create('createEvent');
                }}
              />
            </>
          ) : null}
          {(officer || view.office) && exporting ? (
            <ClubExportPanel
              view={view}
              schoolName={findSchoolById(schoolId)?.name ?? schoolId}
              busy={busy}
              onLoadMore={() => {
                void (async () => {
                  if (view.memberCursor) await loadMore('member');
                  if (view.eventCursor) await loadMore('event');
                })();
              }}
              onExport={shareClubCsv}
              onClose={() => setExporting(false)}
            />
          ) : officer || view.office ? (
            <Button text="匯出社團名冊與活動" onPress={() => setExporting(true)} />
          ) : null}
          {view.officialOfficers?.map((m) => (
            <View key={`official-${m.id}`}>
              <Text style={style}>
                {view.members?.find((r) => r.id === m.id)?.name} · {roleOfficeLabel(m.role)} ·{' '}
                {m.status === 'confirmed' ? '課外組已確認' : '待課外組確認'}
              </Text>
              {view.office && m.status === 'pending' && !write ? (
                <Button
                  text="確認官方幹部"
                  disabled={busy}
                  onPress={() =>
                    setWrite({
                      kind: 'officer',
                      phase: 'confirming',
                      input: { action: 'confirmOfficer', targetUid: m.id, role: m.role },
                      rows: [
                        { label: '社團', value: club.name },
                        {
                          label: '幹部',
                          value: view.members?.find((r) => r.id === m.id)?.name || '—',
                        },
                        { label: '角色', value: roleOfficeLabel(m.role) },
                      ],
                    })
                  }
                />
              ) : null}
            </View>
          ))}
          {writePanel(['official', 'officer'])}
          {view.office && !(write && write.kind !== 'profile') ? (
            <>
              <Text accessibilityRole="header" style={style}>
                確認社團官方資料
              </Text>
              {field('category', '學校類別 *', club.category)}
              {(['approved', 'suspended'] as const).map((status) => {
                const label = status === 'approved' ? '核可' : '停權';
                const current =
                  values.officialStatus ||
                  (club.approval === 'suspended' ? 'suspended' : 'approved');
                return (
                  <Button
                    key={status}
                    text={current === status ? `核可狀態：${label}（已選）` : `核可狀態：${label}`}
                    onPress={() => setValues((v) => ({ ...v, officialStatus: status }))}
                  />
                );
              })}
              <ActionButton
                label="確認內容"
                disabled={busy || !(values.category ?? club.category).trim()}
                accessibilityHint={OFFICE_SCOPE_HINT}
                onPress={() => {
                  const status =
                    values.officialStatus ||
                    (club.approval === 'suspended' ? 'suspended' : 'approved');
                  const category = values.category || club.category;
                  setWrite({
                    kind: 'official',
                    phase: 'confirming',
                    input: { action: 'official', category, status },
                    rows: [
                      { label: '社團', value: club.name },
                      { label: '學校類別', value: category },
                      { label: '核可狀態', value: status === 'approved' ? '核可' : '停權' },
                    ],
                  });
                }}
              />
            </>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}
