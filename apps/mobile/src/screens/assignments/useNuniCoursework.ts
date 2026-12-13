import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createNuniClasses, NuniError } from '@campus/shared/src/nuni';
import { loadNuniStudyAgenda, type NuniStudyAgenda } from '@campus/shared/src/nuniStudyAgenda';
import { useOptionalNuniSession } from '../../state/nuniSession';
import { assignmentRequest } from '../nuni/assignmentFileSubmit';

export type NuniCourseworkState =
  | { status: 'signed-out' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; agenda: NuniStudyAgenda };

function readError(error: unknown): string {
  if (error instanceof NuniError && (error.status === 401 || error.code === 'SESSION_CHANGED')) {
    return '登入已過期，請重新登入';
  }
  if (error instanceof NuniError && error.status === 403) return '沒有讀取權限';
  return '請檢查網路後重新讀取';
}

/**
 * Course work of the signed-in nuni student (assignments and quizzes of active
 * student courses). Each read is fenced so a stale account never shows its rows.
 */
export function useNuniCoursework() {
  const session = useOptionalNuniSession();
  const accountId = session?.session?.platformAccountId ?? '';
  const context = session?.session?.context;
  const ready = !!session?.session && !session.loading && !session.pendingLogout;
  const classes = useMemo(() => {
    if (!session?.session || !context) return null;
    const { request, bffRequest } = session;
    return createNuniClasses(
      (path, input, query) => {
        const send = assignmentRequest(path, input, request, bffRequest);
        return query ? send(path, context, input, undefined, query) : send(path, context, input);
      },
      accountId,
    );
  }, [session, context, accountId]);
  const [state, setState] = useState<NuniCourseworkState>({ status: 'loading' });
  const generation = useRef(0);

  const load = useCallback(async () => {
    const request = ++generation.current;
    if (!classes || !ready) {
      setState(session?.loading ? { status: 'loading' } : { status: 'signed-out' });
      return;
    }
    setState({ status: 'loading' });
    try {
      const agenda = await loadNuniStudyAgenda(classes, undefined, {
        cancelled: () => generation.current !== request,
      });
      if (agenda === 'cancelled' || generation.current !== request) return;
      setState({ status: 'ready', agenda });
    } catch (error) {
      if (generation.current === request) setState({ status: 'error', message: readError(error) });
    }
  }, [classes, ready, session?.loading]);

  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);

  return { state, reload: load, accountId };
}
