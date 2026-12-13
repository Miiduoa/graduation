'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { RequireAdmin } from '@/components/RequireAdmin';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { TaskCard } from '@/components/ui/Rows';
import { LmsCreateFlow, taipeiLocalToIso } from '../LmsCreateFlow';
import flowStyles from '../LmsCreateFlow.module.css';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import { CourseSurveysPanel } from '@/features/lms-surveys/CourseSurveysPanel';
import { BadgesPanel } from './BadgesPanel';
import { CourseGroupsPanel, type CourseGroup, type CourseGroupsApi } from './CourseGroupsPanel';

const groupsApi: CourseGroupsApi = {
  async list(courseId) {
    const { data, error } = await getBrowserSupabase()
      .from('course_groups')
      .select('id, name, max_members, is_self_signup')
      .eq('course_id', courseId)
      .order('name');
    if (error) throw error;
    return (data ?? []) as CourseGroup[];
  },
  async autoAssign(courseId, groupCount) {
    const { data, error } = await getBrowserSupabase().rpc('auto_assign_course_groups', {
      p_course_id: courseId,
      p_target_group_count: groupCount,
    });
    if (error) throw error;
    // Only a numeric reply is a receipt; null/blank must not read as "0 assigned".
    const assigned =
      typeof data === 'number' ? data : typeof data === 'string' && data.trim() ? Number(data) : NaN;
    if (!Number.isFinite(assigned)) throw new Error('auto_assign_course_groups returned no count');
    return assigned;
  },
};

type CourseRow = { id: string; title: string };
type CalendarEvent = {
  id: string;
  course_id: string | null;
  scope: string;
  title: string;
  starts_at: string;
  source_kind: string | null;
};

type Tab = 'calendar' | 'surveys' | 'groups' | 'badges';

