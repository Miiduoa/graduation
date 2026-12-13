/**
 * 本棟住宿名冊（Figma R507–R516）。匯入與移出都先核對、再送出；
 * 只有伺服器回傳成功才顯示已完成，失敗時保留內容並可查詢目前狀態。
 */
import React, { useState } from 'react';
import { View } from 'react-native';
import {
  DORM_RESIDENT_BATCH_LIMIT,
  checkDormResidentsCsv,
  dormImportVisible,
  dormRemovalVisible,
  filterDormResidents,
  type DormResidentCsvProblem,
  type DormResidentImportRow,
} from '@campus/shared/src/dormResidentsFlow';
import type { DormResident, DormWorkflowCall } from '@campus/shared/src/dormWorkflow';
import { ActionButton, FieldInput, FieldTextarea, SectionHeading, SummaryCard, type SummaryRowProps } from '../../ui/kit';
import { FlowStatePage } from '../flow/FlowStatePage';
import { FlowCheck } from '../flow/FlowCheck';

type Phase =
  | { kind: 'list' }
  | { kind: 'import-edit' }
  | { kind: 'import-confirm'; rows: DormResidentImportRow[]; checked: boolean }
  | { kind: 'import-invalid'; problems: DormResidentCsvProblem[] }
  | { kind: 'import-saving'; rows: DormResidentImportRow[] }
  | { kind: 'import-done'; rows: DormResidentImportRow[] }
  | { kind: 'import-failed'; rows: DormResidentImportRow[]; message: string; checking?: boolean }
  | { kind: 'remove-edit'; resident: DormResident }
  | { kind: 'remove-confirm'; resident: DormResident; checked: boolean }
  | { kind: 'remove-saving'; resident: DormResident }
  | { kind: 'remove-done'; resident: DormResident }
  | { kind: 'remove-failed'; resident: DormResident; message: string; checking?: boolean };

type Props = {
  residents: DormResident[];
  building?: string;
  call: DormWorkflowCall;
  refresh: () => Promise<void>;
  /** Every roster page is loaded; a removal is only confirmed against a complete roster. */
  rosterComplete?: boolean;
  disabled?: boolean;
};

const FORMAT = `學號、棟、房、床；每批最多 ${DORM_RESIDENT_BATCH_LIMIT} 位`;
const ACCOUNT_RULE = '學號對應本校已啟用且完成校方身分同步的帳號';
const errorMessage = (error: unknown) =>
  error instanceof Error && error.message ? error.message : '這次變更未完成';

