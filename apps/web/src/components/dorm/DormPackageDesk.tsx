'use client';
import { useEffect, useId, useRef, useState } from 'react';
import {
  DORM_PACKAGE_DESK_COPY as C,
  dormCollectOutcome,
  dormFilterParcels,
  dormOverdueParcels,
  dormParcelHolder as parcelHolder,
  dormResidentForParcel as residentForParcel,
  dormPackageRegisterError,
  dormPackageWriteError,
  dormParcelDate,
  dormParcelsForStudent,
  dormRegisterReceipt,
  dormResidentLabel,
  dormResidentMatches,
  dormWaitingParcels,
  isDormParcelOverdue,
  type DormPackageDeskPhase,
} from '@campus/shared/src/dormPackageDesk';
import { dormRequestKey, type DormResident, type DormStaffParcel } from '@campus/shared/src/dormWorkflow';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SectionHeading } from '@/components/ui/Headings';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import { TaskCard } from '@/components/ui/Rows';
import styles from './DormPackageDesk.module.css';

type DormRequest = <T>(data: Record<string, unknown>) => Promise<T>;

function CheckRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className={styles.check}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

/** A confirmed server receipt: heading, a done pill and the saved fields. */
function Receipt({
  title,
  items,
  message,
  children,
}: {
  title: string;
  items: SummaryItem[];
  message?: string;
  children: React.ReactNode;
}) {
  return (
    <div role="status" className={styles.desk}>
      <SummaryCard title={title} headingLevel={3} titleAccessory={<StatusPill status="done" />} items={items}>
        {message ? <p>{message}</p> : null}
      </SummaryCard>
      <div className={styles.actions}>{children}</div>
    </div>
  );
}

/**
 * 輔導員「本棟包裹」：登錄、核對領取、逾期退件（Figma R491D–R506D、R960D）。
 * 每個寫入都要等伺服器回條才顯示完成；失敗保留填寫內容，並可查詢目前狀態。
 */
