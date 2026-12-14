'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import { loadNuniStudyAgenda, type NuniStudyAgenda } from '@campus/shared/src/nuniStudyAgenda';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import {
  ASSIGNMENT_SORTS,
  ASSIGNMENT_STATUS_FILTERS,
  assignmentAccessibilityLabel,
  assignmentDeadlineLabel,
  assignmentFromNuniTask,
  assignmentMeta,
  assignmentPill,
  assignmentTab,
  groupAssignmentsByDue,
  hasConfirmedSubmission,
  matchesAssignmentQuery,
  matchesAssignmentStatus,
  sortAssignments,
  type AssignmentOverviewItem,
  type AssignmentSort,
  type AssignmentStatusFilter,
  type AssignmentTab,
} from '@campus/shared/src/assignmentsOverview';
import { SiteShell } from '@/components/SiteShell';
import { CampusIcon } from '@/components/CampusIcon';
import { Button, buttonClassName } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SectionHeading } from '@/components/ui/Headings';
import { Input } from '@/components/ui/Input';
import { TaskCard } from '@/components/ui/Rows';
import { SegmentedTabs, tabId, tabPanelId } from '@/components/ui/SegmentedTabs';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { useClientNow } from '@/lib/useMaterialClientState';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useClasses } from '@/features/nuni/CourseUI';
import { useNuniSession } from '@/features/nuni/Session';
import { classroomCourseHref } from '@/features/nuni/studyNavigation';
import { loginHref } from '@/lib/navigation';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { currentTronClassCourseworkSnapshot } from '@/lib/tronClassCourseworkSnapshot';
import { tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import { schoolAssignmentItems, schoolAssignmentsComplete, type AssignmentListItem } from './schoolAssignments';
import styles from './Assignments.module.css';

const TABS: ReadonlyArray<{ id: AssignmentTab; label: string }> = [
  { id: 'todo', label: '待完成' },
  { id: 'submitted', label: '已繳交' },
];
const PREFIX = 'assignments';

type LoadState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'error'; message: string }
  | { status: 'ready'; agenda: NuniStudyAgenda };

function itemKey(item: AssignmentListItem) {
  return `${item.source}:${item.href}`;
}

function readError(error: unknown): string {
  if (error instanceof NuniError && error.status === 403) return '沒有讀取權限';
  if (error instanceof NuniError && (error.status === 401 || error.code === 'SESSION_CHANGED'))
    return '登入已過期，請重新登入';
  return '請檢查網路後重新讀取';
}

function studyHref(title: string) {
  return `/ai-assistant?q=${encodeURIComponent(`幫我安排時間準備「${title}」`)}`;
}

function deadlineLabel(item: AssignmentOverviewItem, now: number) {
  return item.source === 'tronclass' && !item.dueAt
    ? '截止時間待確認'
    : assignmentDeadlineLabel(item.dueAt, now);
}

function useAgenda(): { state: LoadState; reload: () => void } {
  const { session, loading, pendingLogout } = useNuniSession();
  const classes = useClasses();
  const api = useRef(classes);
  const [epoch, setEpoch] = useState(0);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const account = session?.platformAccountId ?? '';
  const context = session?.context ?? '';
  useEffect(() => {
    api.current = classes;
  });
  useEffect(() => {
    if (loading) {
      setState({ status: 'loading' });
      return;
    }
    if (!account || !context || pendingLogout) {
      setState({ status: 'signed-out' });
      return;
    }
    let active = true;
    setState({ status: 'loading' });
    loadNuniStudyAgenda(api.current, undefined, { cancelled: () => !active })
      .then((agenda) => {
        if (active && agenda !== 'cancelled') setState({ status: 'ready', agenda });
      })
      .catch((error: unknown) => {
        if (active) setState({ status: 'error', message: readError(error) });
      });
    return () => {
      active = false;
    };
  }, [account, context, loading, pendingLogout, epoch]);
  return { state, reload: () => setEpoch((value) => value + 1) };
}

