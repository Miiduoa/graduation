'use client';

import { useState } from 'react';
import {
  clubEventDraftErrors,
  clubEventTimeLabel,
  clubEventTimeRangeLabel,
  clubEventVisibilityLabel,
  emptyClubEventDraft,
  type ClubEventDraft,
  type ClubEventDraftKey,
} from '@campus/shared/src/clubEventDraft';
import { Button, Input, Select, SummaryCard } from '@/components/ui';

export type ClubEventOutcome = 'done' | 'failed' | 'stale';
type Stage = 'edit' | 'confirm' | 'done' | 'failed';

const FIELDS: ReadonlyArray<[ClubEventDraftKey, string, 'text' | 'number' | 'datetime-local']> = [
  ['title', '活動名稱', 'text'],
  ['location', '地點', 'text'],
  ['startsAt', '開始時間', 'datetime-local'],
  ['endsAt', '結束時間', 'datetime-local'],
  ['capacity', '名額', 'number'],
  ['registrationDeadline', '報名截止', 'datetime-local'],
  ['cancellationDeadline', '取消截止', 'datetime-local'],
];

const actions = { display: 'flex', gap: 12, flexWrap: 'wrap' } as const;
const visuallyHidden = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
} as const;

function summaryRows(draft: ClubEventDraft, clubName: string) {
  return [
    { label: '社團', value: clubName },
    { label: '活動', value: draft.title.trim() },
    {
      label: '時間地點',
      value: `${clubEventTimeRangeLabel(draft.startsAt, draft.endsAt)} · ${draft.location.trim()}`,
    },
    {
      label: '名額與對象',
      value: `${draft.capacity.trim()} 人 · ${clubEventVisibilityLabel(draft.visibility)}`,
    },
    {
      label: '報名／取消截止',
      value: `${clubEventTimeLabel(draft.registrationDeadline)} / ${clubEventTimeLabel(draft.cancellationDeadline)}`,
    },
  ];
}

/** R555D–R559D: 建立社團活動 → 核對 → 已建立 / 未完成; field errors stay on the field. */
export function ClubEventComposer({
  clubName,
  busy,
  create,
  onRefresh,
}: {
  clubName: string;
  busy: boolean;
  create(draft: ClubEventDraft): Promise<ClubEventOutcome>;
  onRefresh(): void;
}) {
  const [draft, setDraft] = useState<ClubEventDraft>(emptyClubEventDraft);
  const [errors, setErrors] = useState<Partial<Record<ClubEventDraftKey, string>>>({});
  const [stage, setStage] = useState<Stage>('edit');
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState<ClubEventDraft | null>(null);

  async function send() {
    const outcome = await create(draft);
    if (outcome === 'stale') return;
    setChecked(false);
    if (outcome === 'done') {
      setSent(draft);
      setDraft(emptyClubEventDraft());
      setStage('done');
    } else setStage('failed');
  }

  if (stage === 'done' && sent)
    return (
      <SummaryCard
        title="社團活動已建立"
        items={[...summaryRows(sent, clubName), { label: '處理狀態', value: '社團活動已建立' }]}
      >
        <Button size="action" variant="secondary" onClick={() => setStage('edit')}>
          建立另一個活動
        </Button>
      </SummaryCard>
    );

  if (stage === 'confirm')
    return (
      <SummaryCard title="確認建立社團活動" items={summaryRows(draft, clubName)}>
        <p id="club-event-scope" style={visuallyHidden}>
          此活動只建立於社團空間，校園活動需另行發布。
        </p>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
          <input
            type="checkbox"
            checked={checked}
            aria-describedby="club-event-scope"
            onChange={(event) => setChecked(event.target.checked)}
          />
          我已核對內容
        </label>
        <div style={actions}>
          <Button size="action" variant="default" disabled={busy} onClick={() => setStage('edit')}>
            返回修改
          </Button>
          <Button
            size="action"
            variant="primary"
            disabled={busy || !checked}
            loading={busy}
            onClick={() => void send()}
          >
            建立活動
          </Button>
        </div>
      </SummaryCard>
    );

  const failed = stage === 'failed';
  return (
    <SummaryCard title={failed ? '建立社團活動未完成' : '新增活動'}>
      {failed ? (
        <p role="alert" style={{ margin: 0, color: 'var(--danger)' }}>
          這次變更未完成，請核對內容與目前狀態。
        </p>
      ) : null}
      <form
        noValidate
        style={{ display: 'grid', gap: 12 }}
        onSubmit={(event) => {
          event.preventDefault();
          const next = clubEventDraftErrors(draft);
          setErrors(next);
          if (Object.keys(next).length === 0) setStage('confirm');
        }}
      >
        {FIELDS.map(([key, label, type]) => (
          <Input
            key={key}
            name={key}
            label={label}
            type={type}
            inputSize="xl"
            min={type === 'number' ? 1 : undefined}
            value={draft[key]}
            error={errors[key]}
            onChange={(event) => {
              const value = event.target.value;
              setDraft((old) => ({ ...old, [key]: value }));
            }}
          />
        ))}
        <Select
          label="活動對象"
          name="visibility"
          value={draft.visibility}
          onChange={(event) =>
            setDraft((old) => ({
              ...old,
              visibility: event.target.value === 'public' ? 'public' : 'members',
            }))
          }
          options={[
            { value: 'members', label: '只限社員' },
            { value: 'public', label: '公開給本校學生' },
          ]}
        />
        {failed ? (
          <dl style={{ margin: 0 }}>
            <dt>處理狀態</dt>
            <dd style={{ margin: 0 }}>資料未確認儲存，已保留本次填寫內容。</dd>
          </dl>
        ) : null}
        <div style={actions}>
          {failed ? (
            <Button type="button" size="action" variant="default" disabled={busy} onClick={onRefresh}>
              查詢目前狀態
            </Button>
          ) : null}
          <Button type="submit" size="action" variant="primary" disabled={busy}>
            確認內容
          </Button>
        </div>
      </form>
    </SummaryCard>
  );
}
