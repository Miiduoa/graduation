'use client';
import { normalizeClubProfileText } from '@campus/shared/src/clubProfile';
import { ClubDesk } from './ClubDesk';
import { canManageClub, exportClubDesk } from './clubDeskExport';
import styles from './ClubDesk.module.css';
import { ClubCheckIn } from './ClubCheckIn';
import Link from 'next/link';
import { StatusView } from '@/components/ui/StatusView';
import { StateCard } from '@/components/ui/StateCard';
import { findSchoolById } from '@campus/shared/src/schools';
import { ClubAnnouncementComposer } from './ClubAnnouncementComposer';
import { useEffect, useRef, useState } from 'react';
import { CLUB_REVIEW_COPY } from '@campus/shared/src/clubMembershipReview';
import { ClubMembershipReview } from './ClubMembershipReview';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
import { clubProfileFields, clubEventInput } from '@campus/shared/src/clubForms';
import { clubEventPayload } from '@campus/shared/src/clubEventDraft';
import { ClubEventComposer } from './ClubEventComposer';
import { callClubPortal } from './clubPortalService';
import { leaveMemberGroup } from './groupService';
import { clubRoleLabel } from './clubService';
import { ExternalMark } from '@/components/ExternalMark';
import { ClubDuesEditor, type ClubDuesSaveResult } from './ClubDuesEditor';
import { writeFlowErrorPhase } from '@campus/shared/src/writeFlow';
import type { SummaryItem } from '@/components/ui/Summary';
import { WriteConfirmPanel, WriteResultPanel } from '@/components/writeFlow/WriteFlow';

