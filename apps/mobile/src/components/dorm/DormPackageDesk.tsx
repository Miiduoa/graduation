import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
import {
  dormRequestKey,
  type DormResident,
  type DormStaffParcel,
} from '@campus/shared/src/dormWorkflow';
import {
  ActionButton,
  ButtonPair,
  EntryGroup,
  EntryRow,
  FieldInput,
  SectionHeading,
  StatePanel,
  StatusPill,
  SummaryCard,
  TaskCard,
  kitType,
} from '../../ui/kit';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';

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
  useThemeVersion();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 }}
    >
      <Ionicons
        name={checked ? 'checkbox' : 'square-outline'}
        size={24}
        color={checked ? theme.colors.accent : theme.colors.textSecondary}
      />
      <Text style={{ ...kitType.label, color: theme.colors.text, flex: 1 }}>{label}</Text>
    </Pressable>
  );
}

/**
 * 輔導員「本棟包裹」：登錄、核對領取、逾期退件（Figma R491–R506、R960）。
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
  useThemeVersion();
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
  const collectItems = collectParcels.map((p) => p.description).join('、');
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
      if (!mounted.current) return;
      setFullIdResult({ query, residents: result.residents ?? [] });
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
    <StatePanel
      kind="error"
      title={title}
      message={message}
      rows={[{ label: C.status, value: C.writeUnconfirmed }]}
      primaryAction={{ label: C.checkStatus, onPress: backToList }}
      secondaryAction={{ label: C.editAgain, onPress: onEdit }}
      testID="dorm-package-write-failed"
    />
  );

  const gap = { gap: 16 } as const;

  if (phase.kind === 'search') {
    const showEmpty =
      !!search.trim() && !matches.length && (fullIdResult?.query === search || search.trim().length >= 3);
    return (
      <View style={gap} testID="dorm-package-search">
        <SectionHeading title={C.searchTitle} />
        <FieldInput
          label={C.searchLabel}
          value={search}
          onChangeText={(value) => {
            // A different query must be followed by a fresh resident choice.
            setSearch(value);
            setResidentId('');
            setSearchError('');
          }}
          error={searchError || undefined}
          accessibilityHint="只列出本棟有效住宿生"
        />
        <ActionButton
          label={C.fullIdSearch}
          variant="secondary"
          disabled={busy || !search.trim()}
          loading={busy}
          onPress={() => void findByFullId()}
        />
        {showEmpty ? (
          <StatePanel
            kind="empty"
            title={C.noResidentTitle}
            message={C.noResidentMessage}
            primaryAction={{ label: C.clearFilter, onPress: startSearch }}
            secondaryAction={{ label: C.backToList, onPress: () => setPhase({ kind: 'list' }) }}
          />
        ) : matches.length ? (
          <EntryGroup>
            {matches.map((r) => (
              <EntryRow
                key={r.id}
                name={dormResidentLabel(r)}
                icon="person-outline"
                accessibilityHint={`${r.building} ${r.room}${r.bed ? ` ${r.bed}` : ''}`}
                onPress={() => {
                  if (r.id !== residentId) editDraft(() => setResidentId(r.id));
                  setPhase({ kind: 'register' });
                }}
              />
            ))}
          </EntryGroup>
        ) : null}
        <ActionButton label={C.backToList} variant="ghost" onPress={() => setPhase({ kind: 'list' })} />
      </View>
    );
  }

  if (phase.kind === 'register') {
    const invalid = dormPackageRegisterError({ residentId: selected?.id ?? '', description: item, location });
    return (
      <View style={gap} testID="dorm-package-register">
        <SectionHeading title={phase.failed ? C.registerFailedTitle : C.registerTitle} />
        <SummaryCard rows={[{ label: '住宿生', value: selected ? dormResidentLabel(selected) : '—' }]} />
        <FieldInput
          label={C.itemLabel}
          value={item}
          onChangeText={(value) => editDraft(() => setItem(value))}
          maxLength={200}
        />
        <FieldInput
          label={C.locationLabel}
          value={location}
          onChangeText={(value) => editDraft(() => setLocation(value))}
          maxLength={200}
        />
        {phase.failed
          ? failedPanel(C.registerFailedTitle, phase.failed, () => setPhase({ kind: 'register' }))
          : null}
        <ButtonPair>
          <ActionButton label={C.cancel} variant="ghost" disabled={busy} onPress={startSearch} />
          <ActionButton
            label={C.registerAction}
            disabled={busy || !!invalid}
            loading={busy}
            accessibilityHint={invalid ?? undefined}
            onPress={() => void register()}
          />
        </ButtonPair>
      </View>
    );
  }

  if (phase.kind === 'registered') {
    const receipt = dormRegisterReceipt(phase.location);
    return (
      <StatePanel
        kind="done"
        title={receipt.title}
        message={receipt.message}
        rows={[
          { label: '住宿生', value: phase.resident },
          { label: C.itemLabel, value: phase.description },
          { label: C.locationLabel, value: phase.location },
          { label: C.status, value: <StatusPill status="done" label="已登錄" /> },
        ]}
        primaryAction={{
          label: C.continueRegister,
          onPress: () => {
            setItem('');
            startSearch();
          },
        }}
        secondaryAction={{ label: C.backToList, onPress: backToList }}
        testID="dorm-package-registered"
      />
    );
  }

  if (phase.kind === 'collect') {
    return (
      <View style={gap} testID="dorm-package-collect">
        <SectionHeading title={phase.failed ? C.collectFailedTitle : C.collectTitle} />
        <FieldInput
          label={C.collectIdLabel}
          value={collectId}
          autoCapitalize="characters"
          onChangeText={(value) => {
            setCollectId(value);
            setCollectChecked(false);
          }}
          accessibilityHint="清單只列末三碼相符的待領包裹，核銷以完整學號為準"
        />
        <SummaryCard
          rows={[
            { label: '住宿生', value: collectResidentLabel },
            { label: '待領包裹', value: collectItems || '—' },
          ]}
        />
        <CheckRow label={C.collectChecked} checked={collectChecked} onChange={setCollectChecked} />
        {phase.failed ? failedPanel(C.collectFailedTitle, phase.failed, () => setPhase({ kind: 'collect' })) : null}
        <ButtonPair>
          <ActionButton label={C.cancel} variant="ghost" onPress={() => setPhase({ kind: 'list' })} />
          <ActionButton
            label={C.confirmContent}
            disabled={collectId.trim().length < 3 || !collectChecked}
            onPress={() => setPhase({ kind: 'collectConfirm' })}
          />
        </ButtonPair>
      </View>
    );
  }

  if (phase.kind === 'collectConfirm') {
    return (
      <View style={gap} testID="dorm-package-collect-confirm">
        <SectionHeading title={C.collectConfirmTitle} />
        <SummaryCard
          rows={[
            { label: '住宿生', value: collectResidentLabel },
            { label: '完整學號', value: collectId.trim() },
            { label: '核銷包裹', value: collectItems || '—' },
          ]}
        />
        <ButtonPair>
          <ActionButton label={C.editAgain} variant="ghost" disabled={busy} onPress={() => setPhase({ kind: 'collect' })} />
          <ActionButton label={C.collectAction} loading={busy} disabled={busy} onPress={() => void collect()} />
        </ButtonPair>
      </View>
    );
  }

  if (phase.kind === 'collected') {
    const { outcome } = phase;
    return (
      <StatePanel
        kind={outcome.kind === 'none' ? 'empty' : outcome.kind === 'partial' ? 'pending' : 'done'}
        title={outcome.title}
        rows={[
          { label: '住宿生', value: phase.resident },
          ...(phase.items && outcome.kind === 'done' && outcome.updated === phase.listed
            ? [{ label: '核銷包裹', value: phase.items }]
            : []),
          {
            label: '處理結果',
            value: outcome.summary,
            tone: outcome.kind === 'done' ? 'default' : 'warning',
          },
        ]}
        primaryAction={{ label: C.backToList, onPress: backToList }}
        secondaryAction={
          outcome.kind === 'done' ? undefined : { label: C.recheckWaiting, onPress: startCollect }
        }
        testID="dorm-package-collected"
      />
    );
  }

  if (phase.kind === 'return') {
    const { parcel } = phase;
    return (
      <View style={gap} testID="dorm-package-return">
        <SectionHeading title={phase.failed ? C.returnFailedTitle : C.returnTitle} />
        <SummaryCard
          rows={[
            { label: '住宿生', value: parcelHolder(residents, parcel) },
            { label: '包裹', value: [parcel.description, dormParcelDate(parcel)].filter(Boolean).join(' · ') },
            { label: C.locationLabel, value: parcel.location },
          ]}
        />
        <CheckRow label={C.returnChecked} checked={returnChecked} onChange={setReturnChecked} />
        {phase.failed ? failedPanel(C.returnFailedTitle, phase.failed, () => setPhase({ kind: 'return', parcel })) : null}
        <ButtonPair>
          <ActionButton label={C.cancel} variant="ghost" disabled={busy} onPress={() => setPhase({ kind: 'overdue' })} />
          <ActionButton
            label={C.returnAction}
            variant="danger"
            disabled={busy || !returnChecked}
            loading={busy}
            onPress={() => void markReturned(parcel)}
          />
        </ButtonPair>
      </View>
    );
  }

  if (phase.kind === 'returnSkipped') {
    const { parcel } = phase;
    return (
      <StatePanel
        kind="unavailable"
        title={C.returnSkippedTitle}
        rows={[
          { label: '住宿生', value: parcelHolder(residents, parcel) },
          { label: '包裹', value: [parcel.description, dormParcelDate(parcel)].filter(Boolean).join(' · ') },
          { label: C.status, value: C.returnSkippedStatus, tone: 'warning' },
        ]}
        primaryAction={{ label: C.backToList, onPress: backToList }}
        testID="dorm-package-return-skipped"
      />
    );
  }

  if (phase.kind === 'returned') {
    const { parcel } = phase;
    return (
      <StatePanel
        kind="done"
        title={C.returnedTitle}
        rows={[
          { label: '住宿生', value: parcelHolder(residents, parcel) },
          { label: '包裹', value: [parcel.description, dormParcelDate(parcel)].filter(Boolean).join(' · ') },
          { label: C.status, value: <StatusPill status="done" label="已標記退件" /> },
        ]}
        primaryAction={{ label: C.backToList, onPress: backToList }}
        testID="dorm-package-returned"
      />
    );
  }

  if (phase.kind === 'overdue') {
    return (
      <View style={gap} testID="dorm-package-overdue">
        <SectionHeading title={C.overdueTitle} />
        {overdue.length ? (
          overdue.map((p) => (
            <SummaryCard
              key={p.id}
              title={parcelHolder(residents, p)}
              titleAccessory={<StatusPill tone="danger" label="逾期" />}
              rows={[{ label: '包裹', value: [p.description, dormParcelDate(p)].filter(Boolean).join(' · ') }]}
            >
              <ActionButton
                label="標記退件"
                variant="secondary"
                accessibilityLabel={`標記退件：${p.description}`}
                onPress={() => {
                  setReturnChecked(false);
                  setPhase({ kind: 'return', parcel: p });
                }}
              />
            </SummaryCard>
          ))
        ) : (
          <StatePanel kind="empty" title={C.overdueEmpty} />
        )}
        <ActionButton label={C.backToList} variant="ghost" onPress={() => setPhase({ kind: 'list' })} />
      </View>
    );
  }

  return (
    <View style={gap} testID="dorm-package-list">
      <SectionHeading title={C.listTitle} />
      <ActionButton label={C.registerAction} icon="add" onPress={startSearch} />
      <ButtonPair>
        <ActionButton label="核對領取" variant="secondary" onPress={startCollect} />
        <ActionButton
          label={overdue.length ? `逾期處理（${overdue.length}）` : '逾期處理'}
          variant="secondary"
          accessibilityLabel={`逾期處理，${overdue.length} 件`}
          onPress={() => setPhase({ kind: 'overdue' })}
        />
      </ButtonPair>
      {waiting.length ? (
        <FieldInput
          label={C.listSearchLabel}
          value={listFilter}
          onChangeText={setListFilter}
          autoCapitalize="none"
        />
      ) : null}
      {waiting.length && !visibleWaiting.length ? (
        <StatePanel
          kind="empty"
          title={C.noMatchTitle}
          primaryAction={{ label: C.clearFilter, onPress: () => setListFilter('') }}
        />
      ) : waiting.length ? (
        visibleWaiting.map((p) => (
          <TaskCard
            key={p.id}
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
        ))
      ) : (
        <StatePanel kind="empty" title={C.emptyWaiting} />
      )}
    </View>
  );
}
