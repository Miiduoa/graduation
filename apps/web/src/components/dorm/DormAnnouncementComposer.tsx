'use client';

import { useState } from 'react';
import { dormAnnouncementDraftError } from '@campus/shared/src/dormWorkflow';
import { Button, Input, SummaryCard, Textarea } from '@/components/ui';

/** What the server confirmed for one publish attempt. `stale` = account or scope changed. */
export type DormAnnounceOutcome = 'done' | 'pushPending' | 'failed' | 'stale';

type Stage = 'edit' | 'confirm' | 'done' | 'failed' | 'pushPending';

type Props = {
  building: string;
  title: string;
  body: string;
  onChange(key: 'announceBuilding' | 'announceTitle' | 'announceBody', value: string): void;
  busy: boolean;
  /** The saved draft already has a publication with pushes left to send. */
  pushPending: boolean;
  publish(): Promise<DormAnnounceOutcome>;
  onRefresh(): void;
  /** Clears the sent draft once the publication and its pushes are confirmed. */
  onFinished(): void;
};

const AUDIENCE = '僅本棟住宿名冊內的人';

function fieldFor(error: string | null): 'building' | 'title' | 'body' | null {
  if (!error) return null;
  if (error.includes('棟別')) return 'building';
  if (error.includes('標題')) return 'title';
  return 'body';
}

/** R517D–R521D: edit → 核對 → 已發布 / 未完成 / 推播待完成. */
export function DormAnnouncementComposer(props: Props) {
  const { building, title, body, busy, pushPending } = props;
  const [stage, setStage] = useState<Stage>(pushPending ? 'pushPending' : 'edit');
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState({ building: '', title: '' });
  const errorField = fieldFor(error);

  async function send() {
    setSent({ building: building.trim(), title: title.trim() });
    const outcome = await props.publish();
    if (outcome === 'stale') return;
    setChecked(false);
    if (outcome === 'done') {
      props.onFinished();
      setStage('done');
    } else setStage(outcome);
  }

  if (stage === 'done')
    return (
      <SummaryCard
        title="本棟公告已發布"
        items={[
          { label: '公告棟別', value: sent.building },
          { label: '公告標題', value: sent.title },
          { label: '通知對象', value: AUDIENCE },
          { label: '處理狀態', value: '本棟公告已發布' },
        ]}
      >
        <Button size="action" variant="secondary" onClick={() => setStage('edit')}>
          返回本棟工作
        </Button>
      </SummaryCard>
    );

  if (stage === 'pushPending' || (pushPending && stage !== 'confirm'))
    return (
      <SummaryCard
        title="公告已發布，推播待完成"
        items={[
          { label: '公告', value: sent.title || title },
          { label: '棟別', value: sent.building || building },
          { label: '發布狀態', value: '已發布' },
          { label: '推播狀態', value: '尚有待傳送項目', tone: 'warning' },
        ]}
      >
        <Button size="action" variant="primary" disabled={busy} onClick={() => void send()}>
          繼續傳送待處理的推播
        </Button>
      </SummaryCard>
    );

  if (stage === 'confirm')
    return (
      <SummaryCard
        title="核對本棟公告"
        items={[
          { label: '公告棟別', value: building },
          { label: '公告標題', value: title },
          { label: '公告內容', value: body },
          { label: '通知對象', value: AUDIENCE },
        ]}
      >
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          我已核對內容
        </label>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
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
            確認發布本棟公告
          </Button>
        </div>
      </SummaryCard>
    );

  const failed = stage === 'failed';
  return (
    <SummaryCard title={failed ? '發布本棟公告未完成' : '發布本棟公告'}>
      {failed ? (
        <p role="alert" style={{ margin: 0, color: 'var(--danger)' }}>
          這次變更未完成，請核對內容與目前狀態。
        </p>
      ) : null}
      <Input
        label="公告棟別"
        inputSize="xl"
        value={building}
        maxLength={2000}
        error={errorField === 'building' ? (error ?? undefined) : undefined}
        onChange={(event) => props.onChange('announceBuilding', event.target.value)}
      />
      <Input
        label="公告標題"
        inputSize="xl"
        value={title}
        maxLength={2000}
        error={errorField === 'title' ? (error ?? undefined) : undefined}
        onChange={(event) => props.onChange('announceTitle', event.target.value)}
      />
      <Textarea
        label="公告內容"
        value={body}
        maxLength={50000}
        error={errorField === 'body' ? (error ?? undefined) : undefined}
        onChange={(event) => props.onChange('announceBody', event.target.value)}
      />
      {failed ? (
        <dl style={{ margin: 0 }}>
          <dt>處理狀態</dt>
          <dd style={{ margin: 0 }}>資料未確認儲存，已保留本次填寫內容。</dd>
        </dl>
      ) : null}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {failed ? (
          <Button size="action" variant="default" disabled={busy} onClick={props.onRefresh}>
            查詢目前狀態
          </Button>
        ) : null}
        {failed ? (
          <Button size="action" variant="primary" disabled={busy} onClick={() => setStage('edit')}>
            返回修改
          </Button>
        ) : (
          <Button
            size="action"
            variant="primary"
            disabled={busy}
            onClick={() => {
              const next = dormAnnouncementDraftError(building, title, body);
              setError(next);
              if (!next) setStage('confirm');
            }}
          >
            確認內容
          </Button>
        )}
      </div>
    </SummaryCard>
  );
}
