import {
  parseCourseworkWorkloadRequest,
  parseCourseworkWorkloadResult,
  type CourseworkWorkloadRequest,
  type CourseworkWorkloadResult,
} from '@campus/shared/src/courseworkWorkload';
import { parseAssistantCalendarEvent } from '@campus/shared/src/assistantExecution';
import { readTodayAgentFollowups } from '@/lib/todayAgentFollowups';
import { captureTronClassSnapshotGuard } from '@/lib/tronClassSnapshotContinuity';
import { withAssistantRequestDeadline } from './assistant/execution';
import type { V2Card } from './assistant/types';

export type StudyWorkloadScope = { context: string; accountId: string; schoolId: string };
export type StudyWorkloadPreview = {
  workload: CourseworkWorkloadResult;
  cards: V2Card[];
  expiresAt: number | null;
  answer: string;
};

const invalid = (): never => {
  throw new Error('安排結果無法核對，請重新安排。');
};
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
};

export function parseStudyWorkloadPreview(
  raw: unknown,
  scope: StudyWorkloadScope,
  request: CourseworkWorkloadRequest,
  conversationId: string,
  now = Date.now(),
): StudyWorkloadPreview {
  const value = record(raw);
  if (
    value.version !== 2 ||
    value.dataRead !== true ||
    value.modelCalls !== 0 ||
    value.simulation === true ||
    typeof value.answer !== 'string' ||
    value.answer.length > 12000 ||
    !Array.isArray(value.cards) ||
    value.cards.length > 12
  )
    return invalid();
  const cards: V2Card[] = value.cards.map((rawCard) => {
    const card = record(rawCard);
    if (
      card.tool !== 'propose_personal_event' ||
      card.schoolId !== scope.schoolId ||
      card.coursework !== true ||
      typeof card.token !== 'string' ||
      !/^[A-Za-z0-9_.-]{1,4096}$/.test(card.token) ||
      typeof card.mutationId !== 'string' ||
      !/^av2_[a-f0-9]{32}$/.test(card.mutationId) ||
      typeof card.destination !== 'string' ||
      !card.destination ||
      card.destination.length > 300
    )
      return invalid();
    return {
      tool: card.tool,
      args: { ...parseAssistantCalendarEvent(card.args) },
      token: card.token,
      mutationId: card.mutationId,
      schoolId: scope.schoolId,
      destination: card.destination,
      coursework: true,
      conversationId,
    };
  });
  if (new Set(cards.map((card) => card.mutationId)).size !== cards.length) return invalid();
  const expiresAt = value.expiresAt;
  if (
    cards.length &&
    (!Number.isSafeInteger(expiresAt) ||
      Number(expiresAt) <= now + 15000 ||
      Number(expiresAt) > now + 300000 + 10000)
  )
    return invalid();
  const workload = parseCourseworkWorkloadResult(value.workload, {
    schoolId: scope.schoolId,
    request,
    cards,
  });
  return {
    workload,
    cards,
    expiresAt: cards.length ? Number(expiresAt) : null,
    answer: value.answer,
  };
}

/** Existing proofs are read hints; the server authenticates their source and ledger before crediting time. */
export async function requestStudyWorkload(
  scope: StudyWorkloadScope,
  rawRequest: CourseworkWorkloadRequest,
  parentSignal: AbortSignal,
): Promise<StudyWorkloadPreview> {
  const selected = parseCourseworkWorkloadRequest(rawRequest);
  const hasSchoolTasks = selected.tasks.some(task => task.source === 'tronclass');
  if (hasSchoolTasks && scope.schoolId !== 'pu') return invalid();
  const schoolCurrent = hasSchoolTasks ? captureTronClassSnapshotGuard({ kind: 'platform',
    accountId: scope.accountId, context: scope.context, schoolId: 'pu' }) : () => true;
  const trackingScope = { owner: 'platform:' + scope.accountId, schoolId: scope.schoolId };
  const followups = readTodayAgentFollowups(trackingScope);
  const trackingSnapshot = JSON.stringify(followups);
  const requireCurrentTracking = () => {
    if (!schoolCurrent()) throw new Error('校方連接已變更，請重新讀取作業後再安排。');
    if (JSON.stringify(readTodayAgentFollowups(trackingScope)) !== trackingSnapshot)
      throw new Error('安排追蹤紀錄已變更，請重新預覽安排。');
  };
  const existingPlans = followups
    .map(entry => ({ issuedContext: entry.issuedContext, conversationId: entry.conversationId,
      token: entry.card.token, args: entry.card.args }));
  const workload = parseCourseworkWorkloadRequest({ ...selected, existingPlans });
  return withAssistantRequestDeadline(parentSignal, 35000, async (signal) => {
    async function send(input: Record<string, unknown>): Promise<unknown> {
      signal.throwIfAborted();
      requireCurrentTracking();
      const body = JSON.stringify({ schoolId: scope.schoolId, workload, ...input });
      if (new TextEncoder().encode(body).length > 64 * 1024)
        throw new Error('這次安排的追蹤紀錄超過可核對範圍，請先更新既有安排狀態後重試。');
      const response = await fetch('/api/nuni/assistant/workload', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal,
        headers: { 'Content-Type': 'application/json', 'X-Campus-Session': scope.context },
        body,
      });
      signal.throwIfAborted();
      if (!response.ok) {
        throw new Error(
          response.status === 401
            ? '登入狀態已變更，請重新登入。'
            : response.status === 403
              ? '目前無法核對課程或助理權限，請先確認權限設定。'
              : response.status === 429
                ? '安排要求較多，請稍後再試。'
                : response.status === 409
                  ? '課務或行程已變更，請更新資料後再安排。'
                  : '目前無法產生安排，請稍後重試。',
        );
      }
      try {
        const raw: unknown = await response.json();
        signal.throwIfAborted();
        return raw;
      } catch {
        signal.throwIfAborted();
        return invalid();
      }
    }
    const bootstrap = record(await send({ conversationId: crypto.randomUUID() }));
    if (
      bootstrap.bootstrap !== true ||
      typeof bootstrap.conversationId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(bootstrap.conversationId) ||
      typeof bootstrap.routeToken !== 'string' ||
      !/^[A-Za-z0-9_.-]{1,2048}$/.test(bootstrap.routeToken)
    )
      return invalid();
    const result = await send({
      conversationId: bootstrap.conversationId,
      routeToken: bootstrap.routeToken,
    });
    signal.throwIfAborted();
    requireCurrentTracking();
    return parseStudyWorkloadPreview(result, scope, workload, bootstrap.conversationId);
  });
}
