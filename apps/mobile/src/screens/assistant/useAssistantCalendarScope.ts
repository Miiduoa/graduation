import { useMemo, useRef } from 'react';
import {
  assistantCalendarOwner,
  type AssistantCalendarContext,
} from '../../services/assistantCalendarExecution';
import { useAuth } from '../../state/auth';
import { useOptionalNuniSession } from '../../state/nuniSession';
import { useSchool } from '../../state/school';

/**
 * The calendar scope the 問 nuni conversation uses in the school shell, for the
 * task log (M19) and result (M18) screens. A nuni platform session has no school
 * calendar here, the same as in the conversation itself.
 */
export function useAssistantCalendarScope(): {
  context: AssistantCalendarContext;
  owner: string | null;
  resolving: boolean;
} {
  const { user, loading } = useAuth();
  const platform = useOptionalNuniSession();
  const { school, selection, selectionReady } = useSchool();
  const schoolId =
    selectionReady === false ? '' : selection ? (selection.schoolId ?? '') : school.id;
  const resolving =
    selectionReady === false || loading || !!platform?.loading || !!platform?.pendingLogout;
  const uid =
    resolving || platform?.error || platform?.session ? '' : (user?.uid ?? '');
  const scope = `${uid}|${schoolId}`;
  const active = useRef(scope);
  active.current = scope;
  const context = useMemo<AssistantCalendarContext>(
    () => ({ uid, schoolId, isCurrent: () => active.current === scope }),
    [uid, schoolId, scope],
  );
  return { context, owner: assistantCalendarOwner(context), resolving };
}