export function DormPackageDesk({
  packages,
  residents,
  call,
  onChanged,
}: {
  packages: readonly DormStaffParcel[];
  residents: readonly DormResident[];
  call: DormRequest;
  onChanged: () => Promise<unknown>;
}) {
  const hintId = useId();
  const [phase, setPhase] = useState<DormPackageDeskPhase>({ kind: 'list' });
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [fullIdResult, setFullIdResult] = useState<{ query: string; residents: DormResident[] } | null>(
    null,
  );
  const [searchError, setSearchError] = useState('');
  const [residentId, setResidentId] = useState('');
  const [item, setItem] = useState('');
  const [location, setLocation] = useState('');
  const [registerKey, setRegisterKey] = useState(dormRequestKey);
  const [collectId, setCollectId] = useState('');
  const [collectChecked, setCollectChecked] = useState(false);
  const [returnChecked, setReturnChecked] = useState(false);
  const [listFilter, setListFilter] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const candidates =
    fullIdResult && fullIdResult.query === search ? fullIdResult.residents : [...residents];
  const matches = dormResidentMatches(candidates, search, fullIdResult?.query);
  const selected = candidates.find((r) => r.id === residentId);
  const now = Date.now();
  const waiting = dormWaitingParcels(packages);
  const overdue = dormOverdueParcels(packages, now);
  const collectParcels = dormParcelsForStudent(packages, collectId);
  const collectResident = collectParcels[0] ? residentForParcel(residents, collectParcels[0]) : undefined;
  const collectResidentLabel = collectResident
    ? `${collectResident.name} · ${collectResident.room}`
    : collectParcels[0]?.studentId ?? '—';
  const visibleWaiting = dormFilterParcels(waiting, residents, listFilter);
  // A changed draft is a new registration: it gets a new idempotency key so the
  // server cannot answer with an earlier attempt's parcel and show it as this one.
  const editDraft = (apply: () => void) => {
    apply();
    setRegisterKey(dormRequestKey());
  };
  const collectItems = collectParcels.map((p) => p.description).join('、');

  const refreshQuietly = () => void onChanged().catch(() => undefined);
  const backToList = () => {
    setPhase({ kind: 'list' });
    refreshQuietly();
  };
  const startSearch = () => {
    setSearch('');
    setFullIdResult(null);
    setResidentId('');
    setSearchError('');
    setPhase({ kind: 'search' });
  };
  const startCollect = () => {
    setCollectId('');
    setCollectChecked(false);
    setPhase({ kind: 'collect' });
  };

  async function findByFullId() {
    const query = search;
    if (!query.trim() || busy) return;
    setBusy(true);
    setSearchError('');
    try {
      const result = await call<{ residents: DormResident[] }>({ action: 'findResident', studentId: query });
      if (mounted.current) setFullIdResult({ query, residents: result.residents ?? [] });
    } catch (error) {
      if (mounted.current) setSearchError(dormPackageWriteError(error));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function register() {
    if (busy || !selected || dormPackageRegisterError({ residentId, description: item, location })) return;
    setBusy(true);
    try {
      await call({
        action: 'registerPackage',
        key: registerKey,
        studentId: selected.id,
        description: item.trim(),
        location: location.trim(),
      });
      if (!mounted.current) return;
      setRegisterKey(dormRequestKey());
      setPhase({
        kind: 'registered',
        resident: dormResidentLabel(selected),
        description: item.trim(),
        location: location.trim(),
      });
      refreshQuietly();
    } catch (error) {
      // The same key is kept so a retry cannot register the parcel twice.
      if (mounted.current) setPhase({ kind: 'register', failed: dormPackageWriteError(error) });
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function collect() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await call<{ updated?: number; skipped?: number }>({
        action: 'collectPackages',
        studentId: collectId.trim(),
      });
      if (!mounted.current) return;
      setPhase({
        kind: 'collected',
        outcome: dormCollectOutcome(result ?? {}),
        resident: collectResident ? collectResidentLabel : collectId.trim(),
        items: collectItems,
        listed: collectParcels.length,
      });
      refreshQuietly();
    } catch (error) {
      if (mounted.current) setPhase({ kind: 'collect', failed: dormPackageWriteError(error) });
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function markReturned(parcel: DormStaffParcel) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await call<{ success?: boolean; updated?: number }>({
        action: 'returnPackage',
        id: parcel.id,
      });
      if (!mounted.current) return;
      // The server answers { success: updated > 0 }; a skipped parcel is not a return.
      setPhase(result?.success === true ? { kind: 'returned', parcel } : { kind: 'returnSkipped', parcel });
      refreshQuietly();
    } catch (error) {
      if (mounted.current) setPhase({ kind: 'return', parcel, failed: dormPackageWriteError(error) });
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const failedPanel = (title: string, message: string, onEdit: () => void) => (
    <StatusView
      kind="error"
      size="compact"
      headingLevel={3}
      title={title}
      description={message}
      details={[{ label: C.status, value: C.writeUnconfirmed, tone: 'danger' }]}
      retryLabel={C.checkStatus}
      onRetry={backToList}
      secondaryAction={{ label: C.editAgain, onClick: onEdit }}
    />
  );
  const parcelLine = (parcel: DormStaffParcel) =>
    [parcel.description, dormParcelDate(parcel)].filter(Boolean).join(' · ');

  if (phase.kind === 'search') {
    const showEmpty =
      !!search.trim() && !matches.length && (fullIdResult?.query === search || search.trim().length >= 3);
    return (
      <section className={styles.desk} aria-label={C.searchTitle}>
        <SectionHeading title={C.searchTitle} headingLevel={3} />
        <Input
          label={C.searchLabel}
          inputSize="xl"
          value={search}
          error={searchError || undefined}
          aria-describedby={hintId}
          onChange={(event) => {
            // A different query must be followed by a fresh resident choice.
            setSearch(event.target.value);
            setResidentId('');
            setSearchError('');
          }}
        />
        <span id={hintId} className={styles.srOnly}>
          只列出本棟有效住宿生
        </span>
        <Button
          variant="secondary"
          size="action"
          disabled={busy || !search.trim()}
          loading={busy}
          onClick={() => void findByFullId()}
        >
          {C.fullIdSearch}
        </Button>
        {showEmpty ? (
          <StatusView
            kind="empty"
            size="compact"
            headingLevel={3}
            title={C.noResidentTitle}
            description={C.noResidentMessage}
            action={{ label: C.clearFilter, onClick: startSearch }}
            secondaryAction={{ label: C.backToList, onClick: () => setPhase({ kind: 'list' }) }}
          />
        ) : matches.length ? (
          <EntryGroup label="符合的住宿生">
            {matches.map((r) => (
              <EntryRow
                key={r.id}
                name={dormResidentLabel(r)}
                srHint={`${r.building} ${r.room}${r.bed ? ` ${r.bed}` : ''}`}
                onClick={() => {
                  if (r.id !== residentId) editDraft(() => setResidentId(r.id));
                  setPhase({ kind: 'register' });
                }}
              />
            ))}
          </EntryGroup>
        ) : null}
        <Button size="action" onClick={() => setPhase({ kind: 'list' })}>
          {C.backToList}
        </Button>
      </section>
    );
  }

  if (phase.kind === 'register') {
    const invalid = dormPackageRegisterError({ residentId: selected?.id ?? '', description: item, location });
    return (
      <section className={styles.desk} aria-label={C.registerTitle}>
        <SectionHeading title={phase.failed ? C.registerFailedTitle : C.registerTitle} headingLevel={3} />
        <SummaryCard as="div" items={[{ label: '住宿生', value: selected ? dormResidentLabel(selected) : '—' }]} />
        <Input label={C.itemLabel} inputSize="xl" value={item} maxLength={200} onChange={(e) => editDraft(() => setItem(e.target.value))} />
        <Input
          label={C.locationLabel}
          inputSize="xl"
          value={location}
          maxLength={200}
          onChange={(e) => editDraft(() => setLocation(e.target.value))}
        />
        {phase.failed ? failedPanel(C.registerFailedTitle, phase.failed, () => setPhase({ kind: 'register' })) : null}
        <div className={styles.actions}>
          <Button size="action" disabled={busy} onClick={startSearch}>
            {C.cancel}
          </Button>
          <Button
            variant="primary"
            size="action"
            disabled={busy || !!invalid}
            loading={busy}
            title={invalid ?? undefined}
            onClick={() => void register()}
          >
            {C.registerAction}
          </Button>
        </div>
      </section>
    );
  }

  if (phase.kind === 'registered') {
    const receipt = dormRegisterReceipt(phase.location);
    return (
      <Receipt
        title={receipt.title}
        message={receipt.message}
        items={[
          { label: '住宿生', value: phase.resident },
          { label: C.itemLabel, value: phase.description },
          { label: C.locationLabel, value: phase.location },
        ]}
      >
        <Button size="action" onClick={backToList}>
          {C.backToList}
        </Button>
        <Button
          variant="primary"
          size="action"
          onClick={() => {
            setItem('');
            startSearch();
          }}
        >
          {C.continueRegister}
        </Button>
      </Receipt>
    );
  }

  if (phase.kind === 'collect') {
    return (
      <section className={styles.desk} aria-label={C.collectTitle}>
        <SectionHeading title={phase.failed ? C.collectFailedTitle : C.collectTitle} headingLevel={3} />
        <Input
          label={C.collectIdLabel}
          inputSize="xl"
          value={collectId}
          autoComplete="off"
          onChange={(event) => {
            setCollectId(event.target.value);
            setCollectChecked(false);
          }}
        />
        <SummaryCard
          as="div"
          items={[
            { label: '住宿生', value: collectResidentLabel },
            { label: '待領包裹', value: collectItems || '—' },
          ]}
        />
        <CheckRow label={C.collectChecked} checked={collectChecked} onChange={setCollectChecked} />
        {phase.failed ? failedPanel(C.collectFailedTitle, phase.failed, () => setPhase({ kind: 'collect' })) : null}
        <div className={styles.actions}>
          <Button size="action" onClick={() => setPhase({ kind: 'list' })}>
            {C.cancel}
          </Button>
          <Button
            variant="primary"
            size="action"
            disabled={collectId.trim().length < 3 || !collectChecked}
            onClick={() => setPhase({ kind: 'collectConfirm' })}
          >
            {C.confirmContent}
          </Button>
        </div>
      </section>
    );
  }

  if (phase.kind === 'collectConfirm') {
    return (
      <section className={styles.desk} aria-label={C.collectConfirmTitle}>
        <SectionHeading title={C.collectConfirmTitle} headingLevel={3} />
        <SummaryCard
          as="div"
          items={[
            { label: '住宿生', value: collectResidentLabel },
            { label: '完整學號', value: collectId.trim() },
            { label: '核銷包裹', value: collectItems || '—' },
          ]}
        />
        <div className={styles.actions}>
          <Button size="action" disabled={busy} onClick={() => setPhase({ kind: 'collect' })}>
            {C.editAgain}
          </Button>
          <Button variant="primary" size="action" disabled={busy} loading={busy} onClick={() => void collect()}>
            {C.collectAction}
          </Button>
        </div>
      </section>
    );
  }

  if (phase.kind === 'collected') {
    const { outcome } = phase;
    const items: SummaryItem[] = [
      { label: '住宿生', value: phase.resident },
      ...(phase.items && outcome.kind === 'done' && outcome.updated === phase.listed
        ? [{ label: '核銷包裹', value: phase.items }]
        : []),
      { label: '處理結果', value: outcome.summary, tone: outcome.kind === 'done' ? 'default' : 'warning' },
    ];
    return (
      <div role="status" className={styles.desk}>
        <SummaryCard
          title={outcome.title}
          headingLevel={3}
          titleAccessory={
            outcome.kind === 'done' ? (
              <StatusPill status="done" />
            ) : (
              <StatusPill tone="warning" label={outcome.kind === 'partial' ? '部分完成' : '未核銷'} />
            )
          }
          items={items}
        />
        <div className={styles.actions}>
          {outcome.kind === 'done' ? null : (
            <Button size="action" onClick={startCollect}>
              {C.recheckWaiting}
            </Button>
          )}
          <Button variant="primary" size="action" onClick={backToList}>
            {C.backToList}
          </Button>
        </div>
      </div>
    );
  }

  if (phase.kind === 'return') {
    const { parcel } = phase;
    return (
      <section className={styles.desk} aria-label={C.returnTitle}>
        <SectionHeading title={phase.failed ? C.returnFailedTitle : C.returnTitle} headingLevel={3} />
        <SummaryCard
          as="div"
          items={[
            { label: '住宿生', value: parcelHolder(residents, parcel) },
            { label: '包裹', value: parcelLine(parcel) },
            { label: C.locationLabel, value: parcel.location },
          ]}
        />
        <CheckRow label={C.returnChecked} checked={returnChecked} onChange={setReturnChecked} />
        {phase.failed
          ? failedPanel(C.returnFailedTitle, phase.failed, () => setPhase({ kind: 'return', parcel }))
          : null}
        <div className={styles.actions}>
          <Button size="action" disabled={busy} onClick={() => setPhase({ kind: 'overdue' })}>
            {C.cancel}
          </Button>
          <Button
            variant="danger"
            size="action"
            disabled={busy || !returnChecked}
            loading={busy}
            onClick={() => void markReturned(parcel)}
          >
            {C.returnAction}
          </Button>
        </div>
      </section>
    );
  }

  if (phase.kind === 'returnSkipped') {
    const { parcel } = phase;
    return (
      <div role="status" className={styles.desk}>
        <SummaryCard
          title={C.returnSkippedTitle}
          headingLevel={3}
          titleAccessory={<StatusPill tone="warning" label="未變更" />}
          items={[
            { label: '住宿生', value: parcelHolder(residents, parcel) },
            { label: '包裹', value: parcelLine(parcel) },
            { label: C.status, value: C.returnSkippedStatus, tone: 'warning' },
          ]}
        />
        <div className={styles.actions}>
          <Button variant="primary" size="action" onClick={backToList}>
            {C.backToList}
          </Button>
        </div>
      </div>
    );
  }

  if (phase.kind === 'returned') {
    const { parcel } = phase;
    return (
      <Receipt
        title={C.returnedTitle}
        items={[
          { label: '住宿生', value: parcelHolder(residents, parcel) },
          { label: '包裹', value: parcelLine(parcel) },
        ]}
      >
        <Button variant="primary" size="action" onClick={backToList}>
          {C.backToList}
        </Button>
      </Receipt>
    );
  }

  if (phase.kind === 'overdue') {
    return (
      <section className={styles.desk} aria-label={C.overdueTitle}>
        <SectionHeading title={C.overdueTitle} headingLevel={3} />
        {overdue.length ? (
          <ul className={styles.list}>
            {overdue.map((p) => (
              <li key={p.id}>
                <SummaryCard
                  as="div"
                  title={parcelHolder(residents, p)}
                  headingLevel={4}
                  titleAccessory={<StatusPill tone="danger" label="逾期" />}
                  items={[{ label: '包裹', value: parcelLine(p) }]}
                >
                  <Button
                    variant="secondary"
                    size="action"
                    aria-label={`標記退件：${p.description}`}
                    onClick={() => {
                      setReturnChecked(false);
                      setPhase({ kind: 'return', parcel: p });
                    }}
                  >
                    標記退件
                  </Button>
                </SummaryCard>
              </li>
            ))}
          </ul>
        ) : (
          <StatusView kind="empty" size="compact" headingLevel={3} title={C.overdueEmpty} />
        )}
        <Button size="action" onClick={() => setPhase({ kind: 'list' })}>
          {C.backToList}
        </Button>
      </section>
    );
  }

  return (
    <section className={styles.desk} aria-label={C.listTitle}>
      <SectionHeading title={C.listTitle} headingLevel={3} />
      <div className={styles.actions}>
        <Button size="action" variant="secondary" onClick={startCollect}>
          核對領取
        </Button>
        <Button
          size="action"
          variant="secondary"
          aria-label={`逾期處理，${overdue.length} 件`}
          onClick={() => setPhase({ kind: 'overdue' })}
        >
          {overdue.length ? `逾期處理（${overdue.length}）` : '逾期處理'}
        </Button>
        <Button size="action" variant="primary" onClick={startSearch}>
          {C.registerAction}
        </Button>
      </div>
      {waiting.length ? (
        <Input
          label={C.listSearchLabel}
          type="search"
          inputSize="xl"
          value={listFilter}
          onChange={(event) => setListFilter(event.target.value)}
        />
      ) : null}
      {waiting.length && !visibleWaiting.length ? (
        <StatusView
          kind="empty"
          size="compact"
          headingLevel={3}
          title={C.noMatchTitle}
          action={{ label: C.clearFilter, onClick: () => setListFilter('') }}
        />
      ) : waiting.length ? (
        <ul className={styles.list} aria-label="待領包裹">
          {visibleWaiting.map((p) => (
            <li key={p.id}>
              <TaskCard
                title={`${parcelHolder(residents, p)} · ${p.description}`}
                meta={p.location}
                status={
                  isDormParcelOverdue(p, now) ? (
                    <StatusPill tone="danger" label="逾期" />
                  ) : (
                    <StatusPill status="pending" label="待領取" />
                  )
                }
              />
            </li>
          ))}
        </ul>
      ) : (
        <StatusView kind="empty" size="compact" headingLevel={3} title={C.emptyWaiting} />
      )}
    </section>
  );
}
