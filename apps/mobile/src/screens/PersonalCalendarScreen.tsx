import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import {
  buildPersonalEventsCalendar,
  personalEventsOnDate,
  shiftCalendarMonth,
  draftFromPersonalEvent,
  emptyPersonalEventDraft,
  filterPersonalEvents,
  personalEventDraftIssues,
  personalEventExportNotice,
  personalEventRowFromDraft,
  personalEventSaveError,
  personalEventSourceLabel,
  personalImportSavedNotice,
  type PersonalEventDraft,
  type PersonalImportRecord,
} from '@campus/shared';
import { PersonalMonthCalendar, calendarDayLabel } from './PersonalMonthCalendar';
import { Screen } from '../ui/components';
import { theme } from '../ui/theme';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import {
  ActionButton,
  ActionFooter,
  ButtonPair,
  FieldInput,
  PageTitle,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
  SummaryCard,
  TimelineRow,
  kitSize,
  kitType,
} from '../ui/kit';
import { useRevokedCampusEventDraftOwner } from '../state/personalImportAuthority';
import { usePersonalImportScope } from '../state/personalImportScope';
import { useNuniSession } from '../state/nuniSession';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import {
  appendPersonalImports,
  deletePersonalImport,
  editPersonalImport,
  loadPersonalImports,
  personalImportStorageKey,
  subscribePersonalImports,
  type PersonalImportScope,
  type PersonalImportWriteGuard,
} from '../services/personalImports';
import { shareICalContent } from '../services/ical';
import type { CampusEventCalendarDraft } from '../services/campusEventCalendarDraft';
import { safeNavigate } from '../utils/safeNavigate';
import { CalendarScopeSwitch } from '../components/CalendarScopeSwitch';
import {
  ALL_DAY_REMINDER_HOUR,
  ALL_DAY_REMINDER_MINUTE,
  TIMED_LEAD_OPTIONS,
  reminderPreferenceLabel,
  reminderStatusCopy,
  type PersonalEventReminderEntry,
  type TimedLeadMinutes,
} from '../services/personalEventReminderModel';
import {
  PersonalEventReminderJournalCorruptError,
  subscribePersonalEventReminderJournal,
} from '../services/personalEventReminderJournal';
import {
  disablePersonalEventReminder,
  enableAllDayPersonalEventReminder,
  enableTimedPersonalEventReminder,
  listPersonalEventReminderEntries,
  openPersonalReminderSettings,
  reconcilePersonalEventReminders,
  retryPersonalEventReminder,
} from '../services/personalEventReminders';
import {
  clearPersonalEventReminderRuntimeFailure,
  getPersonalEventReminderRuntimeFailure,
  PERSONAL_EVENT_REMINDER_STORAGE_FAILURE_MESSAGE,
  publishPersonalEventReminderRuntimeFailure,
  subscribePersonalEventReminderRuntimeFailure,
  userFacingReminderFailureMessage,
} from '../services/personalEventReminderRuntimeState';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; records: PersonalImportRecord[]; syncEnabled: boolean };

const loadingLedger = { status: 'loading' } as const;

type FocusParams = { eventId?: string; eventScope?: string } | undefined;

export function PublicPersonalCalendar() {
  return <PersonalCalendarScreen stackTitled />;
}

function useCalendarAccount(scope: PersonalImportScope | null) {
  const platform = useNuniSession(true);
  const legacy = useAuth();
  const firebaseUid = legacy.user?.uid;
  const firebaseSignedOut = !legacy.loading && !firebaseUid;
  const lastFirebaseUid = useRef(firebaseUid);
  // Firebase and Nuni can resolve independently during an account transition.
  const firebaseChanged =
    !!firebaseUid && !!lastFirebaseUid.current &&
    firebaseUid !== lastFirebaseUid.current;
  const firebaseJustSignedOut = firebaseSignedOut && !!lastFirebaseUid.current;
  const lastLogoutGeneration = useRef(0);
  const firebaseLogoutGeneration = lastLogoutGeneration.current + Number(firebaseJustSignedOut);
  const workspaceUid = firebaseSignedOut ? undefined : (scope && firebaseUid) || lastFirebaseUid.current;
  useLayoutEffect(() => {
    lastLogoutGeneration.current = firebaseLogoutGeneration;
    if (firebaseSignedOut) lastFirebaseUid.current = undefined;
    else if (firebaseUid && (scope || !lastFirebaseUid.current)) lastFirebaseUid.current = firebaseUid;
  }, [firebaseLogoutGeneration, firebaseSignedOut, firebaseUid, scope]);
  const loggingOut = !!platform?.pendingLogout;
  const sessionRejected = !platform?.session && !!platform?.error;
  const observedOwner = platform?.session
    ? `nuni:${platform.session.platformAccountId}`
    : !sessionRejected && firebaseUid
      ? `firebase:${firebaseUid}`
      : null;
  const nuniRevalidating = platform?.loading && !platform.session && !sessionRejected;
  const nuniSignedOut = !platform?.session && !platform?.loading && !loggingOut && !sessionRejected;
  const knownOwner = scope?.owner ?? (firebaseChanged ? null : observedOwner);
  const ownerSignedOut = (owner: string | undefined) =>
    firebaseSignedOut && !!owner?.startsWith('firebase:');
  // Campus drafts and queued writes are bound to the interactive login.
  const nuniGeneration = platform?.signInGeneration;
  return {
    knownOwner, loggingOut, sessionRejected, firebaseChanged, firebaseJustSignedOut, ownerSignedOut, workspaceUid,
    nuniRevalidating, nuniSignedOut, nuniGeneration, firebaseLogoutGeneration,
  };
}