function Detail({
  item,
  now,
  onBack,
}: {
  item: AssignmentListItem;
  now: number;
  onBack: () => void;
}) {
  const pill = assignmentPill(item, now);
  const open = assignmentTab(item) === 'todo';
  return (
    <section className={styles.detail} aria-labelledby="assignment-detail-title">
      <button type="button" className={`${buttonClassName({ variant: 'ghost' })} ${styles.back}`} onClick={onBack}>
        返回作業
      </button>
      <SummaryCard>
        <h2 id="assignment-detail-title">{item.title}</h2>
        <div className={styles.statusRow}>
          {pill ? <StatusPill label={pill.label} tone={pill.tone} icon={false} /> : null}
          <span>{deadlineLabel(item, now)}</span>
        </div>
        <p className={styles.course}>{item.courseName}</p>
      </SummaryCard>
      <Link
        href={item.href}
        prefetch={false}
        className={buttonClassName({ variant: 'primary', size: 'action', fullWidth: true })}
      >
        {hasConfirmedSubmission(item) ? '查看已繳內容' : '開啟作業'}
      </Link>
      {open ? (
        <Link href={studyHref(item.title)} className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}>
          安排準備時間
        </Link>
      ) : null}
      {item.hasFeedback ? (
        <EntryGroup label="評分">
          <EntryRow name="評分與回饋" href="/grades?tab=feedback" />
        </EntryGroup>
      ) : null}
    </section>
  );
}

