'use client';

import { useState } from 'react';
import { WRITE_FLOW_COPY, writeFlowErrorPhase } from '@campus/shared/src/writeFlow';
import { Button } from '@/components/ui/Button';
import { PageTitle } from '@/components/ui/Headings';
import { Input, Select } from '@/components/ui/Input';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { WriteResultPanel } from '@/components/writeFlow/WriteFlow';
import flow from '@/components/writeFlow/WriteFlow.module.css';
import { getBrowserSupabase } from '@/lib/supabase-browser';

type Course = { id: string; title: string };
type Phase = 'editing' | 'submitting' | 'done' | 'failed' | 'denied';

/**
 * 建立評分規準名稱 (lms.rubrics R430D–R432D). Only the name is stored; rubric criteria,
 * levels and points have no editor yet (R433D, {@link RubricContentUnavailable}).
 */
export function RubricNameCreator({
  courses,
  initialCourseId,
  onClose,
}: {
  courses: readonly Course[];
  initialCourseId: string;
  onClose: (created: boolean) => void;
}) {
  const [courseId, setCourseId] = useState(initialCourseId);
  const [title, setTitle] = useState('');
  const [phase, setPhase] = useState<Phase>('editing');
  const courseTitle = courses.find((course) => course.id === courseId)?.title ?? '—';
  const items = [
    { label: '課程', value: courseTitle },
    { label: '規準名稱', value: title.trim() || '—' },
  ];

  async function submit() {
    const name = title.trim();
    if (!courseId || !name) return;
    setPhase('submitting');
    try {
      const { error } = await getBrowserSupabase()
        .from('rubrics')
        .insert({ course_id: courseId, title: name });
      if (error) throw error;
      setPhase('done');
    } catch (error) {
      setPhase(writeFlowErrorPhase(error));
    }
  }

  if (phase === 'done' || phase === 'denied') {
    return (
      <WriteResultPanel
        phase={phase}
        action="建立評分規準名稱"
        title={phase === 'done' ? '評分規準名稱已建立' : '沒有建立評分規準的權限'}
        items={items}
        deniedHint="只有本校教學管理者可以建立評分規準。"
        onBack={() => onClose(false)}
        onCheckStatus={() => onClose(false)}
        actions={phase === 'done' ? [{ label: '返回規準列表', onClick: () => onClose(true) }] : undefined}
      />
    );
  }

  return (
    <form
      className={flow.panel}
      aria-label="建立評分規準名稱"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <PageTitle title={phase === 'failed' ? '建立評分規準名稱未完成' : '建立評分規準名稱'} />
      <SummaryCard as="div">
        <Select
          label="課程 *"
          inputSize="xl"
          value={courseId}
          required
          placeholder="選擇課程"
          error={phase === 'failed' ? WRITE_FLOW_COPY.fieldError : undefined}
          options={courses.map((course) => ({ value: course.id, label: course.title }))}
          onChange={(event) => {
            setCourseId(event.target.value);
            setPhase('editing');
          }}
        />
        <Input
          label="規準名稱 *"
          inputSize="xl"
          value={title}
          required
          maxLength={120}
          onChange={(event) => {
            setTitle(event.target.value);
            if (phase === 'failed') setPhase('editing');
          }}
        />
      </SummaryCard>
      {phase === 'failed' ? (
        <WriteResultPanel
          phase="failed"
          action="建立評分規準名稱"
          headingLevel={3}
          onCheckStatus={() => onClose(false)}
          onBack={() => setPhase('editing')}
        />
      ) : (
        <div className={flow.actions}>
          <Button type="button" size="action" onClick={() => onClose(false)}>
            {WRITE_FLOW_COPY.cancel}
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="action"
            disabled={!courseId || !title.trim()}
            loading={phase === 'submitting'}
          >
            建立規準
          </Button>
        </div>
      )}
    </form>
  );
}

/** R433D: rubric criteria / levels / points have no editor yet. */
export function RubricContentUnavailable({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <StatusView
      kind="unavailable"
      title="評分規準內容尚未開放"
      description={undefined}
      details={[
        { label: '規準名稱', value: title },
        { label: '服務狀態', value: '尚未開放' },
      ]}
      action={{ label: '返回規準列表', onClick: onBack }}
    />
  );
}
