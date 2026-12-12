'use client';

/**
 * 課程匿名問卷（Figma R407D–R411D）：列表 → 建立 → 伺服器回傳資料列才算已建立；
 * 失敗時保留填寫內容，可查詢目前狀態或返回修改；點問卷看唯讀設定摘要。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { SectionHeading } from '@/components/ui/Headings';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { TaskCard } from '@/components/ui/Rows';
import { FlowStatePanel } from '@/components/flow/FlowStatePanel';
import flow from '@/components/flow/FlowStatePanel.module.css';
import { createCourseSurvey, listCourseSurveys, type CourseSurvey } from './courseSurveys';

type Draft = { title: string; anonymous: boolean };
type View =
  | { kind: 'list' }
  | { kind: 'edit'; error?: string }
  | { kind: 'saving' }
  | { kind: 'done'; survey: CourseSurvey }
  | { kind: 'failed'; message: string; checking?: boolean; checked?: boolean }
  | { kind: 'summary'; survey: CourseSurvey };

type ListState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; surveys: CourseSurvey[] };

const EMPTY_DRAFT: Draft = { title: '', anonymous: true };

function formatTime(value: string | null): string {
  if (!value) return '未設定';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function surveyOpenState(survey: CourseSurvey, now = Date.now()) {
  const open = new Date(survey.open_at).getTime();
  const close = survey.closes_at ? new Date(survey.closes_at).getTime() : null;
  if (Number.isFinite(open) && open > now) return { tone: 'neutral' as const, label: '尚未開放' };
  if (close !== null && close <= now) return { tone: 'neutral' as const, label: '已關閉' };
  return { tone: 'success' as const, label: '開放中' };
}

export function CourseSurveysPanel({ courseId, courseTitle }: { courseId: string; courseTitle: string }) {
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [view, setView] = useState<View>({ kind: 'list' });
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const scope = useRef(0);
  /** Survey ids listed before the last create; a later match must be a new id (R410D). */
  const knownIds = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    const token = ++scope.current;
    setList({ status: 'loading' });
    try {
      const surveys = await listCourseSurveys(courseId);
      if (token === scope.current) setList({ status: 'ready', surveys });
      return surveys;
    } catch (error) {
      if (token === scope.current) {
        setList({ status: 'error', message: error instanceof Error ? error.message : '讀取失敗' });
      }
      return null;
    }
  }, [courseId]);

  useEffect(() => {
    setView({ kind: 'list' });
    setDraft(EMPTY_DRAFT);
    void load();
    return () => {
      scope.current += 1;
    };
  }, [load]);

  async function submit() {
    const title = draft.title.trim();
    if (!title) {
      setView({ kind: 'edit', error: '請輸入問卷標題' });
      return;
    }
    const token = scope.current;
    knownIds.current = list.status === 'ready' ? new Set(list.surveys.map((s) => s.id)) : null;
    setView({ kind: 'saving' });
    try {
      const survey = await createCourseSurvey({ courseId, title, isAnonymous: draft.anonymous });
      if (token !== scope.current) return;
      setView({ kind: 'done', survey });
      setDraft(EMPTY_DRAFT);
      void load();
    } catch (error) {
      if (token !== scope.current) return;
      setView({ kind: 'failed', message: error instanceof Error ? error.message : '建立未完成' });
    }
  }

  async function checkStatus() {
    setView({ kind: 'failed', message: '', checking: true });
    const surveys = await load();
    const before = knownIds.current;
    // Only a row that was not listed before this create counts; a same-titled older
    // survey is not a receipt. Without a prior list we cannot tell, so stay unconfirmed.
    const found = before
      ? surveys?.find((s) => s.title === draft.title.trim() && !before.has(s.id))
      : undefined;
    if (found) {
      setDraft(EMPTY_DRAFT);
      setView({ kind: 'done', survey: found });
      return;
    }
    setView({
      kind: 'failed',
      message: !surveys
        ? '目前無法讀取問卷列表'
        : before
          ? '目前列表中沒有這份問卷'
          : '無法確認是否已建立，請查看問卷列表',
      checked: true,
    });
  }

  const anonymousLabel = (value: boolean) => (value ? '匿名' : '具名');

  if (view.kind === 'done') {
    return (
      <FlowStatePanel
        role="status"
        title={view.survey.is_anonymous ? '匿名問卷已建立' : '問卷已建立'}
        status={{ status: 'done' }}
        items={[
          { label: '課程', value: courseTitle },
          { label: '問卷標題', value: view.survey.title },
          { label: '填答方式', value: anonymousLabel(view.survey.is_anonymous) },
          { label: '處理狀態', value: '已建立' },
        ]}
        secondary={{ label: '返回工作台', onClick: () => setView({ kind: 'list' }) }}
        primary={{
          label: '查看紀錄',
          onClick: () => setView({ kind: 'summary', survey: view.survey }),
        }}
      />
    );
  }

  if (view.kind === 'failed') {
    return (
      <FlowStatePanel
        title="建立匿名問卷未完成"
        srHint="這次變更未完成，請核對內容與目前狀態。已保留本次填寫內容。"
        status={{ status: 'unknown', label: '未確認儲存' }}
        items={[
          { label: '課程', value: courseTitle },
          { label: '問卷標題', value: draft.title.trim() || '—' },
          { label: '填答方式', value: anonymousLabel(draft.anonymous) },
        ]}
        message={view.checking ? undefined : view.message}
        messageTone="error"
        secondary={{
          label: '查詢目前狀態',
          onClick: () => void checkStatus(),
          disabled: view.checking,
          loading: view.checking,
        }}
        primary={{ label: '返回修改', onClick: () => setView({ kind: 'edit' }) }}
      />
    );
  }

  if (view.kind === 'summary') {
    return (
      <FlowStatePanel
        title="問卷設定摘要"
        status={(() => {
          const state = surveyOpenState(view.survey);
          const status =
            state.label === '開放中' ? 'done' : state.label === '尚未開放' ? 'pending' : 'cancelled';
          return { status, label: state.label } as const;
        })()}
        items={[
          { label: '課程', value: courseTitle },
          { label: '問卷', value: view.survey.title },
          { label: '匿名', value: view.survey.is_anonymous ? '是' : '否' },
          { label: '開放時間', value: formatTime(view.survey.open_at) },
          { label: '關閉時間', value: formatTime(view.survey.closes_at) },
        ]}
        primary={{ label: '返回問卷', onClick: () => setView({ kind: 'list' }) }}
      />
    );
  }

  if (view.kind === 'edit' || view.kind === 'saving') {
    const saving = view.kind === 'saving';
    return (
      <form
        aria-labelledby="survey-create-title"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        style={{ display: 'grid', gap: 16, maxWidth: 720 }}
      >
        <SectionHeading id="survey-create-title" title="建立匿名問卷" />
        <Input label="課程" value={courseTitle} readOnly inputSize="xl" />
        <Input
          label="問卷標題"
          required
          inputSize="xl"
          value={draft.title}
          disabled={saving}
          error={view.kind === 'edit' ? view.error : undefined}
          onChange={(event) => setDraft((d) => ({ ...d, title: event.target.value }))}
        />
        <Select
          label="填答方式"
          inputSize="xl"
          value={draft.anonymous ? 'anonymous' : 'named'}
          disabled={saving}
          options={[
            { value: 'anonymous', label: '匿名' },
            { value: 'named', label: '具名' },
          ]}
          onChange={(event) =>
            setDraft((d) => ({ ...d, anonymous: event.target.value === 'anonymous' }))
          }
        />
        <div className={flow.actions}>
          <Button
            type="button"
            size="action"
            disabled={saving}
            onClick={() => setView({ kind: 'list' })}
          >
            取消
          </Button>
          <Button type="submit" variant="primary" size="action" loading={saving}>
            建立問卷
          </Button>
        </div>
      </form>
    );
  }

  return (
    <section aria-labelledby="course-surveys-title" style={{ display: 'grid', gap: 12 }}>
      <SectionHeading
        id="course-surveys-title"
        title="課程匿名問卷"
        action={{ label: '建立問卷', onClick: () => setView({ kind: 'edit' }) }}
      />
      {list.status === 'loading' ? (
        <StatusView kind="loading" size="compact" title="正在讀取問卷…" />
      ) : list.status === 'error' ? (
        <StatusView
          kind="error"
          size="compact"
          title="問卷列表讀取失敗"
          details={[{ label: '錯誤', value: list.message, tone: 'danger' }]}
          onRetry={() => void load()}
        />
      ) : list.surveys.length === 0 ? (
        <StatusView
          kind="empty"
          size="compact"
          title="這門課還沒有問卷"
          action={{ label: '建立問卷', onClick: () => setView({ kind: 'edit' }) }}
        />
      ) : (
        <ul style={{ display: 'grid', gap: 8, margin: 0, padding: 0, listStyle: 'none' }}>
          {list.surveys.map((survey) => {
            const state = surveyOpenState(survey);
            return (
              <li key={survey.id}>
                <TaskCard
                  title={survey.title}
                  status={<StatusPill tone={state.tone} label={state.label} />}
                  meta={`${survey.is_anonymous ? '匿名' : '具名'}・${formatTime(survey.open_at)}`}
                  onClick={() => setView({ kind: 'summary', survey })}
                  ariaLabel={`${survey.title}，${state.label}，查看設定`}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
