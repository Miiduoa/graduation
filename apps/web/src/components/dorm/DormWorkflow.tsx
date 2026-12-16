'use client';
import { isDormPostalParcel, projectDormRepair, type DormCloudRepair } from '@campus/shared/src/dormitoryCloud';
import { ConfirmModal } from '@/components/ui/Modal';
import { taipeiDayKey } from '@campus/shared/src/taipeiTime';
import { prepareDormWrite, validateDormWrite } from './dormWrites';
import { dormReview, dormSuccess, type DormReview } from './dormReview';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import styles from './DormWorkflow.module.css';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import {
  DORM_ACCESS_DENIED_COPY,
  DORM_TICKET_LABELS,
  DORM_LEAVE_LABELS,
  dormTicketOverdue,
  formatDormWorkflowTime,
  deliverDormAnnouncementBatches,
  dormAnnouncementPublishedTime,
  dormAnnouncementReceipt,
  parseDormResidentsCsv,
  dormWorkflowSummary,
  type DormWorkflowConfig,
  type DormWorkflowRows,
  type DormTicket,
  type DormLeave,
  type DormTicketStatus,
} from '@campus/shared/src/dormWorkflow';
import { DORM_REPAIR_RESIDENT_COPY, dormRepairResidentState } from '@campus/shared/src/dormRepairSteps';
import { getAuth } from '@/lib/firebase';
import { DormWorkflowRequestError, invokeDormWorkflow } from '@/lib/dormWorkflowClient';
import { ExternalMark } from '@/components/ExternalMark';
import { DormAnnouncementComposer, type DormAnnounceOutcome } from './DormAnnouncementComposer';
type FocusTarget = HTMLInputElement;
const READ_FAILED = '讀取失敗，請重試。';
/** 伺服器拒絕（403 permission-denied）是資格問題，不是服務中斷；重試不會改變結果。 */
function accessDenied(error: unknown): boolean {
  return error instanceof DormWorkflowRequestError && error.status === 403;
}
type DormRequest = <T>(data: Record<string, unknown>) => Promise<T>;
function Box({ children }: { children: React.ReactNode }) {
  return <section className={styles.card}>{children}</section>;
}
function Label({
  children,
  strong,
  accent,
  live,
}: {
  children: React.ReactNode;
  strong?: boolean;
  accent?: boolean;
  live?: boolean;
}) {
  return (
    <div
      role={live || (typeof children === 'string' && /失敗|已更新/.test(children)) ? 'status' : undefined}
      style={{
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        fontWeight: strong ? 700 : 400,
        color: accent ? 'var(--brand)' : undefined,
        fontSize: strong ? 17 : 16,
        lineHeight: '26px',
      }}
    >
      {children}
    </div>
  );
}
function Btn({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return <Button type="button" disabled={disabled} onClick={onPress}>{label}</Button>;
}
function Field({
  label,
  value,
  onChange,
  multiline,
  focusRef,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean;
  focusRef?: React.RefObject<FocusTarget | null>;
}) {
  return multiline
    ? <Textarea label={label} value={value} maxLength={50000} onChange={(event) => onChange(event.target.value)} />
    : <Input label={label} ref={focusRef} value={value} maxLength={2000} onChange={(event) => onChange(event.target.value)} />;
}
function Photo({ url, label }: { url: string; label: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer">
      <img
        src={url}
        alt={label}
        style={{ width: '100%', maxWidth: 280, maxHeight: 200, objectFit: 'contain' }}
      /><ExternalMark glyph={false} />
    </a>
  );
}
function TicketPhoto({ call, id, index }: { call: DormRequest; id: string; index: number }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const open = async () => {
    setUrl('');
    setError('');
    try {
      setUrl((await call<{ url: string }>({ action: 'repairPhoto', id, index })).url);
    } catch {
      setError('無法讀取照片，請重新整理確認權限');
    }
  };
  return (
    <div>
      <button type="button" onClick={() => void open()}>
        查看報修照片 {index + 1}
      </button>
      {error && <span>{error}</span>}
      {url && <Photo url={url} label={'報修照片 ' + (index + 1)} />}
    </div>
  );
}
async function exportSummary(text: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = '宿舍統計.csv';
  a.hidden = true;
  try {
    document.body.append(a);
    a.click();
  } finally {
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
async function pickPhotos(remaining: number, call: DormRequest): Promise<string[]> {
  const files = await new Promise<File[]>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = () => resolve(Array.from(input.files || []));
    input.oncancel = () => resolve([]);
    input.click();
  });
  if (
    files.length > remaining ||
    files.some((f) => !f.type.startsWith('image/') || f.size > 6 * 1024 * 1024)
  )
    throw new Error('照片最多三張，每張 6MB');
  return Promise.all(
    files.map(async (file) => {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('無法讀取照片'));
        reader.readAsDataURL(file);
      });
      return (
        await call<{ path: string }>({
          action: 'uploadPhoto',
          base64,
          contentType: file.type,
        })
      ).path;
    }),
  );
}
export function DormWorkflow({
  schoolId,
  uid,
  building = '',
  room = '',
  draft,
  submitOnly = false,
  initialStaff = false,
  residentHref,
  onTonightLeaveChange,
  onOwnRepairsChange,
}: {
  /** Resident service page, offered only when this account is not a counselor here. */
  residentHref?: string;
  schoolId: string;
  uid?: string | null;
  submitOnly?: boolean;
  initialStaff?: boolean;
  onOwnRepairsChange?: (repairs: DormCloudRepair[]) => void;
  onTonightLeaveChange?: (approved: boolean) => void;
  building?: string;
  room?: string;
  draft?: { title: string; description: string; category: string; location: string };
}) {
  const capabilityKey = JSON.stringify([uid, schoolId]);
  const sessionMatches = Boolean(uid && getAuth()?.currentUser?.uid === uid);
  const [capability, setCapability] = useState<{ key: string; config: DormWorkflowConfig } | null>(
    null,
  );
  const scopeReady = sessionMatches && capability?.key === capabilityKey;
  // Only a successful capability response may open official submission forms.
  const config =
    capability?.key === capabilityKey
      ? capability.config
      : {
          enabled: false,
          repairs: false,
          packages: false,
          admin: false,
          role: 'student' as const,
        };
  const [rows, setRows] = useState<DormWorkflowRows>({
    repairs: [],
    leaves: [],
    packages: [],
    residents: [],
  });
  const [residentSearch, setResidentSearch] = useState<{
    query: string;
    residents: DormWorkflowRows['residents'];
  } | null>(null);
  const [configAttempt, setConfigAttempt] = useState(0);
  const [configError, setConfigError] = useState(false);
  const [configDenied, setConfigDenied] = useState(false);
  const [rowsError, setRowsError] = useState(false);
  const [readDenied, setReadDenied] = useState(false);
  const [rowsLoaded, setRowsLoaded] = useState(false);
  // Initial staff scope must be established before an independent full-ID lookup.
  // Unlike rowsLoaded, this stays true during a refresh so lookup denials still revoke access.
  const [staffRosterReady, setStaffRosterReady] = useState(false);
  const summaryReady = rowsLoaded && !Object.values(rows.nextCursors || {}).some(Boolean);
  const [ownLeaves, setOwnLeaves] = useState<DormLeave[]>([]);
  const [staffMode, setStaffMode] = useState(false);
  const [tab, setTab] = useState('repairs');
  const [values, setValues] = useState<Record<string, string>>({});
  const residentCandidates =
    residentSearch && residentSearch.query === values.search
      ? residentSearch.residents
      : rows.residents;
  const [review, setReview] = useState<{
    copy: DormReview;
    data: Record<string, unknown>;
    done?: () => void;
    rows: DormWorkflowRows;
  } | null>(null);
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [includeHistory, setIncludeHistory] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  const pendingWrites = useRef(new Map<string, string>());
  const [pendingAnnouncement, setPendingAnnouncement] = useState<string | null>(null);
  const [, setPreview] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const generation = useRef(0);
  const rowGeneration = useRef(0);
  const paginationStarted = useRef(false);
  const selectedStudentId = useRef('');
  const residentQuery = useRef(0);
  const denied = useRef(false);
  const revokeAccess = useCallback(() => {
    // Invalidate all sibling requests before React commits the permission screen.
    denied.current = true;
    generation.current++;
    rowGeneration.current++;
    residentQuery.current++;
    paginationStarted.current = false;
    selectedStudentId.current = '';
    pendingWrites.current.clear();
    setRows({ repairs: [], leaves: [], packages: [], residents: [] });
    setReadDenied(true);
    setRowsLoaded(false);
    setStaffRosterReady(false);
    setResidentSearch(null);
    setQuery('');
    setOwnLeaves([]);
    setValues({});
    setImages([]);
    setPendingAnnouncement(null);
    setPreview(false);
    setReview(null);
    setNotice('');
    setBusy(false);
  }, []);
  const inputRef = useRef<FocusTarget | null>(null);
  const set = (key: string, value: string) => {
    setValues((old) => ({ ...old, [key]: value }));
    setPreview(false);
  };
  const call = useCallback(
    <T,>(data: Record<string, unknown>) =>
      invokeDormWorkflow<T>({ ...data, schoolId: toPublicSchoolId(schoolId) ?? schoolId }, uid),
    [schoolId, uid],
  );
  const refresh = useCallback(
    async (staff = staffMode) => {
      if (denied.current) return;
      paginationStarted.current = false;
      setRowsLoaded(false);
      setRowsError(false);
      setNotice((old) => old === READ_FAILED ? '' : old);
      const token = generation.current;
      const rowToken = ++rowGeneration.current;
      try {
        const [result, mine] = await Promise.all([
          call<Partial<DormWorkflowRows>>({
            action: staff ? 'workspace' : 'mine',
            ...(staff && includeHistory ? { includeHistory: true } : {}),
          }),
          staff ? call<Partial<DormWorkflowRows>>({ action: 'mine' }) : Promise.resolve(null),
        ]);
        if (token === generation.current && rowToken === rowGeneration.current) {
          setRows({ repairs: [], leaves: [], packages: [], residents: [], ...result });
          if (staff) {
            // Invalidate an in-flight success as well as an already displayed lookup.
            // A current-scope denial still revokes access in the lookup catch handler.
            residentQuery.current++;
            setResidentSearch(null);
            setStaffRosterReady(true);
            if (selectedStudentId.current && !result.residents?.some((r) => r.id === selectedStudentId.current)) {
              selectedStudentId.current = '';
              setValues((old) => ({ ...old, studentId: '' }));
            }
          }
          setRowsLoaded(true);
          setRowsError(false);
          setOwnLeaves((mine ?? result).leaves ?? []);
        }
      } catch (error) {
        if (token !== generation.current || rowToken !== rowGeneration.current) return;
        setRowsError(true);
        if (accessDenied(error)) revokeAccess();
        throw error;
      }
    },
    [call, staffMode, includeHistory, revokeAccess],
  );
  const loadMore = async () => {
    if (denied.current) return;
    paginationStarted.current = true;
    rowGeneration.current++;
    const token = generation.current;
    const rowToken = rowGeneration.current;
    setBusy(true);
    try {
      const page = await call<DormWorkflowRows>({
        action: 'workspace',
        cursors: rows.nextCursors,
        includeHistory,
      });
      if (token !== generation.current || rowToken !== rowGeneration.current) return;
      setRows((old) => ({
        ...old,
        repairs: [...old.repairs, ...page.repairs],
        leaves: [...old.leaves, ...page.leaves],
        packages: [...old.packages, ...page.packages],
        residents: [...old.residents, ...page.residents],
        nextCursors: page.nextCursors,
      }));
    } catch (error) {
      if (token !== generation.current || rowToken !== rowGeneration.current) return;
      if (accessDenied(error)) return revokeAccess();
      setNotice(READ_FAILED);
    } finally {
      if (token === generation.current) setBusy(false);
    }
  };
  useEffect(() => {
    generation.current++;
    const token = generation.current;
    setReview(null);
    setQuery('');
    setIncludeHistory(false);
    setCapability(null);
    setConfigError(false);
    setConfigDenied(false);
    denied.current = false;
    residentQuery.current++;
    setReadDenied(false);
    setNotice('');
    setRowsError(false);
    setRowsLoaded(false);
    setStaffRosterReady(false);
    setOwnLeaves([]);
    selectedStudentId.current = '';
    setRows({ repairs: [], leaves: [], packages: [], residents: [] });
    setValues({});
    setResidentSearch(null);
    setImages([]);
    pendingWrites.current.clear();
    setPendingAnnouncement(null);
    setPreview(false);
    setBusy(false);
    setStaffMode(false);
    if (!sessionMatches) return;
    void call<DormWorkflowConfig>({ action: 'config' })
      .then((c) => {
        if (!c || typeof c.enabled !== 'boolean') throw new Error('宿舍設定無法讀取');
        if (token === generation.current) {
          setCapability({ key: capabilityKey, config: c });
          if (c.enabled && initialStaff && (c.repairs || c.packages)) {
            setStaffMode(true);
            setTab(c.admin ? 'summary' : c.repairs ? 'repairs' : 'packages');
          }
        }
      })
      .catch((error: unknown) => {
        if (token !== generation.current) return;
        setConfigError(true);
        setConfigDenied(accessDenied(error));
      });
    return () => {
      generation.current++;
    };
  }, [call, sessionMatches, initialStaff, capabilityKey, configAttempt]);
  useEffect(() => {
    if (!scopeReady || submitOnly || readDenied) return;
    let active = true;
    const load = () => {
      void refresh().catch(() => {
        if (active) setNotice(READ_FAILED);
      });
    };
    load();
    const timer = setInterval(() => {
      if (!paginationStarted.current) load();
    }, 60000);
    return () => {
      active = false;
      clearInterval(timer);
      rowGeneration.current++;
    };
  }, [scopeReady, refresh, submitOnly, readDenied]);
  useEffect(() => {
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    onTonightLeaveChange?.(
      scopeReady && ownLeaves.some((r) => r.date === today && r.status === 'approved'),
    );
  }, [scopeReady, ownLeaves, onTonightLeaveChange]);
  useEffect(() => {
    if (!staffMode || readDenied)
      onOwnRepairsChange?.(
        scopeReady && !readDenied
          ? rows.repairs.map((r) => projectDormRepair(r.id, { ...r, workflow: 'dorm_staff' }))
          : [],
      );
  }, [scopeReady, rows.repairs, staffMode, onOwnRepairsChange, readDenied]);
  function reviewOrAct(data: Record<string, unknown>, done?: () => void) {
    if (busy || denied.current) return;
    setNotice('');
    try {
      const copy = dormReview(data, rows);
      if (!copy) return void act(data, done);
      setReview({ data, copy, done, rows });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '請確認資料後再試。');
    }
  }
  async function act(data: Record<string, unknown>, done?: () => void): Promise<DormAnnounceOutcome> {
    if (busy || denied.current) return 'stale';
    if (
      data.action === 'registerPackage' &&
      (!selectedStudentId.current ||
        data.studentId !== selectedStudentId.current ||
        !residentCandidates.some((r) => r.id === selectedStudentId.current))
    )
      return 'stale';
    setBusy(true);
    setNotice('');
    const token = generation.current;
    const changingLeave = data.action === 'withdrawLeave' || data.action === 'decideLeave';
    let writeConfirmed = false;
    let confirmedOutcome: DormAnnounceOutcome = 'done';
    let publicationConfirmed = false;
    try {
      const request = prepareDormWrite(pendingWrites.current, capabilityKey, data);
      const send = async () => validateDormWrite(String(data.action), await call<unknown>(request.payload));
      const isCurrent = () => token === generation.current && getAuth()?.currentUser?.uid === uid;
      const result = data.action === 'announce'
        ? await deliverDormAnnouncementBatches(
            send,
            isCurrent,
            (receipt) => {
              publicationConfirmed = true;
              setPendingAnnouncement(JSON.stringify(data));
              setNotice(dormAnnouncementReceipt(receipt));
            },
          )
        : await send();
      if (!isCurrent()) return 'stale';
      writeConfirmed = result.success;
      if (result.success && !result.pendingRecipients) {
        request.clear();
        done?.();
      }
      setNotice(
        data.action === 'returnPackage' && result.updated
          ? '包裹已標記退件。'
          : result.updated !== undefined
          ? `${result.updated ? `已更新 ${result.updated} 件包裹` : '未核銷任何包裹'}，跳過 ${result.skipped ?? 0} 件。`
          : data.action === 'announce'
            ? dormAnnouncementReceipt(result)
            : data.action === 'registerPackage'
              ? isDormPostalParcel(data)
                ? '已登錄。此類郵件請學生依領取地點通知領取，不會顯示在學生的宿舍包裹清單。'
                : '已登錄，學生開啟 nuni 宿舍頁即可看到。'
              : dormSuccess(data),
      );
      if (!result.success) return 'failed';
      confirmedOutcome = result.pendingRecipients ? 'pushPending' : 'done';
      await refresh();
      return confirmedOutcome;
    } catch (error) {
      if (token !== generation.current) return 'stale';
      if (accessDenied(error) && staffMode) {
        revokeAccess();
        return 'failed';
      }
      if (writeConfirmed) {
        setNotice((previous) => changingLeave
          ? '外宿紀錄已更新，請重新整理以讀取最新狀態。'
          : previous + ' 請重新整理以讀取最新狀態。');
        // The write is confirmed; only the follow-up read failed.
        return confirmedOutcome;
      }
      setNotice(publicationConfirmed ? '公告已發布，暫時無法繼續傳送推播。請稍後重試。'
        : error instanceof Error ? error.message : '操作失敗，請重試。');
      // A resident and reviewer can act on the same pending request from different screens.
      if (changingLeave) await refresh().catch(() => {});
      return publicationConfirmed ? 'pushPending' : 'failed';
    } finally {
      if (token === generation.current) setBusy(false);
    }
  }
  const finishPackageRegistration = () => {
    selectedStudentId.current = '';
    setValues((old) => ({ ...old, search: '', studentId: '', item: '' }));
    setPreview(false);
    inputRef.current?.focus();
  };
  if (!uid) return null;
  if (!scopeReady && sessionMatches && configError && configDenied)
    return (
      <Box>
        <Label strong live>{DORM_ACCESS_DENIED_COPY.resident.title}</Label>
        <Label>{DORM_ACCESS_DENIED_COPY.resident.body}</Label>
        <Btn label={DORM_ACCESS_DENIED_COPY.recheck} onPress={() => setConfigAttempt((value) => value + 1)} />
      </Box>
    );
  if (!scopeReady)
    return (
      <Box>
        <Label>
          {!sessionMatches ? '登入帳號已變更，請重新確認宿舍服務。'
            : configError ? '宿舍服務暫時無法使用，請稍後再試。' : '正在確認宿舍服務…'}
        </Label>
        {(!sessionMatches || configError) && <Btn label="重試" onPress={() => setConfigAttempt((value) => value + 1)} />}
      </Box>
    );
  if (readDenied) {
    // R460D: a counselor refusal names the missing building assignment as a status row.
    const deniedCopy = staffMode
      ? { title: '沒有此棟工作權限', body: '存取狀態：此帳號尚未取得此棟宿舍輔導員授權。' }
      : DORM_ACCESS_DENIED_COPY.resident;
    return (
      <Box>
        <Label strong live>{deniedCopy.title}</Label>
        <Label>{deniedCopy.body}</Label>
        <Btn label={DORM_ACCESS_DENIED_COPY.recheck} onPress={() => setConfigAttempt((value) => value + 1)} />
      </Box>
    );
  }
  if (!config.enabled && submitOnly) return <Label>輔導員服務尚未啟用</Label>;
  const f = (key: string, label: string, initial = '', multiline = false) => (
    <Field
      key={key}
      label={label}
      value={values[key] ?? initial}
      multiline={multiline}
      onChange={(value) => set(key, value)}
    />
  );
  const get = (key: string, fallback = '') => values[key] ?? fallback;
  const announcement = {
    action: 'announce',
    building: get('announceBuilding'),
    title: get('announceTitle'),
    body: get('announceBody'),
  };
  const button = (title: string, data: Record<string, unknown>, done?: () => void) => (
    <Btn
      label={title}
      disabled={
        busy ||
        (data.action === 'registerPackage' &&
          !residentCandidates.some((r) => r.id === data.studentId))
      }
      onPress={() => reviewOrAct(data, done)}
    />
  );
  const ticket = (r: DormTicket, staff: boolean) => (
    <Box key={r.id}>
      <Label strong>
        {r.title} · {r.dormitory} {r.room}
      </Label>
      <Label>{r.description}</Label>
      <Label strong>{DORM_TICKET_LABELS[r.dormStatus]}</Label>
      {staff && dormRepairResidentState(r) ? (
        <Label strong accent>{DORM_REPAIR_RESIDENT_COPY[dormRepairResidentState(r)!]}</Label>
      ) : null}
      {dormTicketOverdue(r, now) && (
        <Label strong accent>
          超過 3 天
        </Label>
      )}
      {r.history.map((h, i) => (
        <Label key={i}>
          {DORM_TICKET_LABELS[h.status]} ·{' '}
          {formatDormWorkflowTime(h.at)}
        </Label>
      ))}
      {r.schoolReference && <Label>學校單號 {r.schoolReference}</Label>}
      {!!r.vendor && staff && <Label>廠商：{r.vendor}</Label>}
      {!!r.expectedDate && <Label>預計日期：{r.expectedDate}</Label>}
      {r.images?.map((url, i) => (
        <TicketPhoto key={url} call={call} id={r.id} index={i} />
      ))}
      {staff ? (
        <>
          {button('儲存維修安排', {
            action: 'repairDetails',
            id: r.id,
            schoolReference: get(r.id + 'ref', r.schoolReference),
            vendor: get(r.id + 'vendor', r.vendor),
            expectedDate: get(r.id + 'date', r.expectedDate),
          })}
          {f(r.id + 'ref', '學校單號（選填）', r.schoolReference)}
          {f(r.id + 'vendor', '廠商（選填）', r.vendor)}
          {f(r.id + 'date', '預計日期 YYYY-MM-DD（選填）', r.expectedDate)}
          {(['sent', 'received', 'scheduled'] as string[]).includes(r.dormStatus) &&
            button(
              { sent: '輔導員已收到', received: '已安排維修', scheduled: '已修好，請確認' }[
                r.dormStatus as 'sent' | 'received' | 'scheduled'
              ],
              {
                action: 'repairStatus',
                id: r.id,
                status: { sent: 'received', received: 'scheduled', scheduled: 'fixed' }[
                  r.dormStatus as 'sent' | 'received' | 'scheduled'
                ],
                schoolReference: get(r.id + 'ref', r.schoolReference),
                vendor: get(r.id + 'vendor', r.vendor),
                expectedDate: get(r.id + 'date', r.expectedDate),
              },
            )}
        </>
      ) : (
        <>
          {config.enabled &&
            r.dormStatus === 'fixed' &&
            button('確認修好並結案', { action: 'repairStatus', id: r.id, status: 'closed' })}
          {config.enabled &&
            ['fixed', 'closed'].includes(r.dormStatus) &&
            button('還沒修好', { action: 'repairStatus', id: r.id, status: 'sent' })}
        </>
      )}
    </Box>
  );
  const leave = (r: DormLeave) => (
    <Box key={r.id}>
      <Label strong>
        {r.date} · {r.building} {r.room} · {DORM_LEAVE_LABELS[r.status]}
      </Label>
      <Label>{r.reason}</Label>
      {r.history.map((h, i) => (
        <Label key={i}>
          {DORM_LEAVE_LABELS[h.status]} · {formatDormWorkflowTime(h.at)}
        </Label>
      ))}
      {config.enabled && r.status === 'pending' &&
        button('撤回外宿申請', { action: 'withdrawLeave', id: r.id })}
    </Box>
  );
  const noticeLine = notice && <Label live>{notice}</Label>;
  const search = query.trim().toLocaleLowerCase('zh-TW');
  const matches = (...parts: Array<string | undefined>) =>
    !search || parts.filter(Boolean).join(' ').toLocaleLowerCase('zh-TW').includes(search);
  const visibleLeaves = rows.leaves.filter((item) =>
    matches(item.applicantName, item.maskedStudentId, item.building, item.room, item.date, DORM_LEAVE_LABELS[item.status]));
  const visibleRepairs = rows.repairs.filter((item) =>
    matches(item.title, item.dormitory, item.room, item.schoolReference, DORM_TICKET_LABELS[item.dormStatus]));
  const visibleResidents = rows.residents.filter((item) =>
    matches(item.name, item.studentId, item.building, item.room, item.bed));
  const staffPages: Array<[string, string]> = [];
  if (config.repairs) staffPages.push(['leaves', '外宿申請'], ['repairs', '問題備忘']);
  if (config.packages) staffPages.push(['residents', '住戶名冊'], ['packages', '包裹']);
  // R461D (service not enabled) / R460D (no counselor assignment), as title + status row + actions.
  const staffExplanation = initialStaff && !(config.repairs || config.packages) ? (
    <Box>
      <Label strong>{config.enabled ? '沒有此棟工作權限' : '本校宿舍服務尚未開通'}</Label>
      <Label>
        {config.enabled
          ? '存取狀態：此帳號尚未取得此棟宿舍輔導員授權。'
          : '服務狀態：校方尚未啟用此項宿舍工作流程。'}
      </Label>
      {config.enabled && (
        <Btn
          label="重新確認權限"
          disabled={busy}
          onPress={() => void refresh().catch(() => setNotice(READ_FAILED))}
        />
      )}
      {residentHref && <a href={residentHref}>宿舍服務</a>}
    </Box>
  ) : null;
  if (!config.enabled && !rows.repairs.length && !rows.leaves.length && !notice)
    return staffExplanation ?? <Label>本校宿舍服務尚未開通</Label>;
  if (!config.enabled)
    return (
      <Box>
        {staffExplanation}
        <Label strong>宿舍歷史紀錄（唯讀）</Label>
        {noticeLine}
        {rows.repairs.map((r) => ticket(r, false))}
        {rows.leaves.map((r) => leave(r))}
      </Box>
    );
  return (
    <Box>
      {staffExplanation}
      {review && <ConfirmModal
        isOpen
        title={review.copy.title}
        message={review.copy.message}
        confirmText={review.copy.confirmText}
        variant={review.copy.destructive ? 'danger' : 'info'}
        loading={busy}
        onClose={() => setReview(null)}
        onConfirm={async () => {
          if (review.rows !== rows && !['requestLeave', 'submitRepair'].includes(String(review.data.action))) {
            setReview(null);
            setNotice('資料已更新，請重新核對後再操作。');
            return;
          }
          await act(review.data, review.done);
          setReview(null);
        }}
      />}
      <div className={styles.toolbar}>
        <h2>{staffMode ? '宿舍服務台' : '宿舍輔導員服務'}</h2>
      {!submitOnly && (
        <Btn
          label="重新整理"
          disabled={busy}
          onPress={() => void refresh().catch(() => setNotice(READ_FAILED))}
        />
      )}
      {!submitOnly && (config.repairs || config.packages) && (
        <Btn
          label={staffMode ? '回學生服務' : '開啟輔導員工作台'}
          disabled={busy}
          onPress={() => {
            setStaffMode(!staffMode);
            setReview(null);
            setQuery('');
            setNotice('');
            setIncludeHistory(false);
            residentQuery.current++;
            setStaffRosterReady(false);
            setResidentSearch(null);
            selectedStudentId.current = '';
            setRowsLoaded(false);
            setTab(config.admin ? 'summary' : config.repairs ? 'repairs' : 'packages');
            setRows({ repairs: [], leaves: [], packages: [], residents: [] });
          }}
        />
      )}
      {staffMode && (
        <Btn
          label={includeHistory ? '回待處理紀錄' : '包含已結案及已處理紀錄'}
          disabled={busy}
          onPress={() => {
            setRowsLoaded(false);
            setRows({ repairs: [], leaves: [], packages: [], residents: [] });
            setIncludeHistory((value) => !value);
          }}
        />
      )}
      {staffMode && Object.values(rows.nextCursors || {}).some(Boolean) && (
        <Btn label="載入更多紀錄" disabled={busy} onPress={() => void loadMore()} />
      )}
      </div>
      {noticeLine}
      {staffMode && !rowsLoaded && !rowsError && <Label live>正在讀取宿舍紀錄…</Label>}
      {!staffMode ? (
        <>
          {!!draft && (
            <Box>
              <Label strong>將這份備忘送給輔導員</Label>
              {f('building', '棟別', building)}
              {f('room', '房間', room)}
              <Label>請先確認問題名稱、位置及描述。漏水、斷電、受困請直接打服務台。</Label>
              {images.map((url, i) => (
                <Box key={url}>
                  <Label>照片 {i + 1} 已上傳</Label>
                  <Btn
                    label={'移除照片 ' + (i + 1)}
                    disabled={busy}
                    onPress={() => setImages((old) => old.filter((x) => x !== url))}
                  />
                </Box>
              ))}
              <Btn
                label={`新增照片（${images.length}/3）`}
                disabled={busy || images.length >= 3}
                onPress={() => {
                  const photoGeneration = generation.current;
                  setBusy(true);
                  setNotice('正在上傳報修照片…');
                  void pickPhotos(3 - images.length, (data) => {
                    if (photoGeneration !== generation.current) throw new Error('宿舍頁面已變更。');
                    return call(data);
                  })
                    .then((photos) => {
                      if (photoGeneration === generation.current) {
                        setImages((old) => [...old, ...photos].slice(0, 3));
                        setNotice('');
                      }
                    })
                    .catch(() => {
                      if (photoGeneration === generation.current) setNotice('照片上傳失敗，請重試。');
                    })
                    .finally(() => {
                      if (photoGeneration === generation.current) setBusy(false);
                    });
                }}
              />
              {button(
                '送給宿舍輔導員',
                {
                  action: 'submitRepair',
                  building: get('building', building),
                  room: get('room', room),
                  title: draft.title,
                  description: [draft.location, draft.description].filter(Boolean).join('\n'),
                  category: draft.category,
                  images,
                },
                () => {
                  setImages([]);
                },
              )}
            </Box>
          )}
          {!submitOnly && (
            <>
              <Label strong>本棟公告</Label>
              {rowsError ? (
                <Label>宿舍公告讀取失敗。請用上方「重新整理」再試。</Label>
              ) : !rowsLoaded ? (
                <Label>正在讀取宿舍公告…</Label>
              ) : !rows.announcements?.length ? (
                <Label>目前沒有可顯示的宿舍公告。</Label>
              ) : null}
              {rowsLoaded && !rowsError && rows.announcements?.map((a) => (
                <Box key={a.id}>
                  <Label strong>
                    {a.title} · {a.building}
                  </Label>
                  <Label>{dormAnnouncementPublishedTime(a.publishedAt)}</Label>
                  <Label>{a.body}</Label>
                </Box>
              ))}
              <Label strong>報修處理進度</Label>
              {rowsError ? (
                <Box>
                  <Label>工單讀取失敗，請重試。</Label>
                  <Btn
                    label="重試"
                    onPress={() => void refresh().catch(() => {})}
                  />
                </Box>
              ) : !rowsLoaded ? (
                <Label>正在讀取工單…</Label>
              ) : !rows.repairs.length ? (
                <Label>目前沒有送給輔導員的工單。</Label>
              ) : null}
              {rows.repairs.map((r) => ticket(r, false))}
              <Box>
                <Label strong>外宿卡</Label>
                <Input type="date" label="外宿日期 YYYY-MM-DD" value={get('leaveDate')}
                  min={taipeiDayKey(now) ?? undefined} disabled={busy}
                  onChange={(event) => set('leaveDate', event.target.value)} />
                <Textarea label="外宿原因" value={get('reason')} maxLength={500} disabled={busy}
                  onChange={(event) => set('reason', event.target.value)} />
                {button(
                  '送給輔導員核可',
                  {
                    action: 'requestLeave',
                    date: get('leaveDate'),
                    reason: get('reason'),
                  },
                  () => {
                    set('reason', '');
                    set('leaveDate', '');
                  },
                )}
                {rows.leaves.map((r) => leave(r))}
              </Box>
            </>
          )}
        </>
      ) : (
        <>
          {config.admin && (
            <Box>
              <Label strong>{summaryReady ? '完整宿舍統計' : '尚未載入完整宿舍統計'}</Label>
              <Label>
                {summaryReady
                  ? dormWorkflowSummary(rows)
                  : '請先載入全部紀錄，再查看或匯出完整統計。'}
              </Label>
              {rowsLoaded && !summaryReady && (
                <Btn label="載入剩餘紀錄" disabled={busy} onPress={() => void loadMore()} />
              )}
              <Btn
                label="匯出宿舍統計"
                disabled={busy || !summaryReady}
                onPress={() => {
                  if (!summaryReady || busy) return;
                  void exportSummary(dormWorkflowSummary(rows)).then(
                    () => setNotice('宿舍統計已準備完成。'),
                    () => setNotice('匯出宿舍統計未完成，請稍後重試。'),
                  );
                }}
              />
            </Box>
          )}
          <nav className={styles.tabBar} aria-label="宿舍服務台">
            {staffPages.map(([key, label]) => (
              <button type="button" key={key} aria-pressed={tab === key} disabled={busy}
                onClick={() => { setTab(key); setQuery(''); }}>
                {label}
              </button>
            ))}
          </nav>
          {['repairs', 'leaves', 'residents'].includes(tab) && (
            <Input type="search" label="搜尋已載入的紀錄" value={query} maxLength={100}
              placeholder={tab === 'repairs' ? '問題名稱、房號或單號' : '姓名、房號或學號末碼'}
              onChange={(event) => setQuery(event.target.value)} />
          )}
          {tab === 'repairs' && config.repairs && (
            <>
              {rowsLoaded && !visibleRepairs.length && <Label>{search ? '找不到符合的工單。' : '目前沒有報修工單。'}</Label>}
              {(Object.keys(DORM_TICKET_LABELS) as DormTicketStatus[]).map((status) => {
                const group = visibleRepairs.filter((r) => r.dormStatus === status);
                return group.length ? (
                  <section key={status}>
                    <h3>{DORM_TICKET_LABELS[status]}</h3>
                    <div className={styles.tickets}>{group.map((r) => ticket(r, true))}</div>
                  </section>
                ) : null;
              })}
            </>
          )}
          {tab === 'leaves' && config.repairs && (
            <Box>
              <h3>本棟外宿申請</h3>
              {rowsLoaded && !rowsError && visibleLeaves.length === 0 && (
                <Label>{search ? '找不到符合的外宿申請。'
                  : includeHistory ? '目前沒有外宿紀錄。' : '目前沒有待審外宿申請。'}</Label>
              )}
              {visibleLeaves.length > 0 && (
                <table className={styles.leaves} aria-label="本棟外宿申請">
                  <thead><tr><th scope="col">學生／房號</th><th scope="col">外宿日期</th>
                    <th scope="col">狀態</th><th scope="col">審核</th></tr></thead>
                  <tbody>{visibleLeaves.map((r) => (
                    <tr key={r.id}>
                      <th scope="row">
                        <span>申請人：{r.applicantName || '姓名待確認'} · 學號 {r.maskedStudentId || '待確認'}</span>
                        <div>{r.building} {r.room}</div>
                      </th>
                      <td>
                        <time dateTime={r.date}>{r.date}</time>
                        <div>{r.reason}</div>
                        {!!r.history.length && <details><summary>外宿審核紀錄</summary>
                          {r.history.map((h, i) => <p key={i}>{DORM_LEAVE_LABELS[h.status]} · {formatDormWorkflowTime(h.at)}</p>)}
                        </details>}
                      </td>
                      <td><span className={styles.state} data-status={r.status}>{DORM_LEAVE_LABELS[r.status]}</span></td>
                      <td><div className={styles.decisions}>
                        {r.status === 'pending' ? <>
                          {button('核可外宿', { action: 'decideLeave', id: r.id, status: 'approved' })}
                          {button('不核可', { action: 'decideLeave', id: r.id, status: 'rejected' })}
                        </> : '已處理'}
                      </div></td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </Box>
          )}
          {tab === 'packages' && config.packages && (
            <>
              <Label strong>連續登錄包裹</Label>
              <Field
                focusRef={inputRef}
                label="學號末三碼或姓名（本棟住宿生）"
                value={get('search')}
                onChange={(value) => {
                  residentQuery.current++;
                  setResidentSearch(null);
                  selectedStudentId.current = '';
                  setValues((old) => ({ ...old, search: value, studentId: '' }));
                  setPreview(false);
                }}
              />
              <Btn
                label="以完整學號查詢"
                disabled={busy || !staffRosterReady || !get('search').trim()}
                onPress={async () => {
                  if (denied.current || busy || !staffRosterReady) return;
                  const query = get('search');
                  const token = generation.current;
                  const searchToken = ++residentQuery.current;
                  selectedStudentId.current = '';
                  setResidentSearch(null);
                  setValues((old) => ({ ...old, studentId: '' }));
                  setBusy(true);
                  setNotice('');
                  try {
                    const result = await call<{ residents: DormWorkflowRows['residents'] }>({
                      action: 'findResident',
                      studentId: query,
                    });
                    if (token !== generation.current || searchToken !== residentQuery.current) return;
                    if (!Array.isArray(result?.residents)) throw new Error('查詢失敗，請重試。');
                    setResidentSearch({ query, residents: result.residents });
                    if (!result.residents.length) setNotice('找不到本棟符合學號的住宿生。');
                  } catch (error) {
                    if (token !== generation.current) return;
                    if (accessDenied(error)) return revokeAccess();
                    if (searchToken === residentQuery.current)
                      setNotice(error instanceof Error ? error.message : '查詢失敗，請重試。');
                  } finally {
                    if (token === generation.current) setBusy(false);
                  }
                }}
              />
              {!!get('search') &&
                residentCandidates
                  .filter(
                    (r) =>
                      residentSearch?.query === get('search') ||
                      r.studentId.includes(get('search')) ||
                      r.name.includes(get('search')),
                  )
                  .slice(0, 8)
                  .map((r) => (
                    <Btn
                      key={r.id}
                      disabled={busy}
                      label={`${r.studentId} ${r.name} ${r.building} ${r.room}`}
                      onPress={() => {
                        selectedStudentId.current = r.id;
                        setValues((old) => ({
                          ...old,
                          studentId: r.id,
                          search: residentSearch?.query === old.search ? old.search : r.studentId,
                        }));
                        setPreview(false);
                      }}
                    />
                  ))}
              <Label>
                已選住宿生：
                {residentCandidates.find((r) => r.id === get('studentId'))?.studentId || ''}
              </Label>
              {f('item', '品名（可使用鍵盤語音輸入）')}
              {f('location', '領取地點')}
              <Btn
                label="登錄包裹"
                disabled={busy || !residentCandidates.some((r) => r.id === get('studentId'))}
                onPress={() =>
                  void act(
                    {
                      action: 'registerPackage',
                      studentId: get('studentId'),
                      description: get('item'),
                      location: get('location'),
                    },
                    finishPackageRegistration,
                  )
                }
              />
              {f('collectStudent', '核對學生領取碼上的學號')}
              {rows.packages
                .filter(
                  (p) =>
                    get('collectStudent').length >= 3 &&
                    String(p.studentId || '').endsWith(get('collectStudent').slice(-3)) &&
                    p.status === 'waiting',
                )
                .map((p) => (
                  <Label key={p.id}>
                    {p.description} · {p.location}
                  </Label>
                ))}
              {button('已核對姓名與學號・全部核銷', {
                action: 'collectPackages',
                studentId: get('collectStudent'),
              })}
              <Label strong>逾期清單</Label>
              {rows.packages
                .filter(
                  (p) => p.status === 'waiting' && now - parcelTime(p.arrivedAt) >= 3 * 86400000,
                )
                .map((p) => (
                  <Box key={p.id}>
                    <Label>
                      {p.studentId} · {p.description} · {p.location}
                    </Label>
                    {button('標記退件', { action: 'returnPackage', id: p.id })}
                  </Box>
                ))}
            </>
          )}
          {tab === 'residents' && config.packages && (
            <>
              <Label>
                CSV：學號、棟、房、床。每批最多 400 位；學號必須對應本校已啟用帳號；一般 SSO
                帳號需完成校方身分同步；若仍無法匯入，請聯絡管理員確認校方提供的學號。
              </Label>
              {f('csv', '貼上住宿生 CSV', '', true)}
              <Btn
                label="驗證並匯入住宿生"
                disabled={busy}
                onPress={() => {
                  try {
                    reviewOrAct({
                      action: 'importResidents',
                      rows: parseDormResidentsCsv(get('csv')),
                    }, () => set('csv', ''));
                  } catch (e) {
                    setNotice(e instanceof Error ? e.message : 'CSV 格式錯誤');
                  }
                }}
              />
              {rowsLoaded && !visibleResidents.length && <Label>找不到本棟住宿生。</Label>}
              {visibleResidents.map((r) => (
                <Box key={r.id}>
                  <Label>
                    {r.studentId} {r.name} · {r.building} {r.room} {r.bed}
                  </Label>
                  {button('移出住宿名冊', { action: 'deactivateResident', studentId: r.id })}
                </Box>
              ))}
              <DormAnnouncementComposer
                building={get('announceBuilding')}
                title={get('announceTitle')}
                body={get('announceBody')}
                onChange={set}
                busy={busy}
                pushPending={pendingAnnouncement === JSON.stringify(announcement)}
                onRefresh={() => void refresh().catch(() => setNotice(READ_FAILED))}
                publish={() => act(announcement)}
                onFinished={() => {
                  setPendingAnnouncement(null);
                  setValues((old) => (
                    old.announceTitle === get('announceTitle') && old.announceBody === get('announceBody')
                      && old.announceBuilding === get('announceBuilding')
                      ? { ...old, announceTitle: '', announceBody: '' } : old
                  ));
                }}
              />
            </>
          )}
        </>
      )}
    </Box>
  );
}
function parcelTime(value: number | { _seconds: number }): number {
  return typeof value === 'number' ? value : value?._seconds * 1000;
}