export function DormResidentsPanel({
  residents,
  building,
  call,
  refresh,
  rosterComplete = false,
  disabled,
}: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: 'list' });
  const [csv, setCsv] = useState('');
  const [query, setQuery] = useState('');
  const shown = filterDormResidents(residents, query);
  const scope: SummaryRowProps[] = building ? [{ label: '管理棟別', value: building }] : [];
  const place = (r: { building: string; room: string; bed: string }) =>
    `${r.building} · ${r.room} · ${r.bed} 床`;
  const residentRows = (r: DormResident): SummaryRowProps[] => [
    ...scope,
    { label: '住宿生', value: `${r.name} · ${r.studentId}` },
    { label: '住宿位置', value: place(r) },
  ];
  const importRows = (rows: DormResidentImportRow[]): SummaryRowProps[] => [
    ...scope,
    { label: '住宿生', value: `${rows.length} 位` },
    { label: '格式', value: FORMAT },
  ];
  const back = () => setPhase({ kind: 'list' });

  const sendImport = async (rows: DormResidentImportRow[]) => {
    setPhase({ kind: 'import-saving', rows });
    try {
      await call({ action: 'importResidents', rows });
      setPhase({ kind: 'import-done', rows });
      setCsv('');
      void refresh().catch(() => undefined);
    } catch (error) {
      setPhase({ kind: 'import-failed', rows, message: errorMessage(error) });
    }
  };
  const sendRemove = async (resident: DormResident) => {
    setPhase({ kind: 'remove-saving', resident });
    try {
      await call({ action: 'deactivateResident', studentId: resident.id });
      setPhase({ kind: 'remove-done', resident });
      void refresh().catch(() => undefined);
    } catch (error) {
      setPhase({ kind: 'remove-failed', resident, message: errorMessage(error) });
    }
  };
  const recheck = async (next: (message: string, checking: boolean) => Phase) => {
    setPhase(next('', true));
    try {
      await refresh();
      setPhase(next('', false));
    } catch {
      setPhase(next('目前無法讀取住宿名冊', false));
    }
  };

  switch (phase.kind) {
    case 'import-edit':
      return (
        <FlowStatePage
          inline
          title="匯入住宿名冊"
          rows={[...scope, { label: '格式', value: FORMAT }]}
          secondary={{ label: '取消', onPress: back }}
          primary={{
            label: '確認內容',
            disabled: !csv.trim(),
            onPress: () => {
              const result = checkDormResidentsCsv(csv, building);
              if (result.problems.length) setPhase({ kind: 'import-invalid', problems: result.problems });
              else setPhase({ kind: 'import-confirm', rows: result.rows, checked: false });
            },
          }}
        >
          <FieldTextarea
            label="住宿生 CSV"
            value={csv}
            onChangeText={setCsv}
            accessibilityHint={ACCOUNT_RULE}
            autoCapitalize="none"
          />
        </FlowStatePage>
      );
    case 'import-invalid':
      return (
        <FlowStatePage
          inline
          title="住宿名冊需要修正"
          status={{ status: 'error', label: `${phase.problems.length} 列需修正` }}
          rows={scope}
          primary={{ label: '返回修正 CSV', onPress: () => setPhase({ kind: 'import-edit' }) }}
        >
          {phase.problems.map((p) => (
            <SummaryCard
              key={`${p.line}:${p.field}:${p.studentId}`}
              rows={[
                ...(p.line ? [{ label: '列', value: String(p.line) }] : []),
                ...(p.studentId ? [{ label: '學號', value: p.studentId }] : []),
                { label: '欄位', value: p.field },
                { label: '問題', value: p.problem, tone: 'danger' as const },
              ]}
            />
          ))}
        </FlowStatePage>
      );
    case 'import-confirm':
      return (
        <FlowStatePage
          inline
          title="確認匯入住宿名冊"
          accessibilityHint={ACCOUNT_RULE}
          rows={importRows(phase.rows)}
          secondary={{ label: '返回修改', onPress: () => setPhase({ kind: 'import-edit' }) }}
          primary={{
            label: '驗證並匯入',
            disabled: !phase.checked || disabled,
            onPress: () => void sendImport(phase.rows),
          }}
        >
          <FlowCheck
            label="我已核對內容"
            checked={phase.checked}
            onChange={(checked) => setPhase({ ...phase, checked })}
          />
        </FlowStatePage>
      );
    case 'import-saving':
      return (
        <FlowStatePage
          inline
          title="正在匯入住宿名冊"
          status={{ status: 'processing' }}
          rows={importRows(phase.rows)}
          primary={{ label: '驗證並匯入', onPress: () => undefined, loading: true, disabled: true }}
        />
      );
    case 'import-done':
      return (
        <FlowStatePage
          inline
          title="住宿名冊已匯入"
          status={{ status: 'done' }}
          rows={[...importRows(phase.rows), { label: '處理狀態', value: '已匯入' }]}
          primary={{ label: '返回工作台', onPress: back }}
        />
      );
    case 'import-failed': {
      const rows = phase.rows;
      if (!phase.checking && !phase.message && dormImportVisible(rows, residents)) {
        return (
          <FlowStatePage
            inline
            title="住宿名冊已匯入"
            status={{ status: 'done' }}
            rows={[...importRows(rows), { label: '處理狀態', value: '名冊中已看到全部住宿生' }]}
            primary={{ label: '返回工作台', onPress: back }}
          />
        );
      }
      return (
        <FlowStatePage
          inline
          title="匯入住宿名冊未完成"
          accessibilityHint="這次變更未完成，請核對內容與目前狀態。已保留本次填寫內容。"
          status={{ status: 'unknown', label: '未確認儲存' }}
          rows={importRows(rows)}
          message={phase.checking ? undefined : phase.message || '名冊中尚未看到全部住宿生'}
          messageTone="error"
          secondary={{
            label: '查詢目前狀態',
            loading: phase.checking,
            disabled: phase.checking,
            onPress: () =>
              void recheck((message, checking) => ({ kind: 'import-failed', rows, message, checking })),
          }}
          primary={{ label: '返回修改', onPress: () => setPhase({ kind: 'import-edit' }) }}
        />
      );
    }
    case 'remove-edit':
      return (
        <FlowStatePage
          inline
          title="移出住宿名冊"
          rows={residentRows(phase.resident)}
          secondary={{ label: '取消', onPress: back }}
          primary={{
            label: '確認內容',
            onPress: () => setPhase({ kind: 'remove-confirm', resident: phase.resident, checked: false }),
          }}
        />
      );
    case 'remove-confirm':
      return (
        <FlowStatePage
          inline
          title="確認移出住宿名冊"
          rows={residentRows(phase.resident)}
          secondary={{
            label: '返回修改',
            onPress: () => setPhase({ kind: 'remove-edit', resident: phase.resident }),
          }}
          primary={{
            label: '確認移出名冊',
            variant: 'danger',
            disabled: !phase.checked || disabled,
            onPress: () => void sendRemove(phase.resident),
          }}
        >
          <FlowCheck
            label="我已核對內容"
            checked={phase.checked}
            onChange={(checked) => setPhase({ ...phase, checked })}
          />
        </FlowStatePage>
      );
    case 'remove-saving':
      return (
        <FlowStatePage
          inline
          title="正在移出住宿名冊"
          status={{ status: 'processing' }}
          rows={residentRows(phase.resident)}
          primary={{ label: '確認移出名冊', onPress: () => undefined, loading: true, disabled: true }}
        />
      );
    case 'remove-done':
      return (
        <FlowStatePage
          inline
          title="住宿生已移出名冊"
          status={{ status: 'done' }}
          rows={[...residentRows(phase.resident), { label: '處理狀態', value: '已移出' }]}
          primary={{ label: '返回工作台', onPress: back }}
        />
      );
    case 'remove-failed': {
      const resident = phase.resident;
      const stillListed = residents.some((r) => r.id === resident.id);
      if (
        !phase.checking &&
        !phase.message &&
        dormRemovalVisible(resident.id, residents, rosterComplete)
      ) {
        return (
          <FlowStatePage
            inline
            title="住宿生已移出名冊"
            status={{ status: 'done' }}
            rows={[...residentRows(resident), { label: '處理狀態', value: '名冊中已沒有這位住宿生' }]}
            primary={{ label: '返回工作台', onPress: back }}
          />
        );
      }
      return (
        <FlowStatePage
          inline
          title="移出住宿名冊未完成"
          accessibilityHint="資料未確認儲存，已保留本次內容。"
          status={{ status: 'unknown', label: '未確認儲存' }}
          rows={residentRows(resident)}
          message={
            phase.checking
              ? undefined
              : phase.message ||
                (stillListed || rosterComplete ? '名冊中仍有這位住宿生' : '名冊尚未全部載入，無法確認')
          }
          messageTone="error"
          secondary={{
            label: '查詢目前狀態',
            loading: phase.checking,
            disabled: phase.checking,
            onPress: () =>
              void recheck((message, checking) => ({ kind: 'remove-failed', resident, message, checking })),
          }}
          primary={{
            label: '返回修改',
            onPress: () => setPhase({ kind: 'remove-edit', resident }),
          }}
        />
      );
    }
    default:
      return (
        <View style={{ gap: 12 }}>
          <SectionHeading
            title="本棟住宿名冊"
            actionLabel="匯入"
            actionAccessibilityLabel="匯入住宿名冊"
            onAction={() => setPhase({ kind: 'import-edit' })}
          />
          {residents.length > 0 ? (
            <FieldInput
              label="搜尋姓名或學號"
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              autoCorrect={false}
            />
          ) : null}
          {residents.length === 0 ? (
            <SummaryCard title="名冊中目前沒有住宿生" />
          ) : shown.length === 0 ? (
            <SummaryCard title="沒有符合的住宿生" />
          ) : (
            shown.map((r) => (
              <SummaryCard
                key={r.id}
                rows={[
                  { label: '學號', value: r.studentId },
                  { label: '姓名', value: r.name },
                  { label: '住宿位置', value: place(r) },
                ]}
              >
                <ActionButton
                  label="移出住宿生"
                  variant="danger"
                  disabled={disabled}
                  accessibilityLabel={`移出住宿生：${r.name}`}
                  onPress={() => setPhase({ kind: 'remove-edit', resident: r })}
                />
              </SummaryCard>
            ))
          )}
        </View>
      );
  }
}