function AssignmentsWorkspace({
  schoolId,
  schoolLoading,
  schoolUnavailable,
  tronClassEnabled,
}: {
  schoolId: string | null;
  schoolLoading: boolean;
  schoolUnavailable: boolean;
  tronClassEnabled: boolean;
}) {
  const { state, reload } = useAgenda();
  const { session, refresh } = useNuniSession();
  const context = session?.context ?? '';
  const clientNow = useClientNow();
  const now = clientNow ?? 0;
  const refreshInvalidatedSession = useCallback(() => { void refresh(); }, [refresh]);
  const schoolRequested = tronClassEnabled && isProvidenceSchoolId(schoolId);
  const coursework = useTronClassCoursework({
    session: session ? { accountId: session.platformAccountId, context } : null,
    schoolId,
    paused: !tronClassEnabled || schoolLoading,
    automaticallyRead: tronClassEnabled,
    loginRevision: session?.courseworkRevision,
    onSessionInvalidated: refreshInvalidatedSession,
  });
  const schoolActive = schoolRequested && !schoolLoading;
  const schoolSnapshot = schoolActive
    ? currentTronClassCourseworkSnapshot(coursework.view, clientNow ?? undefined)
    : null;
  const schoolBusy = (tronClassEnabled && schoolLoading) || (schoolActive &&
    (coursework.view.phase === 'checking' || coursework.view.phase === 'reading'));
  const schoolReadWarning = !!schoolSnapshot && !!coursework.view.message &&
    coursework.view.message !== '顯示上次讀取的課務，可重新讀取以更新。';
  const platformIncomplete = state.status === 'ready' &&
    (state.agenda.failedCourseIds.length > 0 || state.agenda.limitedCourseIds.length > 0);
  const complete = state.status === 'ready' && !platformIncomplete && !schoolBusy && !schoolUnavailable &&
    !schoolReadWarning && (!schoolActive || schoolAssignmentsComplete(schoolSnapshot));
  const retrySchool = () => { void coursework.load(coursework.view.phase === 'ready'); };
  const [tab, setTab] = useState<AssignmentTab>('todo');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<AssignmentStatusFilter>('all');
  const [sort, setSort] = useState<AssignmentSort>('due');
  const [draftStatus, setDraftStatus] = useState<AssignmentStatusFilter>('all');
  const [draftSort, setDraftSort] = useState<AssignmentSort>('due');
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const items = useMemo<AssignmentListItem[]>(
    () => [
      ...(state.status === 'ready'
        ? state.agenda.tasks
            .map(assignmentFromNuniTask)
            .filter((item): item is AssignmentOverviewItem => item !== null)
            .map((item) => ({
              ...item,
              href: classroomCourseHref(item.courseId, context, { kind: 'assignment', id: item.id }),
            }))
        : []),
      ...schoolAssignmentItems(schoolSnapshot),
    ],
    [state, context, schoolSnapshot],
  );
  const filtered = status !== 'all';
  const searching = query.trim().length > 0;
  const visible = items.filter(
    (item) =>
      (filtered ? matchesAssignmentStatus(item, status, now) : assignmentTab(item) === tab) &&
      matchesAssignmentQuery(item, query),
  );
  const groups =
    sort === 'course'
      ? Array.from(
          (sortAssignments(visible, 'course') as AssignmentListItem[]).reduce((map, item) => {
            map.set(item.courseName, [...(map.get(item.courseName) ?? []), item]);
            return map;
          }, new Map<string, AssignmentListItem[]>()),
        ).map(([label, list]) => ({ key: label, label, items: list }))
      : groupAssignmentsByDue(visible, now).map((group) => ({
          key: group.bucket,
          label: group.bucket === 'undated' && group.items.some((item) => item.source === 'tronclass')
            ? '期限待確認' : group.label,
          items: group.items as AssignmentListItem[],
        }));
  const selected = visible.find((item) => itemKey(item) === selectedKey) ?? null;
  const firstTodo = sortAssignments(
    items.filter((item) => assignmentTab(item) === 'todo'),
    'due',
  )[0];

  let body: React.ReactNode;
  if (state.status === 'loading' && !items.length && !schoolActive) {
    body = <StatusView kind="loading" size="compact" title="正在讀取作業" />;
  } else if (state.status === 'signed-out') {
    body = (
      <StatusView
        kind="unavailable"
        size="compact"
        title="登入後查看作業"
        action={{ label: '登入', href: loginHref('/assignments') }}
      />
    );
  } else {
    body = (
      <div className={styles.layout} data-selected={selected ? 'true' : 'false'}>
        <div className={styles.list}>
          <div className={styles.toolbar}>
            <Input
              type="search"
              label="搜尋作業"
              inputSize="xl"
              placeholder="作業或課程名稱"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              maxLength={80}
            />
            <Button
              variant="default"
              size="action"
              aria-expanded={filterOpen}
              aria-controls="assignments-filters"
              onClick={() => {
                setDraftStatus(status);
                setDraftSort(sort);
                setFilterOpen((value) => !value);
              }}
            >
              篩選
            </Button>
          </div>
          {filterOpen ? (
            <div id="assignments-filters" className={styles.filters}>
              <SectionHeading title="狀態" headingLevel={2} />
              <EntryGroup label="狀態">
                {ASSIGNMENT_STATUS_FILTERS.map(([id, label]) => (
                  <EntryRow key={id} name={label} selected={draftStatus === id} onClick={() => setDraftStatus(id)} />
                ))}
              </EntryGroup>
              <SectionHeading title="排序" headingLevel={2} />
              <EntryGroup label="排序">
                {ASSIGNMENT_SORTS.map(([id, label]) => (
                  <EntryRow key={id} name={label} selected={draftSort === id} onClick={() => setDraftSort(id)} />
                ))}
              </EntryGroup>
              <div className={styles.actions}>
                <Button
                  variant="default"
                  size="action"
                  onClick={() => {
                    setStatus('all');
                    setSort('due');
                    setFilterOpen(false);
                  }}
                >
                  清除篩選
                </Button>
                <Button
                  variant="primary"
                  size="action"
                  onClick={() => {
                    setStatus(draftStatus);
                    setSort(draftSort);
                    setFilterOpen(false);
                  }}
                >
                  套用
                </Button>
              </div>
            </div>
          ) : null}
          {filtered ? (
            <div className={styles.actions}>
              <StatusPill
                label={ASSIGNMENT_STATUS_FILTERS.find(([id]) => id === status)?.[1] ?? ''}
                tone="brand"
                icon={false}
              />
              <Button variant="ghost" onClick={() => setStatus('all')}>
                清除篩選
              </Button>
            </div>
          ) : (
            <SegmentedTabs tabs={TABS} selected={tab} onSelect={setTab} label="作業狀態" idPrefix={PREFIX} />
          )}
          {state.status === 'loading' ? (
            <StatusView kind="loading" size="inline" title="正在讀取課程作業" />
          ) : state.status === 'error' ? (
            <StatusView
              kind="error"
              size="inline"
              title="無法讀取作業"
              details={[{ label: '錯誤', value: state.message }]}
              retryLabel="重新讀取"
              onRetry={reload}
            />
          ) : platformIncomplete ? (
            <StatusView kind="error" size="inline" title="部分課程未讀取" retryLabel="重新讀取" onRetry={reload} />
          ) : null}
          {schoolBusy ? (
            <StatusView kind="loading" size="inline" title="正在讀取校方作業" />
          ) : schoolUnavailable ? (
            <StatusView kind="unavailable" size="inline" title="校園資料尚未確認"
              action={{ label: '選擇校園', href: '/explore' }} />
          ) : schoolActive && coursework.view.phase === 'disabled' ? (
            <StatusView kind="unavailable" size="inline" title="校方作業目前無法讀取" />
          ) : schoolActive && coursework.view.phase === 'disconnected' ? (
            <StatusView
              kind="unavailable"
              size="inline"
              title={coursework.view.reconnect ? '校方連接已失效' : '尚未連接校方作業'}
              action={{ label: coursework.view.reconnect ? '重新連接玩課雲' : '連接靜宜玩課雲', href: tronClassWorkspaceHref() }}
            />
          ) : schoolActive && (coursework.view.phase === 'error' || !schoolSnapshot) ? (
            <StatusView
              kind="error"
              size="inline"
              title="校方作業尚未讀取"
              details={coursework.view.message ? [{ label: '錯誤', value: coursework.view.message }] : undefined}
              retryLabel="重新讀取校方作業"
              onRetry={retrySchool}
            />
          ) : schoolSnapshot && !schoolAssignmentsComplete(schoolSnapshot) ? (
            <StatusView kind="error" size="inline" title="部分校方資料尚未確認" retryLabel="重新讀取校方作業" onRetry={retrySchool} />
          ) : schoolReadWarning ? (
            <StatusView kind="error" size="inline" title="校方作業尚未更新"
              details={[{ label: '錯誤', value: coursework.view.message }]}
              retryLabel="重新讀取校方作業" onRetry={retrySchool} />
          ) : null}
          <div
            className={styles.list}
            {...(filtered
              ? {}
              : { id: tabPanelId(PREFIX, tab), role: 'tabpanel', 'aria-labelledby': tabId(PREFIX, tab) })}
          >
            {searching ? (
              <p className={styles.count} role="status">
                找到 {visible.length} 項
              </p>
            ) : null}
            {groups.length ? (
              groups.map((group) => (
                <section key={group.key} className={styles.section} aria-label={group.label}>
                  <SectionHeading title={group.label} headingLevel={2} />
                  {group.items.map((item) => {
                    const pill = assignmentPill(item, now);
                    return (
                      <TaskCard
                        key={itemKey(item)}
                        title={item.title}
                        status={pill ? <StatusPill label={pill.label} tone={pill.tone} icon={false} /> : undefined}
                        meta={item.source === 'tronclass' && !item.dueAt
                          ? `${item.courseName}・${deadlineLabel(item, now)}` : assignmentMeta(item, now)}
                        ariaLabel={item.source === 'tronclass' && !item.dueAt
                          ? [item.title, item.courseName, deadlineLabel(item, now), pill?.label].filter(Boolean).join('，')
                          : assignmentAccessibilityLabel(item, now)}
                        onClick={() => setSelectedKey(itemKey(item))}
                      />
                    );
                  })}
                </section>
              ))
            ) : complete ? (
              <StatusView
                kind="empty"
                size="compact"
                title={
                  searching || filtered
                    ? '沒有符合條件的作業'
                    : tab === 'todo'
                      ? '目前沒有待完成的作業'
                      : '還沒有繳交紀錄'
                }
              />
            ) : null}
          </div>
          {!filtered && tab === 'todo' && firstTodo ? (
            <Link
              href={studyHref(firstTodo.title)}
              className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}
            >
              安排讀書時間
            </Link>
          ) : null}
        </div>
        {selected ? (
          <Detail item={selected} now={now} onBack={() => setSelectedKey(null)} />
        ) : null}
      </div>
    );
  }

  return body;
}