/** A separate stack entry keeps a campus suggestion from replacing an open personal draft. */
export function CampusEventCalendarDraftScreen() {
  const { params } =
    useRoute<
      RouteProp<
        { CampusEventCalendarDraft: { campusEvent: CampusEventCalendarDraft } },
        'CampusEventCalendarDraft'
      >
    >();
  const scope = usePersonalImportScope();
  const revokedOwner = useRevokedCampusEventDraftOwner();
  const {
    knownOwner, loggingOut, sessionRejected, firebaseChanged, ownerSignedOut,
    nuniRevalidating, nuniGeneration, firebaseLogoutGeneration,
  } = useCalendarAccount(scope);
  const { school, schoolId, selectionReady } = useSchool();
  const campusEvent = params?.campusEvent;
  const knownSchoolId = school?.id || schoolId || '';
  const schoolCleared = !!selectionReady && !knownSchoolId;
  const schoolChanged =
    !!campusEvent && !!selectionReady && !!knownSchoolId && knownSchoolId !== campusEvent.schoolId;
  // A Firebase fallback cannot identify a Nuni draft while Nuni is revalidating.
  const awaitingDraftOwner = !scope && nuniRevalidating && campusEvent?.owner.startsWith('nuni:');
  const ownerChanged = !awaitingDraftOwner && !!knownOwner && knownOwner !== campusEvent?.owner;
  const scopeChanged =
    !!scope && (scope.owner !== campusEvent?.owner || scope.schoolId !== campusEvent.schoolId);
  const draftGeneration = useRef(nuniGeneration);
  const nuniSignedInAgain =
    campusEvent?.owner.startsWith('nuni:') && draftGeneration.current !== nuniGeneration;
  const writesRevoked = loggingOut || sessionRejected || ownerSignedOut(campusEvent?.owner);
  const invalidated =
    nuniSignedInAgain || firebaseChanged || campusEvent?.owner === revokedOwner ||
    ownerSignedOut(campusEvent?.owner) || ownerChanged || scopeChanged ||
    schoolChanged || schoolCleared;
  const expired = useRef(false);
  useLayoutEffect(() => {
    if (invalidated) expired.current = true;
  }, [invalidated]);
  const needsNewDraft = invalidated || expired.current;
  if (!campusEvent?.draft || needsNewDraft) {
    return (
      <Screen>
        <Text style={{ color: theme.colors.text }}>
          {needsNewDraft
            ? '請回到目前校園的活動頁重新開啟草稿。'
            : '正在確認帳號與校園…'}
        </Text>
      </Screen>
    );
  }
  return (
    <PersonalCalendarWorkspace
      key={JSON.stringify([
        campusEvent.owner,
        campusEvent.schoolId,
        campusEvent.source,
        campusEvent.eventId,
      ])}
      scopeKey={personalImportStorageKey(campusEvent)}
      scope={scope}
      writesRevoked={writesRevoked}
      writeGeneration={firebaseLogoutGeneration}
      nuniGeneration={campusEvent.owner.startsWith('nuni:') ? nuniGeneration : undefined}
      schoolName={school.name}
      initialDraft={campusEvent.draft}
      stackTitled={false}
    />
  );
}


function parsePersonalImportKey(key: string): { owner: string; schoolId: string } | null {
  const prefix = 'campus.personal-imports.v1:';
  if (!key.startsWith(prefix)) return null;
  const rest = key.slice(prefix.length);
  const split = rest.lastIndexOf(':');
  if (split <= 0) return null;
  try {
    return {
      owner: decodeURIComponent(rest.slice(0, split)),
      schoolId: decodeURIComponent(rest.slice(split + 1)),
    };
  } catch {
    return null;
  }
}

export default function PersonalCalendarScreen({ stackTitled = false }: { stackTitled?: boolean }) {
  const scope = usePersonalImportScope();
  const {
    knownOwner, loggingOut, sessionRejected, firebaseChanged, firebaseJustSignedOut,
    ownerSignedOut, workspaceUid, nuniRevalidating, nuniSignedOut, nuniGeneration, firebaseLogoutGeneration,
  } = useCalendarAccount(scope);
  const { school, schoolId, selectionReady } = useSchool();
  const route = useRoute();
  const writesRevoked = loggingOut || sessionRejected || ownerSignedOut(scope?.owner);
  const verifiedScope = writesRevoked ? null : scope;
  const key = verifiedScope ? personalImportStorageKey(verifiedScope) : '';
  const lastReadyKey = useRef(key);
  const knownSchoolId = school?.id || schoolId || '';
  const schoolCleared = !!selectionReady && !knownSchoolId;
  const staleSticky = (() => {
    if (firebaseChanged || firebaseJustSignedOut || loggingOut || sessionRejected || schoolCleared) return true;
    const previous = parsePersonalImportKey(lastReadyKey.current);
    if (!previous) return false;
    // A Firebase fallback cannot identify a Nuni workspace while Nuni is revalidating.
    const awaitingNuniOwner = nuniRevalidating && previous.owner.startsWith('nuni:');
    if (nuniSignedOut && previous.owner.startsWith('nuni:')) return true;
    if (!awaitingNuniOwner && (ownerSignedOut(previous.owner) || (knownOwner && previous.owner !== knownOwner))) {
      return true;
    }
    if (selectionReady && knownSchoolId && previous.schoolId !== knownSchoolId) return true;
    return false;
  })();
  if (key) lastReadyKey.current = key;
  else if (staleSticky) lastReadyKey.current = '';
  // Keep the workspace and draft mounted through brief revalidation.
  // Logout or a known owner/school switch is not revalidation: drop the sticky
  // key so the previous workspace cannot reappear or accept late reads.
  const workspaceKey = key || (!staleSticky && lastReadyKey.current) || 'pending';
  const nuniWorkspace = parsePersonalImportKey(workspaceKey)?.owner.startsWith('nuni:');
  // Keep the Nuni workspace mounted when Firebase signs out on its own.
  const lastWorkspaceUid = useRef(workspaceUid);
  useLayoutEffect(() => {
    if (workspaceUid || !nuniWorkspace) lastWorkspaceUid.current = workspaceUid;
  }, [workspaceUid, nuniWorkspace]);
  const params = route.params as FocusParams;
  const focusEventId = params?.eventScope === undefined ||
    (verifiedScope && params.eventScope === JSON.stringify(verifiedScope))
    ? params?.eventId
    : undefined;
  return (
    <PersonalCalendarWorkspace
      key={JSON.stringify([
        workspaceKey,
        nuniWorkspace ? workspaceUid ?? lastWorkspaceUid.current : workspaceUid,
      ])}
      scopeKey={workspaceKey === 'pending' ? '' : workspaceKey}
      scope={verifiedScope}
      writesRevoked={writesRevoked}
      writeGeneration={firebaseLogoutGeneration}
      stackTitled={stackTitled}
      nuniGeneration={nuniWorkspace ? nuniGeneration : undefined}
      schoolName={school?.name || '未指定校園'}
      focusEventId={focusEventId}
    />
  );
}

