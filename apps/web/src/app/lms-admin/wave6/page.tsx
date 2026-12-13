'use client';

import Link from 'next/link';
import { buttonClassName } from '@/components/ui/Button';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { RequireAdmin } from '@/components/RequireAdmin';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { StatusView } from '@/components/ui/StatusView';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import { ExternalMark, NEW_TAB_LABEL } from '@/components/ExternalMark';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { TaskCard } from '@/components/ui/Rows';
import { LmsCreateFlow, taipeiLocalToIso } from '../LmsCreateFlow';
import flowStyles from '../LmsCreateFlow.module.css';

const MEETING_PROVIDERS = [
  { value: 'google_meet', label: 'Google Meet' },
  { value: 'teams', label: 'Microsoft Teams' },
  { value: 'zoom', label: 'Zoom' },
  { value: 'webex', label: 'Webex' },
  { value: 'bbb', label: 'BigBlueButton' },
  { value: 'other', label: '其他' },
] as const;

function providerLabel(provider: string): string {
  return MEETING_PROVIDERS.find((p) => p.value === provider)?.label ?? provider;
}

const LIVESTREAM_STATUS: Record<string, { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = {
  scheduled: { label: '已排程', tone: 'neutral' },
  live: { label: '直播中', tone: 'success' },
  ended: { label: '已結束', tone: 'neutral' },
  cancelled: { label: '已取消', tone: 'danger' },
};

function livestreamPill(status: string) {
  const known = LIVESTREAM_STATUS[status];
  return <StatusPill tone={known?.tone ?? 'neutral'} label={known?.label ?? status} />;
}

/** A meeting whose start time has passed is no longer "scheduled". */
function meetingPill(startsAt: string) {
  return Date.parse(startsAt) > Date.now() ? (
    <StatusPill status="pending" label="已排程" />
  ) : (
    <StatusPill tone="neutral" label="已過開始時間" />
  );
}

function taipeiTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
}
import { RubricContentUnavailable, RubricNameCreator } from './RubricNameCreator';

type CourseRow = { id: string; title: string };
type LtiTool = {
  id: string; name: string; client_id: string; issuer: string;
  is_active: boolean; created_at: string;
};
type Rubric = {
  id: string; course_id: string; title: string; description: string;
  bound_kind: string | null; bound_id: string | null;
};
type Meeting = {
  id: string; provider: string; title: string; meeting_url: string;
  starts_at: string; ends_at: string | null;
};
type Livestream = {
  id: string; title: string; status: string; hls_play_url: string | null;
  scheduled_at: string;
};
type Workload = {
  teacher_id: string; course_id: string;
  announcements_authored: number; forum_posts_authored: number;
  submissions_graded: number; essay_manual_scored: number;
  live_sessions_hosted: number;
};

type Tab = 'lti' | 'rubric' | 'meeting' | 'livestream' | 'workload';

