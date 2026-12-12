'use client';

/**
 * 本棟住宿名冊（Figma R507D–R516D）。匯入與移出都先核對、再送出；
 * 只有伺服器回傳成功才顯示已完成，失敗時保留內容並可查詢目前狀態。
 */
import { useState } from 'react';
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
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import { SectionHeading } from '@/components/ui/Headings';
import { SummaryCard } from '@/components/ui/Summary';
import { FlowStatePanel } from '@/components/flow/FlowStatePanel';
import flow from '@/components/flow/FlowStatePanel.module.css';

type Phase =
  | { kind: 'list' }
  | { kind: 'import-edit'; error?: string }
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
  const scopeItems = building ? [{ label: '管理棟別', value: building }] : [];
  const place = (r: { building: string; room: string; bed: string }) =>
    `${r.building} · ${r.room} · ${r.bed} 床`;
  const residentItems = (r: DormResident) => [
    ...scopeItems,
    { label: '住宿生', value: `${r.name} · ${r.studentId}` },
    { label: '住宿位置', value: place(r) },
  ];
  const importItems = (rows: DormResidentImportRow[]) => [
    ...scopeItems,
    { label: '住宿生', value: `${rows.length} 位` },
    { label: '格式', value: FORMAT },
  ];

  async function sendImport(rows: DormResidentImportRow[]) {
    setPhase({ kind: 'import-saving', rows });
    try {
      await call({ action: 'importResidents', rows });
      setPhase({ kind: 'import-done', rows });
      setCsv('');
      void refresh().catch(() => undefined);
    } catch (error) {
      setPhase({ kind: 'import-failed', rows, message: errorMessage(error) });
    }
  }

  async function sendRemove(resident: DormResident) {
    setPhase({ kind: 'remove-saving', resident });
    try {
      await call({ action: 'deactivateResident', studentId: resident.id });
      setPhase({ kind: 'remove-done', resident });
      void refresh().catch(() => undefined);
    } catch (error) {
      setPhase({ kind: 'remove-failed', resident, message: errorMessage(error) });
    }
  }

  async function checkImport(rows: DormResidentImportRow[]) {
    setPhase({ kind: 'import-failed', rows, message: '', checking: true });
    try {
      await refresh();
      setPhase({ kind: 'import-failed', rows, message: '', checking: false });
    } catch {
      setPhase({ kind: 'import-failed', rows, message: '目前無法讀取住宿名冊' });
    }
  }

  async function checkRemove(resident: DormResident) {
    setPhase({ kind: 'remove-failed', resident, message: '', checking: true });
    try {
      await refresh();
      setPhase({ kind: 'remove-failed', resident, message: '', checking: false });
    } catch {
      setPhase({ kind: 'remove-failed', resident, message: '目前無法讀取住宿名冊' });
    }
  }

  const back = () => setPhase({ kind: 'list' });

  switch (phase.kind) {
    case 'import-edit':
      return (
        <form
          style={{ display: 'grid', gap: 16, maxWidth: 720 }}
          aria-labelledby="dorm-import-title"
          onSubmit={(event) => {
            event.preventDefault();
            const result = checkDormResidentsCsv(csv, building);
            if (result.problems.length) {
              setPhase({ kind: 'import-invalid', problems: result.problems });
              return;
            }
            setPhase({ kind: 'import-confirm', rows: result.rows, checked: false });
          }}
        >
          <SectionHeading id="dorm-import-title" title="匯入住宿名冊" />
          <SummaryCard as="div" items={[...scopeItems, { label: '格式', value: FORMAT }]} />
          <Textarea
            label="住宿生 CSV"
            required
            rows={6}
            value={csv}
            aria-describedby="dorm-import-rule"
            onChange={(event) => setCsv(event.target.value)}
          />
          <span id="dorm-import-rule" hidden>
            {ACCOUNT_RULE}
          </span>
          <div className={flow.actions}>
            <Button type="button" size="action" onClick={back}>
              取消
            </Button>
            <Button type="submit" variant="primary" size="action" disabled={!csv.trim()}>
              確認內容
            </Button>
          </div>
        </form>
      );
    case 'import-invalid':
      return (
        <FlowStatePanel
          title="住宿名冊需要修正"
          status={{ status: 'error', label: `${phase.problems.length} 列需修正` }}
          items={scopeItems}
          primary={{ label: '返回修正 CSV', onClick: () => setPhase({ kind: 'import-edit' }) }}
        >
          <ul aria-label="需要修正的列" style={{ display: 'grid', gap: 8, margin: 0, padding: 0, listStyle: 'none' }}>
            {phase.problems.map((p) => (
              <li key={`${p.line}:${p.field}:${p.studentId}`}>
                <SummaryCard
                  as="div"
                  items={[
                    ...(p.line ? [{ label: '列', value: String(p.line) }] : []),
                    ...(p.studentId ? [{ label: '學號', value: p.studentId }] : []),
                    { label: '欄位', value: p.field },
                    { label: '問題', value: p.problem, tone: 'danger' as const },
                  ]}
                />
              </li>
            ))}
          </ul>
        </FlowStatePanel>
      );
    case 'import-confirm':
      return (
        <FlowStatePanel
          title="確認匯入住宿名冊"
          srHint={ACCOUNT_RULE}
          items={importItems(phase.rows)}
          secondary={{ label: '返回修改', onClick: () => setPhase({ kind: 'import-edit' }) }}
          primary={{
            label: '驗證並匯入',
            disabled: !phase.checked || disabled,
            onClick: () => void sendImport(phase.rows),
          }}
        >
          <label>
            <input
              type="checkbox"
              checked={phase.checked}
              onChange={(event) => setPhase({ ...phase, checked: event.target.checked })}
            />{' '}
            我已核對內容
          </label>
        </FlowStatePanel>
      );
    case 'import-saving':
      return (
        <FlowStatePanel
          role="status"
          title="正在匯入住宿名冊"
          status={{ status: 'processing' }}
          items={importItems(phase.rows)}
          primary={{ label: '驗證並匯入', onClick: () => undefined, loading: true }}
        />
      );
    case 'import-done':
      return (
        <FlowStatePanel
          role="status"
          title="住宿名冊已匯入"
          status={{ status: 'done' }}
          items={[...importItems(phase.rows), { label: '處理狀態', value: '已匯入' }]}
          primary={{ label: '返回工作台', onClick: back }}
        />
      );
    case 'import-failed': {
      const visible = !phase.checking && !phase.message && dormImportVisible(phase.rows, residents);
      if (visible) {
        return (
          <FlowStatePanel
            role="status"
            title="住宿名冊已匯入"
            status={{ status: 'done' }}
            items={[...importItems(phase.rows), { label: '處理狀態', value: '名冊中已看到全部住宿生' }]}
            primary={{ label: '返回工作台', onClick: back }}
          />
        );
      }
      return (
        <FlowStatePanel
          title="匯入住宿名冊未完成"
          srHint="這次變更未完成，請核對內容與目前狀態。已保留本次填寫內容。"
          status={{ status: 'unknown', label: '未確認儲存' }}
          items={importItems(phase.rows)}
          message={
            phase.checking
              ? undefined
              : phase.message || '名冊中尚未看到全部住宿生'
          }
          messageTone="error"
          secondary={{
            label: '查詢目前狀態',
            loading: phase.checking,
            onClick: () => void checkImport(phase.rows),
          }}
          primary={{ label: '返回修改', onClick: () => setPhase({ kind: 'import-edit' }) }}
        />
      );
    }
    case 'remove-edit':
      return (
        <FlowStatePanel
          title="移出住宿名冊"
          items={residentItems(phase.resident)}
          secondary={{ label: '取消', onClick: back }}
          primary={{
            label: '確認內容',
            onClick: () => setPhase({ kind: 'remove-confirm', resident: phase.resident, checked: false }),
          }}
        />
      );
    case 'remove-confirm':
      return (
        <FlowStatePanel
          title="確認移出住宿名冊"
          items={residentItems(phase.resident)}
          secondary={{ label: '返回修改', onClick: () => setPhase({ kind: 'remove-edit', resident: phase.resident }) }}
          primary={{
            label: '確認移出名冊',
            variant: 'danger',
            disabled: !phase.checked || disabled,
            onClick: () => void sendRemove(phase.resident),
          }}
        >
          <label>
            <input
              type="checkbox"
              checked={phase.checked}
              onChange={(event) => setPhase({ ...phase, checked: event.target.checked })}
            />{' '}
            我已核對內容
          </label>
        </FlowStatePanel>
      );
    case 'remove-saving':
      return (
        <FlowStatePanel
          role="status"
          title="正在移出住宿名冊"
          status={{ status: 'processing' }}
          items={residentItems(phase.resident)}
          primary={{ label: '確認移出名冊', onClick: () => undefined, loading: true }}
        />
      );
    case 'remove-done':
      return (
        <FlowStatePanel
          role="status"
          title="住宿生已移出名冊"
          status={{ status: 'done' }}
          items={[...residentItems(phase.resident), { label: '處理狀態', value: '已移出' }]}
          primary={{ label: '返回工作台', onClick: back }}
        />
      );
    case 'remove-failed': {
      const visible =
        !phase.checking &&
        !phase.message &&
        dormRemovalVisible(phase.resident.id, residents, rosterComplete);
      const stillListed = residents.some((r) => r.id === phase.resident.id);
      if (visible) {
        return (
          <FlowStatePanel
            role="status"
            title="住宿生已移出名冊"
            status={{ status: 'done' }}
            items={[...residentItems(phase.resident), { label: '處理狀態', value: '名冊中已沒有這位住宿生' }]}
            primary={{ label: '返回工作台', onClick: back }}
          />
        );
      }
      return (
        <FlowStatePanel
          title="移出住宿名冊未完成"
          srHint="資料未確認儲存，已保留本次內容。"
          status={{ status: 'unknown', label: '未確認儲存' }}
          items={residentItems(phase.resident)}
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
            onClick: () => void checkRemove(phase.resident),
          }}
          primary={{
            label: '返回修改',
            onClick: () => setPhase({ kind: 'remove-edit', resident: phase.resident }),
          }}
        />
      );
    }
    default:
      return (
        <section aria-labelledby="dorm-residents-title" style={{ display: 'grid', gap: 12 }}>
          <SectionHeading
            id="dorm-residents-title"
            title="本棟住宿名冊"
            action={{ label: '匯入住宿名冊', onClick: () => setPhase({ kind: 'import-edit' }) }}
          />
          {residents.length > 0 ? (
            <Input
              label="搜尋姓名或學號"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
          {residents.length === 0 ? (
            <SummaryCard as="div" title="名冊中目前沒有住宿生" headingLevel={3} />
          ) : shown.length === 0 ? (
            <SummaryCard as="div" title="沒有符合的住宿生" headingLevel={3} />
          ) : (
            <ul aria-label="住宿生" style={{ display: 'grid', gap: 8, margin: 0, padding: 0, listStyle: 'none' }}>
              {shown.map((r) => (
                <li key={r.id}>
                  <SummaryCard
                    as="div"
                    items={[
                      { label: '學號', value: r.studentId },
                      { label: '姓名', value: r.name },
                      { label: '住宿位置', value: place(r) },
                    ]}
                  >
                    <div className={flow.actions}>
                      <Button
                        type="button"
                        size="action"
                        variant="danger"
                        disabled={disabled}
                        aria-label={`移出住宿生：${r.name}`}
                        onClick={() => setPhase({ kind: 'remove-edit', resident: r })}
                      >
                        移出住宿生
                      </Button>
                    </div>
                  </SummaryCard>
                </li>
              ))}
            </ul>
          )}
        </section>
      );
  }
}