function PersonalCalendarWorkspace({
  scopeKey,
  stackTitled,
  scope,
  writesRevoked,
  writeGeneration,
  nuniGeneration,
  schoolName,
  focusEventId,
  initialDraft,
}: {
  scopeKey: string;
  stackTitled: boolean;
  scope: PersonalImportScope | null;
  writesRevoked: boolean;
  writeGeneration: number;
  nuniGeneration?: number;
  schoolName: string;
  focusEventId?: string;
  initialDraft?: PersonalEventDraft;
}) {
  const navigation = useNavigation();
  const active = useRef(true);
  const readSequence = useRef(0);
  const latestRead = useRef({ ledger: 0, reminders: 0 });
  const resolvedKey = scope ? personalImportStorageKey(scope) : '';
  const verifiedKey = resolvedKey === scopeKey && !writesRevoked ? resolvedKey : '';
  const currentScope = useRef({ resolvedKey, verifiedKey, writesRevoked, writeGeneration, nuniGeneration });
  const [loadedLedger, setLoad] = useState<LoadState>(loadingLedger);
  // The workspace can retain a draft while the account is being verified.
  const load = verifiedKey ? loadedLedger : loadingLedger;
  const ready = load.status === 'ready';
  const ledgerReady = useRef(ready);
  const [calendar, setCalendar] = useState(() => ({
    month: (initialDraft ?? emptyPersonalEventDraft()).date.slice(0, 7),
    calendarView: 'month' as CalendarView,
    selectedDate: '',
  }));
  const { month, calendarView, selectedDate } = calendar;
  const changeMonth = (value: string) =>
    setCalendar((current) => ({ ...current, month: value, selectedDate: '' }));
  const selectDate = useCallback((date: string) => {
    setCalendar((current) => ({
      ...current,
      month: date.slice(0, 7),
      selectedDate: date,
      calendarView: current.calendarView === 'list' ? 'month' : current.calendarView,
    }));
  }, []);
  const showMonthList = () =>
    setCalendar((current) => ({ ...current, calendarView: 'list', selectedDate: '' }));
  const [mode, setMode] = useState<'idle' | 'create' | 'edit'>(initialDraft ? 'create' : 'idle');
  const [draft, setDraft] = useState<PersonalEventDraft>(
    () => initialDraft ?? emptyPersonalEventDraft(),
  );
  const [fromCampusEvent, setFromCampusEvent] = useState(!!initialDraft);
  const [baseline, setBaseline] = useState<PersonalImportRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');
  const [reminders, setReminders] = useState<Record<string, PersonalEventReminderEntry>>({});
  const [reminderBusyId, setReminderBusyId] = useState<string | null>(null);
  const [reminderBlocked, setReminderBlocked] = useState<string | null>(null);
  const [multiDay, setMultiDay] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [leaveRequest, setLeaveRequest] = useState<{ action?: unknown } | null>(null);
  const deleteConfirmationScope = useRef<typeof currentScope.current | null>(null);
  const draftOrigin = useRef(JSON.stringify(draft));
  const focusedOnce = useRef<string | null>(null);
  const openedFromFocus = useRef(false);

  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    // A scope or login generation change revokes queued operations.
    currentScope.current = { resolvedKey, verifiedKey, writesRevoked, writeGeneration, nuniGeneration };
    setReminderBusyId(null);
    if (!verifiedKey) {
      setLoad(loadingLedger);
      setReminders({});
      setReminderBlocked(null);
    }
  }, [resolvedKey, verifiedKey, writesRevoked, writeGeneration, nuniGeneration]);

  useLayoutEffect(() => {
    ledgerReady.current = ready;
  }, [ready]);

  const beginVerifiedOperation = useCallback((expected: string) => {
    const verification = currentScope.current;
    if (!active.current || verification.verifiedKey !== expected ||
        verification.writeGeneration !== writeGeneration || verification.nuniGeneration !== nuniGeneration) return;
    return () => active.current && currentScope.current === verification;
  }, [writeGeneration, nuniGeneration]);

  const beginRead = useCallback((resource: keyof typeof latestRead.current, expected: string) => {
    const isCurrent = beginVerifiedOperation(expected);
    if (!isCurrent) return;
    const sequence = ++readSequence.current;
    latestRead.current[resource] = sequence;
    return () => isCurrent() && latestRead.current[resource] === sequence;
  }, [beginVerifiedOperation]);

  const refreshReminders = useCallback(async () => {
    if (!scope) return;
    const isCurrentRead = beginRead('reminders', personalImportStorageKey(scope));
    if (!isCurrentRead) return;
    try {
      const entries = await listPersonalEventReminderEntries(scope);
      if (!isCurrentRead()) return;
      setReminders(entries);
      const runtime = getPersonalEventReminderRuntimeFailure(scope);
      setReminderBlocked(runtime?.message ?? null);
    } catch (error) {
      if (!isCurrentRead()) return;
      if (error instanceof PersonalEventReminderJournalCorruptError) {
        // Preserve corrupt raw storage; do not replace with empty success.
        setReminderBlocked(reminderStatusCopy('corrupt_blocked'));
        return;
      }
      // Ordinary I/O failure: keep prior entries (desired state) and show retryable error.
      const message = userFacingReminderFailureMessage(error);
      publishPersonalEventReminderRuntimeFailure(scope, message);
      setReminderBlocked(message || PERSONAL_EVENT_REMINDER_STORAGE_FAILURE_MESSAGE);
    }
  }, [beginRead, scope]);

  const refresh = useCallback(async () => {
    if (!active.current || !scope) return;
    const isCurrentRead = beginRead('ledger', personalImportStorageKey(scope));
    if (!isCurrentRead) return;
    try {
      const ledger = await loadPersonalImports(scope);
      if (!isCurrentRead()) return;
      setLoad({
        status: 'ready',
        records: ledger.records,
        syncEnabled: !!ledger.sync?.enabled,
      });
    } catch (error) {
      if (!isCurrentRead()) return;
      setLoad({
        status: 'error',
        message:
          error instanceof Error
            ? error.message
            : '儲存的匯入資料無法讀取，請保留此裝置上的資料並稍後重試。',
      });
    }
    await refreshReminders();
  }, [beginRead, scope, refreshReminders]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      if (!scope) return undefined;
      const unsubLedger = subscribePersonalImports((change) => {
        if (personalImportStorageKey(change.scope) === currentScope.current.verifiedKey) void refresh();
      });
      const unsubJournal = subscribePersonalEventReminderJournal((changed) => {
        if (
          scope &&
          changed.owner === scope.owner &&
          changed.schoolId === scope.schoolId &&
          personalImportStorageKey(scope) === currentScope.current.verifiedKey
        ) {
          void refreshReminders();
        }
      });
      // Runtime failure publication is not a reconcile trigger — UI only.
      const unsubRuntime = subscribePersonalEventReminderRuntimeFailure((failure) => {
        if (!active.current || personalImportStorageKey(scope) !== currentScope.current.verifiedKey) return;
        if (failure && failure.owner === scope.owner && failure.schoolId === scope.schoolId) {
          setReminderBlocked(failure.message);
        } else {
          setReminderBlocked(null);
        }
      });
      return () => {
        unsubLedger();
        unsubJournal();
        unsubRuntime();
      };
    }, [refresh, refreshReminders, scope]),
  );

  const monthEvents = useMemo(
    () => (load.status === 'ready' ? filterPersonalEvents(load.records, month) : []),
    [load, month],
  );
  const events = selectedDate ? personalEventsOnDate(monthEvents, selectedDate) : monthEvents;

  const draftRow = personalEventRowFromDraft(
    draft,
    scope?.schoolId || 'personal',
    mode === 'edit' ? baseline : null,
  );
  const draftIssues = personalEventDraftIssues(draftRow);
  const canMutate = !!verifiedKey && ready && !saving;

  useEffect(() => {
    if (!focusEventId || load.status !== 'ready' || !scope) return;
    if (focusedOnce.current === focusEventId) return;
    const record = load.records.find(
      (row) => row.id === focusEventId && row.kind === 'events' && row.schoolId === scope.schoolId,
    );
    focusedOnce.current = focusEventId;
    if (!record) {
      setFormError('找不到這筆個人行程，可能已刪除、已改期，或屬於其他帳號／校園。');
      return;
    }
    if (record.date && record.date.length >= 7) selectDate(record.date);
    const next = draftFromPersonalEvent(record);
    setMode('edit');
    setBaseline(record);
    // Opened from another screen: an untouched editor is clean, and back returns there.
    draftOrigin.current = JSON.stringify(next);
    openedFromFocus.current = true;
    setDraft(next);
    setMultiDay(false);
    setFormError('');
    setNotice('');
  }, [focusEventId, load, scope, selectDate]);

  const openCreate = () => {
    openedFromFocus.current = false;
    setMode('create');
    setBaseline(null);
    const next = emptyPersonalEventDraft();
    next.date = selectedDate || (next.date.startsWith(month) ? next.date : `${month}-01`);
    draftOrigin.current = JSON.stringify(next);
    setDraft(next);
    setMultiDay(false);
    setFormError('');
    setNotice('');
  };

  const openEdit = (row: PersonalImportRecord) => {
    const next = draftFromPersonalEvent(row);
    openedFromFocus.current = false;
    setMode('edit');
    setBaseline(row);
    draftOrigin.current = JSON.stringify(next);
    setDraft(next);
    setMultiDay(false);
    setFormError('');
    setNotice('');
  };

  const cancelForm = () => {
    openedFromFocus.current = false;
    setMode('idle');
    setFromCampusEvent(false);
    setBaseline(null);
    setFormError('');
    setMultiDay(false);
    setConfirmDelete(false);
    setLeaveRequest(null);
  };

  // The shared top bar's back chevron is the editor's cancel. A clean editor
  // closes back to the calendar; an edited one asks first (LA517).
  const editorState = useRef({ open: false, dirty: false, saving: false, campus: false });
  editorState.current = {
    open: mode === 'create' || mode === 'edit',
    dirty: JSON.stringify(draft) !== draftOrigin.current,
    saving,
    campus: fromCampusEvent || openedFromFocus.current,
  };
  useEffect(() => {
    const nav = navigation as unknown as {
      addListener?: (
        event: 'beforeRemove',
        handler: (e: { preventDefault: () => void; data?: { action?: unknown } }) => void,
      ) => (() => void) | undefined;
    };
    const unsubscribe = nav.addListener?.('beforeRemove', (event) => {
      const state = editorState.current;
      if (!state.open) return;
      if (state.campus && !state.dirty) return;
      event.preventDefault();
      if (state.saving) return;
      if (state.dirty) setLeaveRequest({ action: event.data?.action });
      else cancelForm();
    });
    return () => unsubscribe?.();
  }, [navigation]);

  const discardAndLeave = () => {
    const action = leaveRequest?.action;
    if (editorState.current.campus && action) {
      editorState.current = { ...editorState.current, open: false };
      (navigation as unknown as { dispatch?: (a: unknown) => void }).dispatch?.(action);
      return;
    }
    cancelForm();
  };

  const mutationLock = useRef(false);
  const runMutation = async (
    scoped: PersonalImportScope,
    action: (guard: PersonalImportWriteGuard) => Promise<{ notice: string; revealDate?: string }>,
    confirmationScope?: typeof currentScope.current,
  ) => {
    if (!active.current || mutationLock.current) return;
    const requestedScope = confirmationScope ?? currentScope.current;
    const expected = personalImportStorageKey(scoped);
    if (
      requestedScope !== currentScope.current ||
      requestedScope.verifiedKey !== expected ||
      !ledgerReady.current
    ) {
      setFormError('目前無法確認行事曆可寫入，請稍後再試。');
      return;
    }

    // A retained workspace can display a save error while revalidation is pending.
    const canReportResult = () => {
      const latest = currentScope.current;
      return active.current && requestedScope.writeGeneration === latest.writeGeneration &&
        requestedScope.nuniGeneration === latest.nuniGeneration &&
        !latest.writesRevoked &&
        (!latest.resolvedKey || latest.verifiedKey === expected);
    };
    // Revalidating the same account and school cannot revive an earlier save.
    const canContinue = () => canReportResult() && currentScope.current === requestedScope;
    // Leave account changes to canContinue so they keep their specific error.
    const guard: PersonalImportWriteGuard = {
      canContinue,
      canCommitFirstWrite: () => !canReportResult() || currentScope.current === requestedScope,
    };
    mutationLock.current = true;
    setSaving(true);
    setFormError('');
    setNotice('');
    try {
      const { notice, revealDate } = await action(guard);
      if (!canContinue()) return;
      if (revealDate) {
        // Even reselecting the same day while saving takes precedence over following the write.
        setCalendar((current) =>
          current === calendar
            ? {
                ...current,
                month: revealDate.slice(0, 7),
                selectedDate: revealDate,
                calendarView: current.calendarView === 'list' ? 'month' : current.calendarView,
              }
            : current,
        );
      }
      setNotice(notice);
      cancelForm();
      setDraft(emptyPersonalEventDraft());
      await refresh();
    } catch (error) {
      if (canReportResult()) setFormError(personalEventSaveError(error));
    } finally {
      mutationLock.current = false;
      if (active.current) setSaving(false);
    }
  };

  const saveCreate = () => {
    if (!scope) {
      setFormError('目前無法確認登入狀態，請稍後再儲存。');
      return;
    }
    if (draftIssues.length) {
      setFormError(draftIssues[0].message);
      return;
    }
    void runMutation(scope, async (guard) => {
      const row = personalEventRowFromDraft(draft, scope.schoolId, null);
      const { added } = await appendPersonalImports(scope, [row], guard);
      return {
        notice: added
          ? personalImportSavedNotice(added, load.status === 'ready' && load.syncEnabled)
          : '個人行事曆已經有這筆行程。',
        revealDate: draft.date,
      };
    });
  };

  const saveEdit = () => {
    if (!scope || !baseline) {
      setFormError('目前無法確認登入狀態，請稍後再儲存。');
      return;
    }
    if (draftIssues.length) {
      setFormError(draftIssues[0].message);
      return;
    }
    void runMutation(scope, async (guard) => {
      const row = personalEventRowFromDraft(draft, scope.schoolId, baseline);
      await editPersonalImport(scope, baseline, row, guard);
      const followDate =
        calendarView === 'list' && !selectedDate
          ? monthEvents.some((event) => event.id === baseline.id) &&
            filterPersonalEvents([row], month).length === 0
          : draft.date !== baseline.date;
      return { notice: '個人行程已更新。', revealDate: followDate ? draft.date : undefined };
    });
  };

  /** LA291: the confirmation is bound to the account/school verified when it opened. */
  const openRemoveConfirm = () => {
    if (!scope || !baseline || !canMutate) return;
    deleteConfirmationScope.current = currentScope.current;
    setFormError('');
    setConfirmDelete(true);
  };

  const confirmRemove = () => {
    const confirmationScope = deleteConfirmationScope.current;
    if (!scope || !baseline || !confirmationScope) {
      setFormError('目前無法確認行事曆可寫入，請稍後再試。');
      return;
    }
    void runMutation(
      scope,
      async (guard) => {
        await deletePersonalImport(scope, baseline, guard);
        return { notice: '已刪除這筆個人行程。' };
      },
      confirmationScope,
    );
  };

  const exportRecords = async (target: PersonalImportRecord[], filename: string) => {
    if (load.status !== 'ready' || !scope) return;
    const isCurrent = beginVerifiedOperation(personalImportStorageKey(scope));
    if (!isCurrent) return;
    try {
      const result = buildPersonalEventsCalendar(target, {
        calendarName: `${schoolName} 個人行程`,
      });
      if (!result.eventCount) {
        setNotice('目前沒有可匯出的行程。');
        return;
      }
      await shareICalContent(result.content, filename, isCurrent);
      if (!isCurrent()) return;
      setNotice(personalEventExportNotice(result.eventCount));
    } catch (error) {
      if (!isCurrent()) return;
      setFormError(personalEventSaveError(error));
    }
  };

  /** Always exports the visible month/list filter — never a stale edit selection. */
  const exportCurrentList = () =>
    void exportRecords(
      load.status === 'ready' ? filterPersonalEvents(load.records, month) : [],
      'campus-one-personal-events.ics',
    );

  const applyReminder = async (
    record: PersonalImportRecord,
    action: (isCurrent: () => boolean) => Promise<{
      entry: PersonalEventReminderEntry;
      permission: { granted: boolean; canAskAgain: boolean; unsupported: boolean };
    }>,
  ) => {
    if (!scope || reminderBusyId) return;
    const isCurrent = beginVerifiedOperation(personalImportStorageKey(scope));
    if (!isCurrent) return;
    setReminderBusyId(record.id);
    setFormError('');
    try {
      const result = await action(isCurrent);
      if (!isCurrent()) return;
      setReminders((prev) => ({ ...prev, [record.id]: result.entry }));
      const statusNote = reminderStatusCopy(result.entry.status, result.entry.lastError);
      const notificationsOff =
        result.entry.preference.enabled &&
        !result.permission.granted &&
        !result.permission.unsupported &&
        !result.permission.canAskAgain;
      // Never claim scheduled/off success after a failed required transition.
      if (notificationsOff) {
        // OS notifications off: the 提醒 field offers 開啟系統通知設定.
        setNotice('通知已關閉');
      } else if (
        result.entry.status === 'error' ||
        result.entry.status === 'permission_needed' ||
        result.entry.status === 'limit_deferred' ||
        result.entry.status === 'corrupt_blocked'
      ) {
        setNotice(statusNote);
      } else if (
        result.entry.preference.enabled &&
        !result.permission.granted &&
        !result.permission.unsupported
      ) {
        setNotice(statusNote);
      } else {
        setNotice(statusNote);
      }
      await refreshReminders();
    } catch (error) {
      if (!isCurrent()) return;
      setFormError(error instanceof Error ? error.message : '提醒設定沒有完成，行程本身不受影響。');
    } finally {
      if (isCurrent()) setReminderBusyId(null);
    }
  };

  const reminderControls = (record: PersonalImportRecord) => {
    const entry = reminders[record.id];
    const enabled = !!entry?.preference.enabled;
    const busy = reminderBusyId === record.id;
    const failed =
      entry &&
      (entry.status === 'error' ||
        entry.status === 'permission_needed' ||
        entry.status === 'limit_deferred' ||
        entry.status === 'corrupt_blocked');
    const statusError = reminderBlocked || (failed ? reminderStatusCopy(entry.status, entry.lastError) : '');
    const needsRetry =
      entry &&
      (entry.status === 'error' ||
        entry.status === 'permission_needed' ||
        entry.status === 'pending' ||
        entry.status === 'limit_deferred');
    const currentLabel = entry ? reminderOptionLabel(entry.preference) : '不提醒';
    const options: { key: string; label: string; selected: boolean; onPress: () => void }[] = [
      {
        key: 'off',
        label: '不提醒',
        selected: !enabled,
        onPress: () => {
          if (!scope || !enabled) return;
          void applyReminder(record, (isCurrent) =>
            disablePersonalEventReminder(scopedCopy(scope), record, isCurrent),
          );
        },
      },
      ...(record.allDay
        ? [
            {
              key: 'allDay',
              label: ALL_DAY_REMINDER_OPTION,
              selected: enabled,
              onPress: () => {
                if (!scope || enabled) return;
                void applyReminder(record, (isCurrent) =>
                  enableAllDayPersonalEventReminder(scopedCopy(scope), record, isCurrent),
                );
              },
            },
          ]
        : TIMED_LEAD_OPTIONS.map((lead) => ({
            key: String(lead),
            label: timedLeadLabel(lead),
            selected: !!(
              enabled &&
              entry?.preference.enabled &&
              entry.preference.mode === 'timed' &&
              entry.preference.leadMinutes === lead
            ),
            onPress: () => {
              if (!scope) return;
              void applyReminder(record, (isCurrent) =>
                enableTimedPersonalEventReminder(
                  scopedCopy(scope),
                  record,
                  lead as TimedLeadMinutes,
                  isCurrent,
                ),
              );
            },
          }))),
    ];

    return (
      <View style={{ gap: 8 }} accessibilityLabel={`提醒，${currentLabel}`}>
        <Text style={{ ...kitType.small, fontWeight: '500', color: theme.colors.text }}>提醒</Text>
        <View
          accessibilityRole="radiogroup"
          style={{
            borderRadius: kitSize.controlRadius,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: statusError ? theme.colors.danger : theme.colors.border,
            backgroundColor: theme.colors.surface,
            overflow: 'hidden',
          }}
        >
          {options.map((option, index) => (
            <ActionPressable
              key={option.key}
              pressScale={1}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              accessibilityHint="只在這部裝置提醒"
              accessibilityState={{ selected: option.selected, disabled: !canMutate || busy }}
              disabled={!canMutate || busy}
              onPress={option.onPress}
              style={({ pressed }) => ({
                minHeight: kitSize.touch + 4,
                flexDirection: 'row',
                alignItems: 'center',
                paddingHorizontal: 16,
                borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
                borderTopColor: theme.colors.separator,
                backgroundColor: pressed ? theme.colors.surface2 : 'transparent',
                opacity: !canMutate || busy ? 0.6 : 1,
              })}
            >
              <Text style={{ ...kitType.body, flex: 1, color: theme.colors.text }}>{option.label}</Text>
              {option.selected ? (
                <Ionicons name="checkmark" size={20} color={theme.colors.accent} accessible={false} />
              ) : null}
            </ActionPressable>
          ))}
        </View>
        {statusError ? (
          <Text accessibilityRole="alert" style={{ ...kitType.small, color: theme.colors.danger }}>
            {statusError}
          </Text>
        ) : null}
        {reminderBlocked ? (
          <ActionButton
            label="重試提醒同步"
            variant="ghost"
            disabled={!canMutate || busy}
            onPress={() => {
              if (!scope) return;
              const isCurrent = beginVerifiedOperation(personalImportStorageKey(scope));
              if (!isCurrent) return;
              clearPersonalEventReminderRuntimeFailure(scope);
              setReminderBlocked(null);
              void reconcilePersonalEventReminders(scopedCopy(scope), {
                active: isCurrent,
              })
                .then(() => {
                  if (isCurrent()) return refreshReminders();
                })
                .catch((error) => {
                  if (!isCurrent()) return;
                  const message = userFacingReminderFailureMessage(error);
                  publishPersonalEventReminderRuntimeFailure(scope, message);
                  setReminderBlocked(message);
                });
            }}
          />
        ) : null}
        {needsRetry ? (
          <ButtonPair>
            <ActionButton
              label="重試提醒"
              variant="ghost"
              disabled={!canMutate || busy}
              onPress={() => {
                if (!scope) return;
                void applyReminder(record, (isCurrent) =>
                  retryPersonalEventReminder(scopedCopy(scope), record, isCurrent),
                );
              }}
            />
            {Platform.OS !== 'web' ? (
              <ActionButton
                label="開啟系統通知設定"
                variant="ghost"
                disabled={busy}
                onPress={openPersonalReminderSettings}
              />
            ) : null}
          </ButtonPair>
        ) : null}
      </View>
    );
  };

  // Revalidation may hide an idle unsaved campus draft, but never hide an
  // in-flight save or the error/receipt that tells the user what happened.
  if (initialDraft && writesRevoked && !saving && !formError && !notice) {
    return (
      <Screen>
        <Text style={{ ...kitType.body, color: theme.colors.text }}>請回到目前校園的活動頁重新開啟草稿。</Text>
      </Screen>
    );
  }
  if (initialDraft && !scope && !saving && !formError && !notice) {
    return (
      <Screen>
        <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>正在確認帳號與校園…</Text>
      </Screen>
    );
  }

  const editorOpen = mode === 'create' || mode === 'edit';
  const statusLines = (
    <>
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={{ ...kitType.small, fontWeight: '600', color: theme.colors.accent }}>
          {notice}
        </Text>
      ) : null}
      {formError ? (
        <Text accessibilityRole="alert" style={{ ...kitType.small, color: theme.colors.danger }}>
          {formError}
        </Text>
      ) : null}
    </>
  );

  if (editorOpen) {
    const issueFor = (fieldName: string) => {
      const issue = draftIssues.find((item) => item.field === fieldName);
      if (!issue) return undefined;
      return issue.code === 'reversed-event' && fieldName === 'endTime' ? REVERSED_TIME_COPY : issue.message;
    };
    const otherIssues = draftIssues.filter(
      (issue) => !['title', 'date', 'endDate', 'startTime', 'endTime'].includes(String(issue.field)),
    );
    const showEndDate = draft.allDay || multiDay || !!draft.endDate;
    const campusEndMissing = fromCampusEvent && !draft.allDay && !draft.endTime.trim();
    const saveDisabled = !canMutate || draftIssues.length > 0;

    if (confirmDelete && baseline) {
      return (
        <Screen>
          <View style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={{ gap: 20, paddingBottom: 40 }}>
              <PageTitle title="刪除行程" />
              <SummaryCard
                rows={[
                  { label: '行程', value: baseline.title },
                  { label: '時間', value: eventTimeSummary(baseline) },
                ]}
              />
              <ActionButton label="保留行程" variant="secondary" onPress={() => setConfirmDelete(false)} />
              {statusLines}
            </ScrollView>
            <ActionFooter>
              <ActionButton
                label="確認刪除"
                variant="danger"
                loading={saving}
                onPress={confirmRemove}
              />
            </ActionFooter>
          </View>
        </Screen>
      );
    }

    return (
      <Screen>
        <View style={{ flex: 1 }}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 20, paddingBottom: 40 }}
          >
            <PageTitle title={mode === 'create' ? '新增行程' : '編輯行程'} />
            {statusLines}
            <FieldInput
              label="行程名稱"
              accessibilityLabel="行程名稱"
              value={draft.title}
              editable={!saving}
              onChangeText={(title) => setDraft({ ...draft, title })}
              error={issueFor('title')}
            />
            <FieldInput
              label="日期"
              accessibilityLabel="日期"
              accessibilityHint="格式：年-月-日，例如 2026-12-11"
              placeholder="YYYY-MM-DD"
              value={draft.date}
              editable={!saving}
              onChangeText={(date) => setDraft({ ...draft, date })}
              error={issueFor('date')}
            />
            <View
              style={{
                minHeight: kitSize.touch + 8,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text style={{ ...kitType.label, color: theme.colors.text }}>全天</Text>
              <Switch
                accessibilityLabel="全天"
                value={draft.allDay}
                disabled={saving}
                trackColor={{ true: theme.colors.accent }}
                onValueChange={(allDay) =>
                  setDraft({
                    ...draft,
                    allDay,
                    ...(allDay
                      ? { startTime: '', endTime: '' }
                      : { startTime: '09:00', endTime: '10:00' }),
                  })
                }
              />
            </View>
            {!draft.allDay ? (
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ flex: 1 }}>
                  <FieldInput
                    label="開始"
                    accessibilityLabel="開始"
                    accessibilityHint="24 小時制，例如 15:00"
                    placeholder="HH:MM"
                    value={draft.startTime}
                    editable={!saving}
                    onChangeText={(startTime) => setDraft({ ...draft, startTime })}
                    error={issueFor('startTime')}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <FieldInput
                    label="結束"
                    accessibilityLabel="結束"
                    accessibilityHint="24 小時制，例如 16:00"
                    placeholder="HH:MM"
                    value={draft.endTime}
                    editable={!saving}
                    onChangeText={(endTime) => setDraft({ ...draft, endTime })}
                    error={
                      issueFor('endTime') ??
                      (campusEndMissing ? '活動只公布了開始時間，請填寫你預計離開的時間' : undefined)
                    }
                  />
                </View>
              </View>
            ) : null}
            {showEndDate ? (
              <FieldInput
                label="結束日期"
                accessibilityLabel="結束日期"
                accessibilityHint={draft.allDay ? '不含當天，可留空' : '跨日行程才需要填'}
                placeholder="YYYY-MM-DD"
                value={draft.endDate}
                editable={!saving}
                onChangeText={(endDate) => setDraft({ ...draft, endDate })}
                error={issueFor('endDate')}
              />
            ) : (
              <ActionButton
                label="跨日"
                variant="ghost"
                icon="calendar-outline"
                accessibilityHint="加上結束日期"
                disabled={saving}
                onPress={() => setMultiDay(true)}
              />
            )}
            <FieldInput
              label="地點"
              accessibilityLabel="地點"
              value={draft.location}
              editable={!saving}
              onChangeText={(location) => setDraft({ ...draft, location })}
            />
            {otherIssues.map((issue) => (
              <Text
                key={`${issue.code}-${issue.field}`}
                accessibilityRole="alert"
                style={{ ...kitType.small, color: theme.colors.danger }}
              >
                {issue.message}
              </Text>
            ))}
            {verifiedKey && mode === 'edit' && baseline ? reminderControls(baseline) : null}
            {mode === 'edit' ? (
              <ActionButton
                label="刪除行程"
                variant="danger"
                disabled={!canMutate}
                onPress={openRemoveConfirm}
              />
            ) : null}
            {leaveRequest ? (
              <SummaryCard title="保留未儲存的行程" rows={[{ label: '草稿', value: draft.title || '未命名行程' }]}>
                <ButtonPair>
                  <ActionButton label="放棄修改" variant="ghost" onPress={discardAndLeave} />
                  <ActionButton label="繼續編輯" variant="secondary" onPress={() => setLeaveRequest(null)} />
                </ButtonPair>
              </SummaryCard>
            ) : null}
          </ScrollView>
          <ActionFooter>
            <ActionButton
              label="儲存行程"
              loading={saving}
              disabled={saveDisabled}
              onPress={mode === 'create' ? saveCreate : saveEdit}
            />
          </ActionFooter>
        </View>
      </Screen>
    );
  }

  const today = emptyPersonalEventDraft().date;
  const focusDate =
    calendarView === 'day'
      ? selectedDate || today
      : selectedDate || (today.startsWith(month) ? today : '');
  const dayRows = focusDate && load.status === 'ready'
    ? personalEventsOnDate(filterPersonalEvents(load.records, focusDate.slice(0, 7)), focusDate)
    : [];
  const listRows = calendarView === 'list' ? monthEvents : dayRows;
  const showToday = month !== today.slice(0, 7) || (!!selectedDate && selectedDate !== today);
  const monthTitle = `${Number(month.slice(0, 4))} 年 ${Number(month.slice(5, 7))} 月`;
  const selectView = (view: CalendarView) => {
    if (view === 'list') showMonthList();
    else setCalendar((current) => ({ ...current, calendarView: view }));
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 40 }}>
        {stackTitled ? null : <PageTitle title="行事曆" />}
        <CalendarScopeSwitch scope="personal" />
        <SegmentedTabs<CalendarView>
          accessibilityLabel="行事曆檢視"
          tabs={[
            { id: 'month', label: '月份' },
            { id: 'day', label: '今日' },
            { id: 'list', label: '清單' },
          ]}
          selected={calendarView}
          onSelect={selectView}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: kitSize.touch }}>
          <Text
            testID="calendar-month-title"
            accessibilityRole="header"
            style={{ ...kitType.subheading, color: theme.colors.text, flex: 1 }}
          >
            {calendarView === 'day' ? calendarDayLabel(focusDate) : monthTitle}
          </Text>
          {calendarView === 'day' ? null : (
            <>
              <IconAction
                icon="chevron-back"
                label="上一個月"
                onPress={() => changeMonth(shiftCalendarMonth(month, -1))}
              />
              <IconAction
                icon="chevron-forward"
                label="下一個月"
                onPress={() => changeMonth(shiftCalendarMonth(month, 1))}
              />
            </>
          )}
          {showToday ? (
            <TextButton label="回今天" onPress={() => selectDate(today)} />
          ) : null}
          <TextButton
            label="新增"
            accessibilityLabel="新增行程"
            disabled={!canMutate}
            onPress={openCreate}
          />
        </View>
        {!scope ? (
          <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>正在確認帳號…</Text>
        ) : null}
        {load.status === 'loading' && scope ? (
          <StatePanel kind="loading" title="正在讀取行程…" variant="plain" />
        ) : null}
        {load.status === 'error' ? (
          <StatePanel
            kind="error"
            title="行程讀取失敗"
            message={load.message}
            secondaryAction={{ label: '重試讀取', onPress: () => void refresh() }}
          />
        ) : null}
        {statusLines}
        {ready && calendarView === 'month' ? (
          <PersonalMonthCalendar
            key={month}
            records={monthEvents}
            month={month}
            selectedDate={selectedDate}
            today={today}
            onDate={selectDate}
          />
        ) : null}
        {ready && calendarView === 'month' && focusDate ? (
          <SectionHeading title={calendarDayLabel(focusDate)} />
        ) : null}
        {ready && (calendarView !== 'month' || focusDate) && !listRows.length ? (
          <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>
            {calendarView === 'list' ? '這個月沒有行程' : '這一天沒有行程'}
          </Text>
        ) : null}
        {ready ? (
          <View style={{ gap: 12 }}>
            {(calendarView === 'month' && !focusDate ? [] : listRows).map((event) => (
              <TimelineRow
                key={event.id}
                time={calendarView === 'list' ? shortDate(event.date) : eventTimeColumn(event, focusDate)}
                title={event.title}
                meta={eventMeta(event, calendarView === 'list')}
                onPress={ready && !saving ? () => openEdit(event) : undefined}
                accessibilityHint={[
                  personalEventSourceLabel(event),
                  reminders[event.id]
                    ? reminderPreferenceLabel(reminders[event.id]!.preference)
                    : '此裝置提醒：關閉',
                  '點兩下編輯',
                ].join('，')}
              />
            ))}
          </View>
        ) : null}
        <View style={{ gap: 12, paddingTop: 8 }}>
          <ActionButton
            label="從截圖或檔案匯入"
            variant="ghost"
            icon="document-attach-outline"
            onPress={() => {
              safeNavigate(navigation, 'PersonalImport', { kind: 'events' });
            }}
          />
          <ActionButton
            label="匯出所選月份"
            variant="ghost"
            icon="share-outline"
            disabled={!ready}
            onPress={exportCurrentList}
          />
        </View>
      </ScrollView>
    </Screen>
  );
}

