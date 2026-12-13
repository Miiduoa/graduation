import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { dormAnnouncementDraftError } from '@campus/shared/src/dormWorkflow';
import { ActionButton, ButtonPair, FieldInput, FieldTextarea, SummaryCard, SummaryRow, kitType } from '../../ui/kit';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { ReviewCheck } from '../ReviewCheck';

/** What the server confirmed for one publish attempt. `stale` = account or scope changed. */
export type DormAnnounceOutcome = 'done' | 'pushPending' | 'failed' | 'stale';
type Stage = 'edit' | 'confirm' | 'done' | 'failed' | 'pushPending';

type Props = {
  building: string;
  title: string;
  body: string;
  onChange(key: 'announceBuilding' | 'announceTitle' | 'announceBody', value: string): void;
  busy: boolean;
  pushPending: boolean;
  publish(): Promise<DormAnnounceOutcome>;
  onRefresh(): void;
  onFinished(): void;
};

const AUDIENCE = '僅本棟住宿名冊內的人';

function fieldFor(error: string | null): 'building' | 'title' | 'body' | null {
  if (!error) return null;
  if (error.includes('棟別')) return 'building';
  if (error.includes('標題')) return 'title';
  return 'body';
}

/** R517–R521: edit → 核對 → 已發布 / 未完成 / 推播待完成. */
export function DormAnnouncementComposer(props: Props) {
  useThemeVersion();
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
        rows={[
          { label: '公告棟別', value: sent.building },
          { label: '公告標題', value: sent.title },
          { label: '通知對象', value: AUDIENCE },
          { label: '處理狀態', value: '本棟公告已發布' },
        ]}
      >
        <ActionButton label="返回本棟工作" variant="secondary" onPress={() => setStage('edit')} />
      </SummaryCard>
    );

  if (stage === 'pushPending' || (pushPending && stage !== 'confirm'))
    return (
      <SummaryCard
        title="公告已發布，推播待完成"
        rows={[
          { label: '公告', value: sent.title || title },
          { label: '棟別', value: sent.building || building },
          { label: '發布狀態', value: '已發布' },
          { label: '推播狀態', value: '尚有待傳送項目', tone: 'warning' },
        ]}
      >
        <ActionButton label="繼續傳送待處理的推播" disabled={busy} onPress={() => void send()} />
      </SummaryCard>
    );

  if (stage === 'confirm')
    return (
      <SummaryCard
        title="核對本棟公告"
        rows={[
          { label: '公告棟別', value: building },
          { label: '公告標題', value: title },
          { label: '通知對象', value: AUDIENCE },
        ]}
      >
        <ReviewCheck checked={checked} onChange={setChecked} disabled={busy} />
        <ButtonPair>
          <ActionButton label="返回修改" variant="ghost" disabled={busy} onPress={() => setStage('edit')} />
          <ActionButton
            label="確認發布本棟公告"
            disabled={busy || !checked}
            loading={busy}
            onPress={() => void send()}
          />
        </ButtonPair>
      </SummaryCard>
    );

  const failed = stage === 'failed';
  return (
    <SummaryCard title={failed ? '發布本棟公告未完成' : '發布本棟公告'}>
      {failed ? (
        <Text accessibilityRole="alert" style={{ ...kitType.small, color: theme.colors.danger }}>
          這次變更未完成，請核對內容與目前狀態。
        </Text>
      ) : null}
      <FieldInput
        label="公告棟別"
        value={building}
        maxLength={2000}
        error={errorField === 'building' ? (error ?? undefined) : undefined}
        onChangeText={(value) => props.onChange('announceBuilding', value)}
      />
      <FieldInput
        label="公告標題"
        value={title}
        maxLength={2000}
        error={errorField === 'title' ? (error ?? undefined) : undefined}
        onChangeText={(value) => props.onChange('announceTitle', value)}
      />
      <FieldTextarea
        label="公告內容"
        value={body}
        maxLength={50000}
        error={errorField === 'body' ? (error ?? undefined) : undefined}
        onChangeText={(value) => props.onChange('announceBody', value)}
      />
      {failed ? <SummaryRow label="處理狀態" value="資料未確認儲存，已保留本次填寫內容。" /> : null}
      <View style={{ gap: 12 }}>
        {failed ? (
          <ButtonPair>
            <ActionButton label="查詢目前狀態" variant="ghost" disabled={busy} onPress={props.onRefresh} />
            <ActionButton label="返回修改" disabled={busy} onPress={() => setStage('edit')} />
          </ButtonPair>
        ) : (
          <ActionButton
            label="確認內容"
            disabled={busy}
            onPress={() => {
              const next = dormAnnouncementDraftError(building, title, body);
              setError(next);
              if (!next) setStage('confirm');
            }}
          />
        )}
      </View>
    </SummaryCard>
  );
}
