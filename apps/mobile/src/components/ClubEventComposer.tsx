import React, { useState } from 'react';
import { Text, View } from 'react-native';
import {
  clubEventDraftErrors,
  clubEventTimeLabel,
  clubEventTimeRangeLabel,
  clubEventVisibilityLabel,
  emptyClubEventDraft,
  type ClubEventDraft,
  type ClubEventDraftKey,
} from '@campus/shared/src/clubEventDraft';
import {
  ActionButton,
  ButtonPair,
  FieldInput,
  SegmentedTabs,
  SummaryCard,
  SummaryRow,
  kitType,
} from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { ReviewCheck } from './ReviewCheck';

export type ClubEventOutcome = 'done' | 'failed' | 'stale';
type Stage = 'edit' | 'confirm' | 'done' | 'failed';

const TIME_HINT = '格式：年-月-日 時:分，臺灣時間';
const FIELDS: ReadonlyArray<[ClubEventDraftKey, string, boolean]> = [
  ['title', '活動名稱', false],
  ['location', '地點', false],
  ['startsAt', '開始時間', true],
  ['endsAt', '結束時間', true],
  ['capacity', '名額', false],
  ['registrationDeadline', '報名截止', true],
  ['cancellationDeadline', '取消截止', true],
];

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

/** R555–R559: 建立社團活動 → 核對 → 已建立 / 未完成; field errors stay on the field. */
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
  useThemeVersion();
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
        rows={[...summaryRows(sent, clubName), { label: '處理狀態', value: '社團活動已建立' }]}
      >
        <ActionButton label="建立另一個活動" variant="secondary" onPress={() => setStage('edit')} />
      </SummaryCard>
    );

  if (stage === 'confirm')
    return (
      <SummaryCard title="確認建立社團活動" rows={summaryRows(draft, clubName)}>
        <ReviewCheck checked={checked} onChange={setChecked} disabled={busy} />
        <ButtonPair>
          <ActionButton label="返回修改" variant="ghost" disabled={busy} onPress={() => setStage('edit')} />
          <ActionButton
            label="建立活動"
            disabled={busy || !checked}
            loading={busy}
            accessibilityHint="此活動只建立於社團空間，校園活動需另行發布"
            onPress={() => void send()}
          />
        </ButtonPair>
      </SummaryCard>
    );

  const failed = stage === 'failed';
  return (
    <SummaryCard title={failed ? '建立社團活動未完成' : '新增活動'}>
      {failed ? (
        <Text accessibilityRole="alert" style={{ ...kitType.small, color: theme.colors.danger }}>
          這次變更未完成，請核對內容與目前狀態。
        </Text>
      ) : null}
      {FIELDS.map(([key, label, time]) => (
        <FieldInput
          key={key}
          label={label}
          value={draft[key]}
          error={errors[key]}
          keyboardType={key === 'capacity' ? 'number-pad' : 'default'}
          accessibilityHint={time ? TIME_HINT : undefined}
          placeholder={time ? 'YYYY-MM-DD HH:mm' : undefined}
          onChangeText={(value) => setDraft((old) => ({ ...old, [key]: value }))}
        />
      ))}
      <SegmentedTabs
        accessibilityLabel="活動對象"
        tabs={[
          { id: 'members', label: '只限社員' },
          { id: 'public', label: '公開給本校學生' },
        ]}
        selected={draft.visibility}
        onSelect={(visibility) => setDraft((old) => ({ ...old, visibility }))}
      />
      {failed ? <SummaryRow label="處理狀態" value="資料未確認儲存，已保留本次填寫內容。" /> : null}
      <View style={{ gap: 12 }}>
        {failed ? (
          <ActionButton label="查詢目前狀態" variant="ghost" disabled={busy} onPress={onRefresh} />
        ) : null}
        <ActionButton
          label="確認內容"
          disabled={busy}
          onPress={() => {
            const next = clubEventDraftErrors(draft);
            setErrors(next);
            if (Object.keys(next).length === 0) setStage('confirm');
          }}
        />
      </View>
    </SummaryCard>
  );
}