/** Account and campus changes retire rows and pending reads before a new workspace can render. */
export function AssignmentsPage() {
  const auth = useNuniSession();
  const school = useOptionalSelectedSchool();
  const tronClassEnabled = useTronClassConnectEnabled();
  const schoolId = school
    ? school.requestedUnavailable ? null : school.selectedSchoolId
    : auth.session?.courseworkRevision ? 'pu' : null;
  let body: React.ReactNode;
  if (auth.loading || auth.pendingLogout) {
    body = <StatusView kind="loading" size="compact" title="正在確認登入" />;
  } else if (auth.error) {
    body = <StatusView kind="error" size="compact" title="無法確認登入"
      details={[{ label: '錯誤', value: auth.error }]} retryLabel="重新確認登入" onRetry={() => void auth.refresh()} />;
  } else if (!auth.session) {
    body = <StatusView kind="unavailable" size="compact" title="登入後查看作業"
      action={{ label: '登入', href: loginHref('/assignments') }} />;
  } else {
    body = <AssignmentsWorkspace
      key={JSON.stringify([auth.session.platformAccountId, auth.session.context, schoolId, auth.session.courseworkRevision])}
      schoolId={schoolId}
      schoolLoading={!!school?.loading || school?.catalogStatus === 'loading'}
      schoolUnavailable={tronClassEnabled && (school?.catalogStatus === 'error' || !!school?.requestedUnavailable)}
      tronClassEnabled={tronClassEnabled}
    />;
  }
  return (
    <SiteShell title="作業" compactHeading>
      <div className={styles.page}>
        {body}
        <EntryGroup label="相關">
          <EntryRow name="評分與回饋" icon={<CampusIcon name="course" />} href="/grades?tab=feedback" />
          {tronClassEnabled ? (
            <EntryRow
              name="靜宜玩課雲作業"
              icon={<CampusIcon name="course" />}
              href={tronClassWorkspaceHref()}
              srHint="需連接靜宜玩課雲帳號"
            />
          ) : null}
        </EntryGroup>
      </div>
    </SiteShell>
  );
}