type ClubWriteKind = 'profile' | 'official' | 'officer';
type ClubWrite = {
  kind: ClubWriteKind;
  phase: 'confirming' | 'submitting' | 'done' | 'failed' | 'denied';
  input: Record<string, unknown>;
  items: SummaryItem[];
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
const APPROVAL_LABEL: Record<string, string> = { approved: '核可', suspended: '停權' };

const MEETING_TIME_PLACEHOLDER = '社課時間未提供';
const roleOfficeLabel = (role: string) =>
  role === 'owner' ? '社長' : role === 'admin' ? '幹部' : clubRoleLabel(role);
function clubSummary(club?: ClubPortalView['club']) {
  if (!club) return '';
  const items = [
    club.category,
    `${club.memberCount ?? '未提供'} 位社員`,
    normalizeClubProfileText(club.meetingTime) || MEETING_TIME_PLACEHOLDER,
  ];
  if (club.recruiting) items.push('招新中');
  return items.filter(Boolean).join(' · ');
}

export function ClubPortal({
  uid,
  schoolId,
  groupId,
  listHref,
  onLeft,
  onChanged,
}: {
  uid: string;
  schoolId: string;
  groupId?: string;
  listHref?: string;
  onLeft?: () => void;
  onChanged?: () => void;
}) {
  const [view, setView] = useState<ClubPortalView | null>(null),
    [selected, setSelected] = useState(groupId || ''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    // R956: the write was confirmed but the follow-up read failed.
    [refreshFailed, setRefreshFailed] = useState(false),
    [busy, setBusy] = useState(false),
    [search, setSearch] = useState(''),
    [managing, setManage] = useState(false),
    [showPastEvents, setShowPastEvents] = useState(false),
    [office, setOffice] = useState(false),
    [confirmCancelJoin, setConfirmCancelJoin] = useState(false),
    [confirmLeave, setConfirmLeave] = useState(false),
    // R593: the server refused an officer action. Management is closed until access is rechecked.
    [officerDenied, setOfficerDenied] = useState(false),
    [duesMemberId, setDuesMemberId] = useState<string | null>(null),
    [revision, setRevision] = useState(0),
    [write, setWrite] = useState<ClubWrite | null>(null),
    [officeDenied, setOfficeDenied] = useState(false),
    [officialDraft, setOfficialDraft] = useState<{ category: string; status: string } | null>(
      null,
    );
  const generation = useRef(0),
    lock = useRef(false),
    operations = useRef(new Map<string, string>());
  const [clock, setClock] = useState(Date.now());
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
    setConfirmCancelJoin(false);
    operations.current.clear();
    setWrite(null);
    setOfficeDenied(false);
    setOfficialDraft(null);
    callClubPortal(
      uid,
      schoolId,
      selected
        ? { action: 'read', groupId: selected }
        : { action: office ? 'office' : 'directory' },
    ).then(
      (data) => {
        if (generation.current === current) setView(data);
      },
      (err) => {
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
      if (generation.current !== current) return;
      if (next.role !== view.role || next.office !== view.office || next.status !== view.status) {
        setManage(false);
        setView(next);
        return;
      }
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
      if (generation.current === current && err instanceof Error && err.name === 'ClubAccessDenied') {
        setView(null);
        setManage(false);
      }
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
      if (generation.current !== current) return;
      if (!canManageClub(next) || next.role !== view?.role) {
        setView(null);
        setManage(false);
        setError('社團權限已變更，請重新讀取社團資料。');
        return;
      }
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
      if (generation.current === current && err instanceof Error && err.name === 'ClubAccessDenied') {
        setView(null);
        setManage(false);
      }
      if (generation.current === current)
        setError(err instanceof Error ? err.message : '讀取失敗，請重試');
    } finally {
      if (generation.current === current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  async function act(
    input: Record<string, unknown>,
    tracked?: Omit<ClubWrite, 'phase' | 'input'>,
  ): Promise<'done' | 'failed' | 'stale'> {
    if (lock.current) return 'stale';
    if (tracked) setWrite({ ...tracked, input, phase: 'submitting' });
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    setRefreshFailed(false);
    const current = generation.current;
    try {
      if (input.action === 'leave')
        await leaveMemberGroup(uid, schoolId, selected, () => generation.current === current);
      else await callClubPortal(uid, schoolId, { ...input, groupId: selected });
      if (generation.current !== current) return 'stale';
      if (input.operationId) {
        for (const [key, value] of operations.current)
          if (value === input.operationId) operations.current.delete(key);
      }
      if (['join', 'leave', 'review', 'profile', 'cancelJoin'].includes(String(input.action)))
        onChanged?.();
      if (input.action === 'leave') {
        setNotice('已退出社團');
        setSelected('');
        onLeft?.();
        return 'done';
      }
      setNotice(
        input.action === 'join' && view?.club?.joinPolicy === 'review'
          ? ''
          : input.action === 'cancelJoin'
            ? '已取消入社申請'
            : '已由伺服器確認',
      );
      let next: ClubPortalView;
      try {
        next = await callClubPortal(uid, schoolId, { action: 'read', groupId: selected });
      } catch {
        if (generation.current === current) {
          setNotice('');
          setRefreshFailed(true);
        }
        // The write was confirmed; only the follow-up read failed.
        return 'done';
      }
      if (generation.current === current) {
        setView(next);
        setConfirmLeave(false);
        setConfirmCancelJoin(false);
        if (tracked) setWrite({ ...tracked, input, phase: 'done' });
        if (input.action === 'leave') onLeft?.();
      }
      return 'done';
    } catch (err) {
      if (generation.current !== current) return 'stale';
      if (err instanceof Error && err.name === 'ClubAccessDenied') {
        setView(null);
        setManage(false);
        if (manage) {
          // R593: the server refused an officer action. Management is closed until access is rechecked.
          if (tracked) setWrite(null);
          setOfficerDenied(true);
          return 'stale';
        }
      }
      setError(err instanceof Error ? err.message : '伺服器尚未確認，請重新整理');
      if (tracked) setWrite({ ...tracked, input, phase: writeFlowErrorPhase(err) });
      return 'failed';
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
      if (generation.current === current && err instanceof Error && err.name === 'ClubAccessDenied') {
        setDuesMemberId(null);
        setView(null);
        setManage(false);
        // R593: management closes until access is rechecked.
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
  const club = view?.club,
    officer = !!view && canManageClub(view);
  const manage = officer && managing;
  const events = view?.events || [];
  const visibleEvents = events.filter((event) => manage || showPastEvents || event.endsAt >= clock);
  const hasPastEvents = events.some((event) => event.endsAt < clock);
  const button = (label: string, input: Record<string, unknown>, disabled = false) => (
    <button
      className="btn"
      style={{ minHeight: 44 }}
      type="button"
      disabled={busy || disabled}
      onClick={() => void act(input)}
    >
      {label}
    </button>
  );
  async function publishAnnouncement(input: { title: string; body: string; operationId: string }) {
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
      if (generation.current === current && err instanceof Error && err.name === 'ClubAccessDenied') {
        // R593: the server refused an officer action. Management is closed until access is rechecked.
        setView(null);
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
  }
  function submit(event: React.FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<
      string,
      string
    >;
    try {
      const fields = action === 'createEvent' ? clubEventInput(values) : values;
      if (action === 'createEvent') {
        const start = Number(fields.startsAt);
        const end = Number(fields.endsAt);
        const deadline = Number(fields.registrationDeadline);
        const cancellation = Number(fields.cancellationDeadline);
        const capacity = Number(fields.capacity);
        if (![start, end, deadline, cancellation, capacity].every(Number.isSafeInteger)
          || !values.title.trim() || !values.location.trim() || capacity < 1 || capacity > 1000
          || start >= end || deadline > start || cancellation > start
          || Math.min(deadline, cancellation) <= Date.now()) {
          throw new Error('請修正活動時間、截止時間、地點與名額。');
        }
      }
      const input: Record<string, unknown> = { ...fields, recruiting: values.recruiting === 'on', action };
      if (action === 'createEvent' || action === 'announcement') {
        const key = JSON.stringify(input);
        const operationId = operations.current.get(key) ?? crypto.randomUUID();
        operations.current.set(key, operationId);
        input.operationId = operationId;
      }
      if (action === 'official') {
        setOfficialDraft({ category: values.category, status: values.status });
        setWrite({
          kind: 'official',
          phase: 'confirming',
          input,
          items: [
            { label: '社團', value: club?.name || '—' },
            { label: '學校類別', value: values.category || '—' },
            { label: '核可狀態', value: APPROVAL_LABEL[values.status] || '—' },
          ],
        });
        return;
      }
      void act(
        input,
        action === 'profile'
          ? {
              kind: 'profile',
              items: [
                { label: '社名', value: values.name || club?.name || '—' },
                { label: '社課時間', value: values.meetingTime || '—' },
                { label: '入社方式', value: values.joinPolicy === 'review' ? '需幹部審核' : '開放入社' },
                { label: '招新', value: values.recruiting === 'on' ? '招新中' : '未招新' },
              ],
            }
          : undefined,
      );
    } catch (reason) {
      setNotice('');
      setError(reason instanceof Error ? reason.message : '請修正活動時間。');
    }
  }
  async function download() {
    if (lock.current || !view || (!officer && !view.office)) return;
    const current = generation.current;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await exportClubDesk(uid, schoolId, selected, () => current === generation.current);
      if (current === generation.current) setNotice('社團 CSV 已準備完成。');
    } catch {
      if (current !== generation.current) return;
      setManage(false);
      setView(null);
      setError('匯出社團名冊與活動未完成，請重新讀取社團資料。');
    } finally {
      if (current === generation.current) {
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
          items={write.items}
          confirmLabel={copy.confirm}
          busy={write.phase === 'submitting'}
          onBack={() => setWrite(null)}
          onConfirm={() => void act(write.input, { kind: write.kind, items: write.items })}
        />
      );
    if (write.phase === 'submitting') return null;
    return (
      <WriteResultPanel
        phase={write.phase}
        action={copy.action}
        title={write.phase === 'done' ? copy.done : copy.denied}
        items={write.items}
        deniedHint={copy.deniedHint}
        onCheckStatus={() => setRevision((n) => n + 1)}
        onBack={() => setWrite(null)}
        actions={write.phase === 'done' ? [{ label: '完成', onClick: () => setWrite(null) }] : undefined}
      />
    );
  }
  return (
    <section aria-label="社團服務" style={{ display: 'grid', gap: 12 }}>
      {!view && error ? null : (
        <button className="btn" disabled={busy} onClick={() => setRevision((n) => n + 1)}>
          重新讀取社團資料
        </button>
      )}
      {view?.memberCursor && (
        <button className="btn" disabled={busy} onClick={() => void loadMore('member')}>
          載入更多社員
        </button>
      )}

      {view?.requestCursor && (
        <button type="button" className="btn" disabled={busy} onClick={() => void loadMore('request')}>
          載入更多待審申請
        </button>
      )}
      {view?.eventCursor && (
        <button className="btn" disabled={busy} onClick={() => void loadMore('event')}>
          載入更多活動
        </button>
      )}
      {officerDenied && (
        <StateCard
          kind="denied"
          title="尚未取得幹部管理權"
          rows={[
            {
              label: '存取狀態',
              value: '目前僅能檢視社員可見內容，無法管理名冊、公告或活動。',
            },
          ]}
          primaryAction={{
            label: '重新確認權限',
            disabled: busy,
            onClick: () => {
              setOfficerDenied(false);
              setRevision((n) => n + 1);
            },
          }}
          secondaryAction={
            listHref
              ? { label: '返回工作台', href: listHref }
              : { label: '關閉', onClick: () => setOfficerDenied(false) }
          }
        />
      )}
      {error && !view ? (
        <StatusView
          kind="error"
          size="compact"
          title="社團資料暫時無法讀取"
          description={error}
          retryLabel="重新讀取社團資料"
          onRetry={() => setRevision((n) => n + 1)}
        />
      ) : error ? (
        <p role="alert">{error}</p>
      ) : null}
      {notice && <p role="status">{notice}</p>}
      {refreshFailed && (
        <section role="status" aria-labelledby="club-refresh-failed" data-testid="club-refresh-failed">
          <h3 id="club-refresh-failed">社團操作已收到回覆</h3>
          <p>先更新社團資料，無須再次建立相同公告或活動。</p>
          <button
            className="btn primary"
            style={{ minHeight: 52 }}
            type="button"
            disabled={busy}
            onClick={() => void refreshAfterWrite()}
          >
            更新社團資料
          </button>
        </section>
      )}
      {!view && !error && !officerDenied && !officeDenied && <p role="status">正在讀取社團資料…</p>}
      {officeDenied && (
        <WriteResultPanel
          phase="denied"
          action="本校社團核可"
          title="沒有這所學校的核可權限"
          deniedHint="課外組與平台維運只能在已授權學校處理社團核可。"
          onBack={() => setOffice(false)}
          onCheckStatus={() => setRevision((n) => n + 1)}
        />
      )}
      {!view && write?.phase === 'denied' && writePanel(['profile', 'official', 'officer'])}
      {listHref && selected && (
        <Link className="btn" href={listHref}>
          回找社團
        </Link>
      )}
      {selected && !groupId && (
        <button
          className="btn"
          onClick={() => {
            setSelected('');
            setManage(false);
          }}
        >
          回找社團
        </button>
      )}
      {!selected && view && (
        <>
          {view.office && (
            <button className="btn" onClick={() => setOffice(!office)}>
              {office ? '回學生目錄' : '課外組／平台維運（依本校授權）'}
            </button>
          )}
          <label>
            搜尋學校社團
            <input
              aria-label="搜尋學校社團"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {!view.clubs?.length && (
            <StatusView
              kind="unavailable"
              size="compact"
              title="學校尚未提供社團名單"
              action={{ label: '重新讀取社團', onClick: () => setRevision((n) => n + 1) }}
            />
          )}
          {(() => {
            const clubs =
              view.clubs
                ?.filter((c) => `${c.name} ${c.category}`.includes(search))
                .sort((a, b) => a.category.localeCompare(b.category)) || [];
            if (!clubs.length && search.trim())
              return (
                <StatusView
                  kind="empty"
                  size="compact"
                  title="找不到符合的學校社團"
                  action={{ label: '清除搜尋', onClick: () => setSearch('') }}
                />
              );
            return clubs.map((c) => (
              <article key={c.id} style={{ minHeight: 64 }}>
                <strong>{c.name}</strong>
                <p>
                  {[
                    c.category,
                    normalizeClubProfileText(c.meetingTime) || MEETING_TIME_PLACEHOLDER,
                    c.recruiting ? '招新中' : '',
                    office ? c.approval : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <Link
                  className="btn"
                  href={`/clubs/${encodeURIComponent(c.id)}?schoolId=${encodeURIComponent(schoolId)}&tab=discover`}
                >
                  查看社團：{c.name}
                </Link>
              </article>
            ));
          })()}
          {office && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSelected(String(new FormData(e.currentTarget).get('groupId') || ''));
              }}
            >
              <label>
                待核可社團群組 ID
                <input name="groupId" required />
              </label>
              <button className="btn">查閱並核可</button>
            </form>
          )}
          {office && <p>場地借用請到 E 校園申請。經費與評鑑等第以課外組資料為準。</p>}
        </>
      )}
      {club && (
        <>
          <header>
            <h1 style={{ fontSize: 28 }}>{club.name}</h1>
            <p>{clubSummary(club)}</p>
            {officer && !normalizeClubProfileText(club.meetingTime) && (
              <button className="btn" onClick={() => setManage(true)}>
                填寫社課時間
              </button>
            )}
            {club.approval === 'approved' && <span>本校社團（課外組核可）</span>}
            {officer && (
              <button className="btn" onClick={() => setManage(!manage)}>
                管理
              </button>
            )}
          </header>
          {view.status === 'active' ? (
            <>
              <button className="btn" style={{ minHeight: 44 }} disabled>
                已加入
              </button>
              <details>
                <summary>⋯ 社團選單</summary>
                <button className="btn" onClick={() => setConfirmLeave(true)}>
                  退出社團
                </button>
                {confirmLeave && (
                  <>
                    {button('確認退出社團', { action: 'leave' })}
                    <button className="btn" onClick={() => setConfirmLeave(false)}>
                      取消
                    </button>
                  </>
                )}
              </details>
            </>
          ) : view.status === 'pending' ? (
            <>
              <p role="status">已送出申請，等幹部回覆</p>
              <button className="btn" disabled={busy} onClick={() => setConfirmCancelJoin(true)}>
                取消入社申請
              </button>
              {confirmCancelJoin && (
                <>
                  <p>確定要取消入社申請嗎？</p>
                  {button('確認取消入社申請', { action: 'cancelJoin' })}
                  <button className="btn" onClick={() => setConfirmCancelJoin(false)}>
                    取消
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              {view.status === 'declined' && <p>申請未通過：{view.reason || '請聯絡幹部'}</p>}
              {club.approval === 'approved' ? (
                button(club.joinPolicy === 'review' ? '申請加入' : '加入', { action: 'join' })
              ) : (
                <p>未經課外組核可；可使用原有邀請碼加入。</p>
              )}
            </>
          )}
          {manage && <ClubDesk events={events} clock={clock} />}
          <section id="club-events" className={manage ? styles.work : undefined} tabIndex={-1}>
            <h2>{manage ? '活動與報名' : '近期活動'}</h2>
            {!visibleEvents.length && <p>目前沒有即將舉行的活動</p>}
            {hasPastEvents && !manage && (
              <button className="btn" onClick={() => setShowPastEvents(!showPastEvents)}>
                {showPastEvents ? '只看近期活動' : '查看過往活動'}
              </button>
            )}
            {visibleEvents.map((e) => (
              <article key={e.id} id={'club-event-' + e.id} tabIndex={-1}>
                <h3>{e.title}</h3>
                <p>
                  {new Date(e.startsAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })} · {e.location}
                </p>
                <p>
                  報名 {e.registered}／{e.capacity} · 簽到 {e.checkedIn}
                </p>
                <p>
                  {e.myCheckIn
                    ? '已簽到'
                    : e.mine
                      ? '已報名'
                      : e.registered >= e.capacity
                        ? '名額已滿'
                        : ''}
                </p>
                {button(
                  e.mine ? '取消報名' : e.registered >= e.capacity ? '名額已滿' : '報名',
                  { action: e.mine ? 'cancel' : 'register', eventId: e.id },
                  e.myCheckIn ||
                    clock >= (e.mine ? e.cancellationDeadline : e.registrationDeadline) ||
                    (!e.mine && e.registered >= e.capacity),
                )}
                {e.mine && clock >= e.cancellationDeadline && <p>已過取消時間，請聯絡幹部</p>}
                {((officer && manage) || (clock >= e.startsAt && clock <= e.endsAt)) && (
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
                )}
                {manage && (
                  <details>
                    <summary>現場加入名單</summary>
                    {e.registrationCursor && <p>請先載入完整報名名單，再確認未報名社員。</p>}
                    {!e.registrationCursor &&
                      view.members
                        ?.filter((m) => !e.registrations?.some((r) => r.uid === m.id))
                        .map((m) => (
                          <p key={m.id}>
                            {m.name} · 這位不在報名名單{' '}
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
                          </p>
                        ))}
                  </details>
                )}
                {manage && (
                  <ul>
                    {e.registrations?.map((r) => (
                      <li key={r.uid}>
                        {r.name} ·{' '}
                        {r.checkedInAt
                          ? `已簽到 ${new Date(r.checkedInAt).toLocaleTimeString('zh-TW')}`
                          : button(
                              '確認簽到',
                              { action: 'checkIn', eventId: e.id, targetUid: r.uid },
                              clock < e.startsAt || clock > e.endsAt,
                            )}
                      </li>
                    ))}
                  </ul>
                )}
                {manage && e.registrationCursor && (
                  <button
                    disabled={busy}
                    onClick={() => void loadRegistrations(e.id, e.registrationCursor!)}
                  >
                    載入更多報名名單
                  </button>
                )}
              </article>
            ))}
          </section>
          <a
            href={`/groups/${encodeURIComponent(selected)}?schoolId=${encodeURIComponent(schoolId)}`}
          >
            查看社團討論與更多公告
          </a>
          <section>
            <h2>公告</h2>
            {view.announcements?.length ? (
              view.announcements.map((p) => (
                <article key={p.id}>
                  <h3>{p.title}</h3>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{p.body}</p>
                </article>
              ))
            ) : (
              <p>{view.status === 'active' ? '近期沒有公告。' : '加入後可閱讀內部公告。'}</p>
            )}
          </section>
          <section>
            <h2>介紹</h2>
            <p style={{ whiteSpace: 'pre-wrap' }}>
              {normalizeClubProfileText(club.description) || '社團介紹待補齊'}
            </p>
            {officer && !normalizeClubProfileText(club.description) && (
              <button className="btn" onClick={() => setManage(true)}>
                填寫社團介紹
              </button>
            )}
            {club.instagram && (
              <a href={club.instagram} target="_blank" rel="noopener noreferrer">
                IG<ExternalMark />
              </a>
            )}
            {club.line && (
              <a href={club.line} target="_blank" rel="noopener noreferrer">
                LINE<ExternalMark />
              </a>
            )}
          </section>
          {manage && officer && (
            <section id="club-members" className={styles.management} aria-label="幹部管理" tabIndex={-1}>
              <h2>{CLUB_REVIEW_COPY.listTitle}</h2>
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
                      err instanceof Error &&
                      err.name === 'ClubAccessDenied'
                    ) {
                      setView(null);
                      setManage(false);
                      // R593: management closes until access is rechecked.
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
              <h2>社員</h2>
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
                <article key={m.id} style={{ minHeight: 56 }}>
                  <p>
                    {m.name} · {roleOfficeLabel(m.role)} · 電話 {m.phone || '未提供'}
                  </p>
                  <span>{m.duesPaid ? '社費已繳' : '社費未繳'}</span>
                  <button
                    className="btn"
                    style={{ minHeight: 44 }}
                    type="button"
                    disabled={busy}
                    aria-label={`更新社費紀錄：${m.name}`}
                    onClick={() => setDuesMemberId(m.id)}
                  >
                    更新社費紀錄
                  </button>
                </article>
              ))}
              <form id="club-profile" tabIndex={-1} onSubmit={(e) => submit(e, 'profile')}>
                <h2>編輯社團介紹</h2>
                {clubProfileFields.map(([key, label]) => (
                  <label key={key} style={{ display: 'block' }}>
                    {label}
                    <input
                      name={key}
                      defaultValue={
                        key === 'meetingTime' || key === 'description'
                          ? normalizeClubProfileText(club[key])
                          : club[key]
                      }
                      placeholder={key === 'meetingTime' ? MEETING_TIME_PLACEHOLDER : undefined}
                      maxLength={key === 'description' ? 2000 : 500}
                    />
                  </label>
                ))}
                <label>
                  入社方式
                  <select name="joinPolicy" defaultValue={club.joinPolicy}>
                    <option value="open">開放入社</option>
                    <option value="review">需幹部審核</option>
                  </select>
                </label>
                <label>
                  <input type="checkbox" name="recruiting" defaultChecked={club.recruiting} />
                  招新中
                </label>
                <button className="btn" disabled={busy}>
                  儲存社團資料
                </button>
              </form>
              {writePanel(['profile'])}
              <ClubAnnouncementComposer
                schoolName={findSchoolById(schoolId)?.name ?? ''}
                clubName={club.name}
                disabled={busy}
                publish={publishAnnouncement}
                onRecheck={() => setRevision((n) => n + 1)}
              />
              <div id="club-create" tabIndex={-1}>
                <ClubEventComposer
                  clubName={club.name}
                  busy={busy}
                  onRefresh={() => setRevision((n) => n + 1)}
                  create={async (draft) => {
                    let payload: Record<string, unknown>;
                    try {
                      payload = clubEventPayload(draft);
                    } catch {
                      return 'failed';
                    }
                    const input: Record<string, unknown> = { ...payload, action: 'createEvent' };
                    const key = JSON.stringify(input);
                    const operationId = operations.current.get(key) ?? crypto.randomUUID();
                    operations.current.set(key, operationId);
                    return act({ ...input, operationId });
                  }}
                />
              </div>
            </section>
          )}
          {(officer || view.office) && (
            <section className={styles.exports} id="club-export" tabIndex={-1}>
              <h2>紀錄與匯出</h2>
              {(view.memberCursor || view.eventCursor) && <p>名冊仍有資料尚未載入，匯出時會讀取完整清單。</p>}
              <button className="btn" disabled={busy} onClick={() => void download()}>
                匯出社團名冊與活動 CSV
              </button>
            </section>
          )}
          {view.officialOfficers?.map((m) => (
            <p key={`official-${m.id}`}>
              {view.members?.find((r) => r.id === m.id)?.name} · {roleOfficeLabel(m.role)} ·{' '}
              {m.status === 'confirmed' ? '課外組已確認' : '待課外組確認'}{' '}
              {view.office &&
                m.status === 'pending' &&
                !write &&
                (
                  <button
                    className="btn"
                    style={{ minHeight: 44 }}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setWrite({
                        kind: 'officer',
                        phase: 'confirming',
                        input: { action: 'confirmOfficer', targetUid: m.id, role: m.role },
                        items: [
                          { label: '社團', value: club.name },
                          {
                            label: '幹部',
                            value: view.members?.find((r) => r.id === m.id)?.name || '—',
                          },
                          { label: '角色', value: roleOfficeLabel(m.role) },
                        ],
                      })
                    }
                  >
                    確認官方幹部
                  </button>
                )}
            </p>
          ))}
          {writePanel(['official', 'officer'])}
          {view.office && !(write && write.kind !== 'profile') && (
            <form onSubmit={(e) => submit(e, 'official')}>
              <h2>確認社團官方資料</h2>
              <label>
                學校類別 *
                <input
                  name="category"
                  defaultValue={officialDraft?.category ?? club.category}
                  required
                  maxLength={80}
                />
              </label>
              <label>
                核可狀態 *
                <select
                  name="status"
                  defaultValue={
                    officialDraft?.status ?? (club.approval === 'suspended' ? 'suspended' : 'approved')
                  }
                >
                  <option value="approved">核可</option>
                  <option value="suspended">停權</option>
                </select>
              </label>
              <button
                className="btn"
                disabled={busy}
                aria-describedby="club-official-scope"
              >
                確認內容
              </button>
              <span id="club-official-scope" hidden>
                平台維運須持有本校授權，不能跨校修改。
              </span>
            </form>
          )}
        </>
      )}
    </section>
  );
}