export default function Wave5Page() {
  const [tab, setTab] = useState<Tab>('calendar');
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [courseId, setCourseId] = useState('');
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loadedAt, setLoadedAt] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creatingEvent, setCreatingEvent] = useState(false);

  const loadCourses = useCallback(async () => {
    const supabase = getBrowserSupabase();
    const { data, error: qErr } = await supabase
      .from('courses')
      .select('id, title')
      .order('created_at', { ascending: false })
      .limit(200);
    if (qErr) {
      setError(qErr.message);
      return;
    }
    setCourses((data ?? []) as CourseRow[]);
  }, []);

  useEffect(() => {
    void loadCourses();
  }, [loadCourses]);

  const reload = useCallback(async () => {
    if (!courseId) return;
    const supabase = getBrowserSupabase();

    if (tab === 'calendar') {
      const { data } = await supabase.rpc('my_calendar_events', {
        p_from: new Date(Date.now() - 30 * 86400_000).toISOString(),
        p_to: new Date(Date.now() + 90 * 86400_000).toISOString(),
      });
      setLoadedAt(Date.now());
      setEvents(((data ?? []) as CalendarEvent[]).filter((e) => e.course_id === courseId || e.scope === 'platform'));
    }
  }, [courseId, tab]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function createCalendarEvent(values: Record<string, string>): Promise<string | null> {
    const startsAt = taipeiLocalToIso(values.startsAt);
    if (!startsAt) return '開始日期時間格式不正確。';
    const supabase = getBrowserSupabase();
    const { error: ie } = await supabase.from('calendar_events').insert({
      course_id: courseId, scope: 'course', title: values.title.trim(), starts_at: startsAt, source_kind: 'manual',
    });
    return ie ? ie.message : null;
  }

  const subtitle = useMemo(() => courses.find((c) => c.id === courseId)?.title ?? '', [courses, courseId]);

  return (
    <RequireAdmin>
      <h2>課程活動</h2>
      {error ? <p style={{ color: 'var(--danger)' }}>{error}</p> : null}
      {info ? <p style={{ color: 'var(--success)' }}>{info}</p> : null}

      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontWeight: 700, fontSize: 13 }}>課程</span>
          <select
            value={courseId}
            onChange={(e) => setCourseId(e.target.value)}
            style={selectStyle}>
            <option value="">請選課…</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>{c.title}</option>
            ))}
          </select>
        </label>

        <div style={{ display: 'flex', gap: 6 }}>
          {(['calendar', 'surveys', 'groups', 'badges'] as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              style={{
                ...tabBtn,
                background: tab === t ? 'var(--brand)' : 'var(--surface)',
                color: tab === t ? 'var(--on-brand)' : 'var(--text)',
              }}>
              {labelOf(t)}
            </button>
          ))}
        </div>
      </div>

      {subtitle ? <p style={{ marginTop: 12, fontWeight: 600 }}>{subtitle}</p> : null}

      {!courseId ? (
        <p style={{ color: 'var(--muted)' }}>請先選課。</p>
      ) : (
        <div style={{ marginTop: 16, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 }}>
          {tab === 'calendar' ? (
            creatingEvent ? (
              <LmsCreateFlow
                key={courseId}
                copy={{
                  title: '新增課程行事曆活動',
                  doneTitle: '課程行事曆活動已建立',
                  failedTitle: '新增課程行事曆活動未完成',
                  submitLabel: '建立活動',
                }}
                courseTitle={subtitle}
                fields={[
                  { key: 'title', label: '活動標題', required: true },
                  { key: 'startsAt', label: '開始日期時間', type: 'datetime-local', required: true },
                ]}
                submit={createCalendarEvent}
                onClose={() => {
                  setCreatingEvent(false);
                  void reload();
                }}
              />
            ) : (
              <>
                <Button variant="primary" size="action" onClick={() => setCreatingEvent(true)}>
                  新增行事曆活動
                </Button>
                {events.length ? (
                  <ul className={flowStyles.list} aria-label="課程行事曆">
                    {events.map((e) => (
                      <li key={e.id}>
                        <TaskCard
                          title={e.title}
                          status={
                            Date.parse(e.starts_at) > loadedAt ? (
                              <StatusPill status="pending" label="已排程" />
                            ) : (
                              <StatusPill tone="neutral" label="已過開始時間" />
                            )
                          }
                          meta={[
                            new Date(e.starts_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }),
                            e.source_kind === 'manual' ? '手動建立' : e.source_kind,
                          ].filter(Boolean).join(' · ')}
                        />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <StatusView kind="empty" size="compact" headingLevel={3} title="這門課目前沒有行事曆活動" />
                )}
              </>
            )
          ) : tab === 'surveys' ? (
            <CourseSurveysPanel key={courseId} courseId={courseId} courseTitle={subtitle} />
          ) : tab === 'groups' ? (
            <CourseGroupsPanel key={courseId} courseId={courseId} courseTitle={subtitle} api={groupsApi} />
          ) : (
            <BadgesPanel key={courseId} courseId={courseId} courseTitle={subtitle} />
          )}
        </div>
      )}
    </RequireAdmin>
  );
}

function labelOf(t: Tab): string {
  if (t === 'calendar') return '行事曆';
  if (t === 'surveys') return '問卷';
  if (t === 'groups') return '小組';
  return '徽章';
}

const selectStyle: React.CSSProperties = {
  padding: '10px 12px',
  borderRadius: 10,
  border: '1px solid var(--border-strong)',
  fontSize: 14,
  minWidth: 220,
};
const tabBtn: React.CSSProperties = {
  padding: '8px 14px',
  borderRadius: 8,
  border: '1px solid var(--border-strong)',
  fontWeight: 700,
  cursor: 'pointer',
};
const primaryBtn: React.CSSProperties = {
  padding: '10px 14px',
  borderRadius: 10,
  border: '1px solid var(--brand)',
  background: 'var(--brand)',
  color: 'var(--on-brand)',
  fontWeight: 700,
  cursor: 'pointer',
};
const listItem: React.CSSProperties = {
  padding: 12,
  border: '1px solid var(--border)',
  borderRadius: 8,
  marginBottom: 8,
};