type CalendarView = 'month' | 'day' | 'list';

const REVERSED_TIME_COPY = '結束時間須晚於開始時間，跨日行程請填結束日期';
const ALL_DAY_REMINDER_OPTION = `當天 ${String(ALL_DAY_REMINDER_HOUR).padStart(2, '0')}:${String(ALL_DAY_REMINDER_MINUTE).padStart(2, '0')}`;

function timedLeadLabel(lead: number): string {
  if (lead === 0) return '開始時';
  if (lead === 60) return '開始前 1 小時';
  return `開始前 ${lead} 分鐘`;
}

function reminderOptionLabel(preference: PersonalEventReminderEntry['preference']): string {
  if (!preference.enabled) return '不提醒';
  if (preference.mode === 'allDay') return ALL_DAY_REMINDER_OPTION;
  return timedLeadLabel(preference.leadMinutes);
}

function shortDate(date: string | undefined): string {
  if (!date) return '';
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

function minutesOf(time: string | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time || '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Time column: start time, 全天, or 「續」 for a timed event that began on an earlier day. */
function eventTimeColumn(event: PersonalImportRecord, onDate: string): string {
  if (event.allDay) return '全天';
  if (event.date && onDate && event.date < onDate) return '續';
  return event.startTime || '';
}

/** One secondary line: place and duration / range (allowed secondary text). */
function eventMeta(event: PersonalImportRecord, withTime: boolean): string | undefined {
  const parts: string[] = [];
  const multiDay = !!event.endDate && event.endDate !== event.date;
  if (withTime) {
    parts.push(event.allDay ? '全天' : `${event.startTime || ''}–${event.endTime || ''}`);
  }
  if (multiDay) parts.push(`至 ${shortDate(event.endDate)}`);
  if (event.location) parts.push(event.location);
  if (!withTime && !event.allDay && !multiDay) {
    const start = minutesOf(event.startTime);
    const end = minutesOf(event.endTime);
    if (start !== null && end !== null && end > start) parts.push(`${end - start} 分鐘`);
  }
  return parts.length ? parts.join('・') : undefined;
}

function eventTimeSummary(event: PersonalImportRecord): string {
  const date = event.date ? `${shortDate(event.date)}` : '';
  const end = event.endDate && event.endDate !== event.date ? ` 至 ${shortDate(event.endDate)}` : '';
  if (event.allDay) return `${date}${end} 全天`;
  return `${date} ${event.startTime || ''}–${event.endTime || ''}${end}`.trim();
}

function IconAction({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  return (
    <ActionPressable
      pressScale={1}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ width: kitSize.touch, height: kitSize.touch, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name={icon} size={22} color={theme.colors.text} accessible={false} />
    </ActionPressable>
  );
}

function TextButton({
  label,
  onPress,
  disabled = false,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <ActionPressable
      pressScale={1}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: kitSize.touch,
        minWidth: kitSize.touch,
        paddingHorizontal: 8,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ ...kitType.small, fontWeight: '600', color: theme.colors.accent }}>{label}</Text>
    </ActionPressable>
  );
}


function scopedCopy(scope: { owner: string; schoolId: string }) {
  return { owner: scope.owner, schoolId: scope.schoolId };
}