export default function Wave6Page() {
  const [tab, setTab] = useState<Tab>('lti');
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [courseId, setCourseId] = useState('');
  const [tools, setTools] = useState<LtiTool[]>([]);
  const [rubrics, setRubrics] = useState<Rubric[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [livestreams, setLivestreams] = useState<Livestream[]>([]);
  const [workload, setWorkload] = useState<Workload[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState<'meeting' | 'livestream' | null>(null);
  const [rubricMode, setRubricMode] = useState<
    { kind: 'list' } | { kind: 'create' } | { kind: 'content'; title: string }
  >({ kind: 'list' });
  const [rubricState, setRubricState] = useState<'loading' | 'ready' | 'error'>('ready');

  useEffect(() => {
    (async () => {
      const supabase = getBrowserSupabase();
      const { data } = await supabase
        .from('courses')
        .select('id, title')
        .order('created_at', { ascending: false })
        .limit(200);
      setCourses((data ?? []) as CourseRow[]);
    })();
  }, []);

  const reload = useCallback(async () => {
    const supabase = getBrowserSupabase();
    if (tab === 'lti') {
      const { data, error: e } = await supabase
        .from('lti_tools')
        .select('id, name, client_id, issuer, is_active, created_at')
        .order('created_at', { ascending: false });
      if (e) setError(e.message);
      setTools((data ?? []) as LtiTool[]);
    } else if (tab === 'workload') {
      const { data, error: e } = await supabase.rpc('admin_teacher_workload');
      if (e) setError(e.message);
      setWorkload((data ?? []) as Workload[]);
    } else if (courseId) {
      if (tab === 'rubric') {
        setRubricState('loading');
        const { data, error: e } = await supabase
          .from('rubrics')
          .select('id, course_id, title, description, bound_kind, bound_id')
          .eq('course_id', courseId);
        setRubricState(e ? 'error' : 'ready');
        setRubrics((data ?? []) as Rubric[]);
      } else if (tab === 'meeting') {
        const { data, error: e } = await supabase
          .from('course_meetings')
          .select('id, provider, title, meeting_url, starts_at, ends_at')
          .eq('course_id', courseId)
          .order('starts_at', { ascending: false });
        if (e) setError(e.message);
        setMeetings((data ?? []) as Meeting[]);
      } else if (tab === 'livestream') {
        const { data, error: e } = await supabase
          .from('livestream_sessions')
          .select('id, title, status, hls_play_url, scheduled_at')
          .eq('course_id', courseId)
          .order('scheduled_at', { ascending: false });
        if (e) setError(e.message);
        setLivestreams((data ?? []) as Livestream[]);
      }
    }
  }, [tab, courseId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function addMeeting(values: Record<string, string>): Promise<string | null> {
    const startsAt = taipeiLocalToIso(values.startsAt);
    if (!startsAt) return '開始時間格式不正確。';
    const supabase = getBrowserSupabase();
    const { error: e } = await supabase.from('course_meetings').insert({
      course_id: courseId,
      provider: values.provider || 'other',
      title: values.title.trim(),
      meeting_url: values.url.trim(),
      starts_at: startsAt,
    });
    return e ? e.message : null;
  }

  async function addLivestream(values: Record<string, string>): Promise<string | null> {
    const scheduledAt = taipeiLocalToIso(values.scheduledAt);
    if (!scheduledAt) return '排定時間格式不正確。';
    const supabase = getBrowserSupabase();
    const { error: e } = await supabase.from('livestream_sessions').insert({
      course_id: courseId,
      title: values.title.trim(),
      hls_play_url: values.hls.trim(),
      scheduled_at: scheduledAt,
    });
    return e ? e.message : null;
  }

  const closeCreate = () => {
    setCreating(null);
    void reload();
  };

  const subtitle = useMemo(() => courses.find((c) => c.id === courseId)?.title ?? '', [courses, courseId]);

  return (
    <RequireAdmin>
      <h2>教學工具、直播與工作量</h2>
      {error ? <p style={{ color: 'var(--danger)' }}>{error}</p> : null}
      {info ? <p style={{ color: 'var(--success)' }}>{info}</p> : null}

      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontWeight: 700, fontSize: 13 }}>課程（LTI／工作量不需）</span>
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)} style={selectStyle}>
            <option value="">請選課…</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </label>
        <div style={{ display: 'flex', gap: 6 }}>
          {(['lti', 'rubric', 'meeting', 'livestream', 'workload'] as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => { setTab(t); setCreating(null); }}
              style={{ ...tabBtn, background: tab === t ? 'var(--brand)' : 'var(--surface)', color: tab === t ? 'var(--on-brand)' : 'var(--text)' }}>
              {labelOf(t)}
            </button>
          ))}
        </div>
      </div>

      {subtitle ? <p style={{ marginTop: 12, fontWeight: 600 }}>{subtitle}</p> : null}

      <div style={{ marginTop: 16, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 }}>
        {tab === 'lti' ? (
          <>
            <Link href="/lms-admin/lti" className={buttonClassName({ variant: 'primary', size: 'action' })}>
              管理外部教學工具
            </Link>
            <ul style={{ marginTop: 12, padding: 0, listStyle: 'none' }}>
              {tools.map((t) => (
                <li key={t.id} style={listItem}>
                  <strong>{t.name}</strong>
                </li>
              ))}
            </ul>
          </>
        ) : tab === 'rubric' ? (
          rubricMode.kind === 'create' ? (
            <RubricNameCreator
              courses={courses}
              initialCourseId={courseId}
              onClose={() => {
                setRubricMode({ kind: 'list' });
                void reload();
              }}
            />
          ) : rubricMode.kind === 'content' ? (
            <RubricContentUnavailable
              title={rubricMode.title}
              onBack={() => setRubricMode({ kind: 'list' })}
            />
          ) : (
            <>
              <button type="button" onClick={() => setRubricMode({ kind: 'create' })} disabled={busy} style={primaryBtn}>建立評分規準</button>
              {!courseId ? null : rubricState === 'loading' ? (
                <StatusView kind="loading" size="compact" title="正在讀取評分規準" />
              ) : rubricState === 'error' ? (
                <StatusView kind="error" size="compact" title="無法讀取評分規準" onRetry={() => void reload()} />
              ) : rubrics.length === 0 ? (
                <StatusView kind="empty" size="compact" title="這門課還沒有評分規準" />
              ) : (
                <EntryGroup label="評分規準">
                  {rubrics.map((r) => (
                    <EntryRow
                      key={r.id}
                      name={r.title}
                      srHint="規準分項、等級與配分尚未開放編輯"
                      onClick={() => setRubricMode({ kind: 'content', title: r.title })}
                    />
                  ))}
                </EntryGroup>
              )}
            </>
          )
        ) : (tab === 'meeting' || tab === 'livestream') && !courseId ? (
          <StatusView kind="empty" size="compact" headingLevel={3} title="請先選擇課程" />
        ) : tab === 'meeting' && creating === 'meeting' ? (
          <LmsCreateFlow
            key={courseId}
            copy={{
              title: '新增線上會議',
              doneTitle: '線上會議已建立',
              failedTitle: '新增線上會議未完成',
              submitLabel: '新增會議',
            }}
            courseTitle={subtitle}
            fields={[
              { key: 'title', label: '會議標題', required: true },
              { key: 'url', label: '會議網址', type: 'url', required: true },
              { key: 'startsAt', label: '開始時間', type: 'datetime-local', required: true },
              { key: 'provider', label: '會議平台', type: 'select', options: MEETING_PROVIDERS, initial: 'google_meet' },
            ]}
            submit={addMeeting}
            onClose={closeCreate}
          />
        ) : tab === 'livestream' && creating === 'livestream' ? (
          <LmsCreateFlow
            key={courseId}
            copy={{
              title: '排程課程直播',
              doneTitle: '課程直播已排程',
              failedTitle: '排程課程直播未完成',
              submitLabel: '排程直播',
            }}
            courseTitle={subtitle}
            fields={[
              { key: 'title', label: '直播標題', required: true },
              { key: 'scheduledAt', label: '排定時間', type: 'datetime-local', required: true },
              { key: 'hls', label: 'HLS 播放網址', type: 'url' },
            ]}
            submit={addLivestream}
            onClose={closeCreate}
          />
        ) : tab === 'meeting' ? (
          <>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <Button variant="primary" size="action" onClick={() => setCreating('meeting')}>新增會議</Button>
              <Button size="action" onClick={() => { setTab('livestream'); setCreating('livestream'); }}>排程直播</Button>
            </div>
            {meetings.length ? (
              <ul className={flowStyles.list} aria-label="課程線上會議">
                {meetings.map((m) => (
                  <li key={m.id} className={flowStyles.item}>
                    <TaskCard
                      title={m.title}
                      status={meetingPill(m.starts_at)}
                      meta={`${taipeiTime(m.starts_at)} · ${providerLabel(m.provider)}`}
                    />
                    {/^https:\/\//i.test(m.meeting_url) ? (
                      <a
                        className={flowStyles.link}
                        href={m.meeting_url}
                        target="_blank"
                        rel="noreferrer noopener"
                        aria-label={`開啟會議：${m.title}${NEW_TAB_LABEL}`}
                      >
                        開啟會議
                        <ExternalMark />
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <StatusView kind="empty" size="compact" headingLevel={3} title="這門課目前沒有線上會議" />
            )}
          </>
        ) : tab === 'livestream' ? (
          <>
            <Button variant="primary" size="action" onClick={() => setCreating('livestream')}>排程直播</Button>
            {livestreams.length ? (
              <ul className={flowStyles.list} aria-label="課程直播">
                {livestreams.map((ls) => (
                  <li key={ls.id}>
                    <TaskCard
                      title={ls.title}
                      status={livestreamPill(ls.status)}
                      meta={taipeiTime(ls.scheduled_at)}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <StatusView kind="empty" size="compact" headingLevel={3} title="這門課目前沒有排程直播" />
            )}
          </>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'var(--bg-soft)' }}>
                  <th style={cellStyle}>teacher_id</th>
                  <th style={cellStyle}>course_id</th>
                  <th style={cellStyle}>公告</th>
                  <th style={cellStyle}>論壇</th>
                  <th style={cellStyle}>批改</th>
                  <th style={cellStyle}>essay 複閱</th>
                  <th style={cellStyle}>主持 live</th>
                </tr>
              </thead>
              <tbody>
                {workload.map((w) => (
                  <tr key={`${w.teacher_id}-${w.course_id}`}>
                    <td style={{ ...cellStyle, fontFamily: 'monospace', fontSize: 11 }}>{w.teacher_id}</td>
                    <td style={{ ...cellStyle, fontFamily: 'monospace', fontSize: 11 }}>{w.course_id}</td>
                    <td style={cellStyle}>{w.announcements_authored}</td>
                    <td style={cellStyle}>{w.forum_posts_authored}</td>
                    <td style={cellStyle}>{w.submissions_graded}</td>
                    <td style={cellStyle}>{w.essay_manual_scored}</td>
                    <td style={cellStyle}>{w.live_sessions_hosted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </RequireAdmin>
  );
}

function labelOf(t: Tab): string {
  if (t === 'lti') return 'LTI 工具';
  if (t === 'rubric') return '評分規準';
  if (t === 'meeting') return '會議';
  if (t === 'livestream') return '直播';
  return '工作量';
}

const selectStyle: React.CSSProperties = { padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border-strong)', fontSize: 14, minWidth: 220 };
const tabBtn: React.CSSProperties = { padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border-strong)', fontWeight: 700, cursor: 'pointer' };
const primaryBtn: React.CSSProperties = { padding: '10px 14px', borderRadius: 10, border: '1px solid var(--brand)', background: 'var(--brand)', color: 'var(--on-brand)', fontWeight: 700, cursor: 'pointer' };
const listItem: React.CSSProperties = { padding: 12, border: '1px solid var(--border)', borderRadius: 8, marginBottom: 8 };
const cellStyle: React.CSSProperties = { padding: 8, border: '1px solid var(--border)', textAlign: 'left' };
