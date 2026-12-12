import AsyncStorage from '@react-native-async-storage/async-storage';
import { NuniError } from '@campus/shared/src/nuni';
import { parseAssistantCalendarEvent, parseAssistantCalendarExecutionResult,
  type AssistantCalendarEvent, type AssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import { parseAssistantCalendarIntent } from '@campus/shared/src/assistantCalendarIntent';
import { ASSISTANT_ASSIGNMENT_SUBMISSION_MESSAGES, parseAssistantAssignmentSubmissionArgs, parseAssistantAssignmentSubmissionResult,
  parseAssistantAssignmentSubmissionTask, type AssistantAssignmentSubmissionArgs,
  type AssistantAssignmentSubmissionTask, type AssistantAssignmentSubmissionReceipt } from '@campus/shared/src/assistantAssignmentSubmission';
import type { AssistantRoleProfileId } from '@campus/shared/src/assistantRoleProfiles';
import { parseAssistantAssignmentTargetRead, type AssistantAssignmentTargetRead } from '@campus/shared/src/assistantAssignmentTargets';
import { assertNativeAssistantCalendarReady, mirrorNativeAssistantCalendarReceipt, readNativeAssistantCalendarReceipt } from './nativeAssistantCalendarReceipt';
import { notifyNuniAssignmentChanged } from './nuniAssignmentChanges';
import type { TimedLeadMinutes } from './personalEventReminderModel';
import type { NativeAssistantReminder } from './nativeAssistantReminder';

export type NativeAssistantAccess = {
  accountId: string; schoolId: string; context: string; isCurrent(): boolean;
  bffRequest(path: string, context: string, input?: Record<string, unknown>, method?: 'PUT',
    query?: Record<string, string>, signal?: AbortSignal): Promise<unknown>;
};
export type NativeAssistantCard = {
  tool: 'propose_personal_event' | 'propose_assignment_submission' | 'propose_open_page' | 'propose_food_order';
  args: Record<string, unknown>; token: string; mutationId: string; schoolId: string;
  destination: string; conversationId: string;
};
export type NativeAssistantReply = { answer: string; cards: NativeAssistantCard[]; dataRead: boolean;
  tasks?: NativeAssistantTask[]; blockedReason?: string; executionFollowup?: true };
export type NativeAssignmentDraft = { read: AssistantAssignmentTargetRead; body: string };
export type NativeAssistantTask = { card: NativeAssistantCard; reminder?: NativeAssistantReminder } & (
  | { state: 'review' | 'executing' | 'checking' | 'unknown' | 'blocked' | 'absent' | 'conflict' | 'revoked'; message?: string }
  | { state: 'verified'; receipt: AssistantCalendarReceipt; local: 'ready' | 'unavailable'; message?: string }
  | { state: 'submitted'; receipt: AssistantAssignmentSubmissionReceipt; message?: string }
);
type ReminderAuthorization = { leadMinutes: TimedLeadMinutes; authorized: true; completed?: boolean;
  settled?: NativeAssistantReminder['settled'] };
type JournalEntry = { card: NativeAssistantCard; terminal: boolean; verified?: boolean; reminder?: ReminderAuthorization };
const stores = new Map<string, Promise<unknown>>();
const operations = new Map<string, Promise<NativeAssistantTask>>();
const keyFor = (access: Pick<NativeAssistantAccess, 'accountId' | 'schoolId'>) =>
  `campus.native-assistant.v2:${encodeURIComponent(access.accountId)}:${encodeURIComponent(access.schoolId)}`;
function invalid(): never { throw new NuniError(502, 'INVALID_RESPONSE'); }
function record(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid();
  const prototype = Object.getPrototypeOf(raw);
  if (prototype !== null && prototype !== Object.prototype) return invalid();
  const result: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(raw)) {
    if (typeof key !== 'string') return invalid();
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) return invalid();
    result[key] = descriptor.value;
  }
  return result;
}
function identifier(raw: unknown): string {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(raw)) return invalid();
  return raw;
}
function string(raw: unknown, max: number, empty = false): string {
  if (typeof raw !== 'string' || raw.length > max || (!empty && !raw.trim())) return invalid();
  return raw;
}
function reminderAuthorization(raw: unknown, card: NativeAssistantCard): ReminderAuthorization {
  const value = record(raw);
  if (Object.keys(value).some(key => !['leadMinutes', 'authorized', 'completed', 'settled'].includes(key)) ||
      value.authorized !== true || (value.completed !== undefined && typeof value.completed !== 'boolean') || ![0, 10, 30, 60].includes(value.leadMinutes as number) ||
      (value.settled !== undefined && (value.settled !== 'elapsed' && value.settled !== 'changed' || value.completed === true)) ||
      card.tool !== 'propose_personal_event' || card.args.allDay !== false) return invalid();
  return { leadMinutes: value.leadMinutes as TimedLeadMinutes, authorized: true,
    ...(value.completed !== undefined ? { completed: value.completed as boolean } : {}),
    ...(value.settled !== undefined ? { settled: value.settled as NativeAssistantReminder['settled'] } : {}) };
}
export function parseNativeAssistantCard(raw: unknown, schoolId: string, conversationId: string): NativeAssistantCard {
  const value = record(raw), tool = value.tool;
  if (!['propose_personal_event', 'propose_assignment_submission', 'propose_open_page', 'propose_food_order'].includes(String(tool)) ||
      value.schoolId !== schoolId || !/^av2_[a-f0-9]{32}$/.test(String(value.mutationId))) return invalid();
  const token = string(value.token, 4096);
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return invalid();
  const args = tool === 'propose_personal_event' ? parseAssistantCalendarEvent(value.args)
    : tool === 'propose_assignment_submission' ? parseAssistantAssignmentSubmissionArgs(value.args) : record(value.args);
  if (JSON.stringify(args).length > 32000) return invalid();
  return Object.freeze({ tool: tool as NativeAssistantCard['tool'], args: Object.freeze(args) as Record<string, unknown>, token,
    mutationId: value.mutationId as string, schoolId, destination: string(value.destination, 500), conversationId: identifier(conversationId) });
}
function parseReply(raw: unknown, schoolId: string, conversationId: string): NativeAssistantReply {
  const value = record(raw);
  if (value.simulation === true || !Array.isArray(value.cards) || value.cards.length > 12) return invalid();
  const cards = value.cards.map(card => parseNativeAssistantCard(card, schoolId, conversationId));
  if (new Set(cards.map(card => card.mutationId)).size !== cards.length) return invalid();
  return { answer: string(value.answer, 12000, true), cards, dataRead: value.dataRead === true };
}
function sameWriteTarget(first: NativeAssistantCard, second: NativeAssistantCard): boolean {
  if (first.tool !== second.tool) return false;
  if (first.tool === 'propose_assignment_submission') return first.args.workspaceId === second.args.workspaceId &&
    first.args.assignmentId === second.args.assignmentId;
  return first.tool === 'propose_personal_event' && ['date', 'endDate', 'allDay', 'startTime', 'endTime']
    .every(key => first.args[key] === second.args[key]);
}
function serial<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = stores.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(work);
  stores.set(key, next);
  void next.finally(() => { if (stores.get(key) === next) stores.delete(key); }).catch(() => undefined);
  return next;
}
async function readJournal(access: NativeAssistantAccess): Promise<JournalEntry[]> {
  const raw = await AsyncStorage.getItem(keyFor(access));
  if (!raw) return [];
  if (raw.length > 1_000_000) return invalid();
  const value = record(JSON.parse(raw));
  if (value.version !== 1 || value.accountId !== access.accountId || value.schoolId !== access.schoolId ||
      !Array.isArray(value.entries) || value.entries.length > 64) return invalid();
  return value.entries.map(entry => {
    const row = record(entry), card = record(row.card);
    if (typeof row.terminal !== 'boolean' || (row.verified !== undefined && typeof row.verified !== 'boolean') ||
        (row.verified === true && row.terminal !== true)) return invalid();
    const parsed = parseNativeAssistantCard(card, access.schoolId, identifier(card.conversationId));
    return { card: parsed, terminal: row.terminal,
      ...(row.verified === true ? { verified: true } : {}),
      ...(row.reminder === undefined ? {} : { reminder: reminderAuthorization(row.reminder, parsed) }) };
  });
}
async function saveEntry(access: NativeAssistantAccess, card: NativeAssistantCard, terminal: boolean, verified = false,
  requireUniqueTarget = false, reminder?: ReminderAuthorization): Promise<boolean> {
  return serial(keyFor(access), async () => {
    if (!access.isCurrent()) throw new NuniError(409, 'SESSION_CHANGED');
    const entries = await readJournal(access), existing = entries.find(entry => entry.card.mutationId === card.mutationId);
    if (existing && JSON.stringify(existing.card) !== JSON.stringify(card)) return invalid();
    if (existing?.reminder && reminder && existing.reminder.leadMinutes !== reminder.leadMinutes) return invalid();
    if (requireUniqueTarget && entries.some(entry => !entry.terminal && entry.card.mutationId !== card.mutationId &&
        sameWriteTarget(entry.card, card))) throw new Error('相同要求的先前操作尚未核對，請先查閱原操作。');
    if (existing) { existing.terminal = terminal; existing.verified = verified;
      if (reminder) existing.reminder = reminder; }
    else {
      while (entries.length >= 64) {
        const removable = entries.findIndex(entry => entry.terminal && (!entry.verified || !entry.reminder ||
          entry.reminder.completed || entry.reminder.settled !== undefined));
        if (removable < 0) throw new Error('先前的操作尚未核對，請先處理原操作。');
        entries.splice(removable, 1);
      }
      entries.push({ card, terminal, verified, ...(reminder ? { reminder } : {}) });
    }
    if (!access.isCurrent()) throw new NuniError(409, 'SESSION_CHANGED');
    const serialized = JSON.stringify({ version: 1, accountId: access.accountId, schoolId: access.schoolId, entries });
    if (serialized.length > 1_000_000) throw new Error('操作紀錄已達保存上限。');
    await AsyncStorage.setItem(keyFor(access), serialized);
    if (await AsyncStorage.getItem(keyFor(access)) !== serialized) throw new Error('操作紀錄尚未完整保存。');
    if (!access.isCurrent()) throw new NuniError(409, 'SESSION_CHANGED');
    return !existing;
  });
}

export function createNativeAssistantV2(access: NativeAssistantAccess) {
  let conversationId = `native-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  let routeToken: string | undefined;
  let disposed = false;
  let previewPending = false;
  const lifetime = new AbortController(), issued = new Map<string, NativeAssistantCard>();
  const reminderIntents = new Map<string, ReminderAuthorization>();
  const scope = { owner: `nuni:${access.accountId}`, schoolId: access.schoolId };
  const current = () => !disposed && !lifetime.signal.aborted && access.isCurrent();
  const check = (signal?: AbortSignal) => {
    if (!current()) throw new NuniError(409, 'SESSION_CHANGED');
    if (signal?.aborted) throw new NuniError(499, 'REQUEST_CANCELLED');
  };
  const guarded = { ...access, isCurrent: current };
  async function send(action: string, input?: Record<string, unknown>, signal?: AbortSignal) {
    check(signal);
    const controller = new AbortController(), cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    lifetime.signal.addEventListener('abort', cancel, { once: true });
    try {
      const raw = await access.bffRequest(`assistant-native/${action}`, access.context,
        input ? { schoolId: access.schoolId, conversationId, ...input } : undefined,
        undefined, undefined, controller.signal);
      check(signal);
      return raw;
    } finally {
      signal?.removeEventListener('abort', cancel); lifetime.signal.removeEventListener('abort', cancel);
    }
  }
  async function preview(action: 'ask' | 'assignment-preview', input: Record<string, unknown>, signal?: AbortSignal,
    reminder?: { leadMinutes: TimedLeadMinutes; event: AssistantCalendarEvent }) {
    check(signal);
    if (previewPending) throw new Error('請先完成或取消目前的查詢。');
    previewPending = true;
    try {
    const pending = (await readJournal(access)).filter(entry => !entry.terminal);
    check(signal);
    if (action === 'assignment-preview' && [...pending.map(entry => entry.card), ...issued.values()].some(card =>
        card.tool === 'propose_assignment_submission' &&
        card.args.workspaceId === (input.task as AssistantAssignmentSubmissionTask).workspaceId &&
        card.args.assignmentId === (input.task as AssistantAssignmentSubmissionTask).assignmentId))
      throw new Error('這份作業的先前操作尚未核對，請先查閱原操作的結果。');
    let raw = record(await send(action, { ...input, ...(routeToken ? { routeToken } : {}) }, signal));
    if (raw.bootstrap === true) {
      conversationId = identifier(raw.conversationId);
      routeToken = string(raw.routeToken, 2048);
      raw = record(await send(action, { ...input, routeToken }, signal));
    }
    check(signal);
    if (raw.bootstrap === true) return invalid();
    const reply = parseReply(raw, access.schoolId, conversationId);
    if (reminder && (reply.cards.length !== 1 || reply.cards[0].tool !== 'propose_personal_event' ||
        JSON.stringify(parseAssistantCalendarEvent(reply.cards[0].args)) !== JSON.stringify(reminder.event)))
      throw new Error('回覆中的行程與這次提醒要求不一致，請重新提供日期、時間與行程名稱。');
    if (action === 'assignment-preview') {
      const expected = input.task as AssistantAssignmentSubmissionTask;
      if (reply.cards.length !== 1 || reply.cards[0].tool !== 'propose_assignment_submission' ||
          ['workspaceId', 'assignmentId', 'body'].some(key =>
            reply.cards[0].args[key] !== expected[key as keyof AssistantAssignmentSubmissionTask])) return invalid();
    }
    const safeCards = reply.cards.filter(card => !pending.some(entry => sameWriteTarget(entry.card, card)) &&
      !issued.has(card.mutationId) && ![...issued.values()].some(previous => sameWriteTarget(previous, card)));
    if (safeCards.length !== reply.cards.length) {
      reply.cards = safeCards;
      reply.blockedReason = '這項要求的先前操作尚未核對，請先查閱原操作；沒有再次建立相同的寫入提議。';
    }
    reply.cards.forEach(card => {
      if (card.tool === 'propose_personal_event' || card.tool === 'propose_assignment_submission')
        issued.set(card.mutationId, card);
    });
    reply.tasks = reply.cards.map(card => {
      if (!reminder) return { card, state: 'review' };
      reminderIntents.set(card.mutationId, { leadMinutes: reminder.leadMinutes, authorized: true });
      return { card, state: 'review', reminder: { leadMinutes: reminder.leadMinutes, status: 'review' } };
    });
    return reply;
    } finally { previewPending = false; }
  }
  async function outcome(card: NativeAssistantCard, raw: unknown, allowMirror: boolean): Promise<NativeAssistantTask> {
    if (card.tool === 'propose_personal_event') {
      const result = parseAssistantCalendarExecutionResult(raw, { schoolId: access.schoolId,
        mutationId: card.mutationId, event: card.args, storage: 'synced' });
      if (result.status === 'verified') {
        let message: string | undefined;
        try { await (allowMirror ? mirrorNativeAssistantCalendarReceipt : readNativeAssistantCalendarReceipt)(result, scope, current); }
        catch (error) { message = error instanceof Error ? error.message : '手機尚未更新，請重新核對。'; }
        check();
        return { card, state: 'verified', receipt: result, local: message ? 'unavailable' : 'ready', ...(message ? { message } : {}) };
      }
      return { card, state: result.status, message: result.status === 'revoked' ? '已取消這筆提議。'
        : result.status === 'conflict' ? '目前紀錄與原提議不同，請核對原行程。' : '尚未讀到這筆行程；原操作保留，沒有再次送出。' };
    }
    if (card.tool === 'propose_assignment_submission') {
      const result = parseAssistantAssignmentSubmissionResult(raw, { schoolId: access.schoolId, mutationId: card.mutationId,
        platformAccountId: access.accountId, args: card.args as AssistantAssignmentSubmissionArgs });
      if (result.status === 'verified') {
        check();
        notifyNuniAssignmentChanged({ accountId: access.accountId, context: access.context,
          workspaceId: result.workspaceId, assignmentId: result.assignmentId, submitted: true });
      }
      return result.status === 'verified' ? { card, state: 'submitted', receipt: result }
        : { card, state: result.status, message: result.status === 'revoked' ? '已取消這筆繳交提議。'
          : result.status === 'conflict' ? '目前繳交內容與原提議不同，請核對作業紀錄。' : '尚未讀到相同的繳交紀錄；沒有再次送出。' };
    }
    throw new Error('請在對應功能頁繼續這項操作。');
  }
  return {
    scope: { accountId: access.accountId, schoolId: access.schoolId },
    isCurrent: current,
    isIssued: (card: NativeAssistantCard) => current() && issued.get(card.mutationId) === card,
    dispose() { disposed = true; lifetime.abort(); issued.clear(); reminderIntents.clear(); },
    async capability(signal?: AbortSignal) {
      const value = record(await send('capability', undefined, signal));
      if (value.enabled !== true || value.version !== 2 || typeof value.ready !== 'boolean' || typeof value.writesEnabled !== 'boolean') return invalid();
      return { ready: value.ready, writesEnabled: value.writesEnabled };
    },
    ask(question: string, options: { consent: boolean; taskProfile: AssistantRoleProfileId;
      history: { role: 'user' | 'assistant'; content: string }[]; signal?: AbortSignal; reminderLeadMinutes?: TimedLeadMinutes }) {
      if (options.consent !== true) throw new NuniError(422, 'CONSENT_REQUIRED');
      if (!question.trim() || question.length > 1000) throw new NuniError(422, 'INVALID_INPUT');
      const history = options.history.slice(-6).map(item => ({ role: item.role, content: item.content.trim().slice(0, 400) }))
        .filter(item => item.content);
      const intent = options.reminderLeadMinutes === undefined ? null : parseAssistantCalendarIntent(question);
      if (options.reminderLeadMinutes !== undefined && (!intent || intent.kind !== 'draft' ||
          ![0, 10, 30, 60].includes(options.reminderLeadMinutes))) throw new NuniError(422, 'INVALID_INPUT');
      return preview('ask', { question, consent: true, history, taskProfile: options.taskProfile }, options.signal,
        intent?.kind === 'draft' ? { event: intent.event, leadMinutes: options.reminderLeadMinutes! } : undefined);
    },
    previewAssignment(raw: AssistantAssignmentSubmissionTask, signal?: AbortSignal) {
      return preview('assignment-preview', { task: parseAssistantAssignmentSubmissionTask(raw) }, signal);
    },
    async assignmentTargets(signal?: AbortSignal) {
      return parseAssistantAssignmentTargetRead(await send('assignment-targets', {}, signal), {
        schoolId: access.schoolId, accountId: access.accountId,
      });
    },
    async restore(): Promise<NativeAssistantTask[]> {
      check();
      const entries = await readJournal(access); check();
      return entries.filter(entry => !entry.terminal || entry.verified).map(({ card, verified, reminder }) => ({ card, state: 'unknown',
        ...(reminder ? { reminder: { leadMinutes: reminder.leadMinutes, status: 'unknown' as const } } : {}),
        message: verified ? '先前已有成功回執，請重新核對目前紀錄。' : '先前操作尚未核對，請查核原操作的結果。' }));
    },
    async perform(action: 'confirm' | 'cancel' | 'reconcile' | 'continue', card: NativeAssistantCard, signal?: AbortSignal): Promise<NativeAssistantTask> {
      check(signal);
      if (card.schoolId !== access.schoolId || !['propose_personal_event', 'propose_assignment_submission'].includes(card.tool)) return invalid();
      const key = keyFor(access) + ':' + encodeURIComponent(access.context) + ':' + card.mutationId;
      if (operations.has(key)) return operations.get(key)!;
      const task = (async (): Promise<NativeAssistantTask> => {
        let chosen = action === 'continue' ? 'reconcile' : action;
        const existing = (await readJournal(access)).find(entry => entry.card.mutationId === card.mutationId);
        let reminder = existing?.reminder;
        let executeReminder = action === 'continue' && !!reminder;
        check(signal);
        if (existing && reminder && (reminder.completed || reminder.settled)) {
          // Protect the operation until both parts of this new check finish.
          // A failed network/OS read cannot retain an older eviction receipt.
          reminder = { leadMinutes: reminder.leadMinutes, authorized: true, completed: false };
          await saveEntry(guarded, card, existing.terminal, existing.verified, false, reminder);
        }
        if (chosen === 'confirm') {
          if (issued.get(card.mutationId) !== card) chosen = 'reconcile';
          else {
            if (card.tool === 'propose_personal_event') {
              try { await assertNativeAssistantCalendarReady(card.args, scope, current); }
              catch (error) { return { card, state: 'blocked', message: error instanceof Error ? error.message : '請核對手機行事曆。' }; }
            }
            reminder = reminderIntents.get(card.mutationId);
            if (!(await saveEntry(guarded, card, false, false, true, reminder))) chosen = 'reconcile';
            else executeReminder = !!reminder;
            issued.delete(card.mutationId); reminderIntents.delete(card.mutationId);
          }
        } else if (chosen === 'cancel') {
          if (issued.get(card.mutationId) !== card) chosen = 'reconcile';
          else {
            await saveEntry(guarded, card, false);
            issued.delete(card.mutationId); reminderIntents.delete(card.mutationId);
          }
        }
        check(signal);
        let observed: NativeAssistantTask | undefined;
        try {
          const raw = await send(chosen, { conversationId: card.conversationId, token: card.token, args: card.args }, signal);
          const result = await outcome(card, raw, chosen === 'confirm' || action === 'continue'); check(signal);
          observed = result;
          const terminal = ['verified', 'submitted', 'revoked'].includes(result.state);
          await saveEntry(guarded, card, terminal, result.state === 'verified' || result.state === 'submitted');
          check(signal);
          if (reminder) {
            result.reminder = result.state === 'verified' && result.local === 'ready'
              ? await (require('./nativeAssistantReminder') as typeof import('./nativeAssistantReminder')).nativeAssistantReminderOutcome(
                result.receipt, scope, reminder.leadMinutes, () => current() && !signal?.aborted, executeReminder)
              : { leadMinutes: reminder.leadMinutes, status: 'blocked' };
            check(signal);
            if (result.state === 'verified') await saveEntry(guarded, card, true, true, false,
              { leadMinutes: reminder.leadMinutes, authorized: true, completed: result.reminder.status === 'scheduled',
                ...(result.reminder.settled ? { settled: result.reminder.settled } : {}) });
          }
          return result;
        } catch (error) {
          check(signal);
          if (observed?.state === 'verified' || observed?.state === 'submitted') return {
            ...observed, message: '已核對雲端結果；此裝置的後續紀錄尚未完整保存，請重新核對。',
            ...(reminder && !observed.reminder ? { reminder: { leadMinutes: reminder.leadMinutes, status: 'unknown' as const } } : {}),
          };
          return { card, state: 'unknown', ...(reminder ? { reminder: { leadMinutes: reminder.leadMinutes, status: 'blocked' as const } } : {}),
            message: error instanceof NuniError && error.code === 'ASSISTANT_PERMISSION_DENIED'
            ? '這項助理操作權限尚未開啟。請到助理權限設定確認，再重新核對這筆操作。'
            : error instanceof NuniError && Object.hasOwn(ASSISTANT_ASSIGNMENT_SUBMISSION_MESSAGES, error.code)
              ? ASSISTANT_ASSIGNMENT_SUBMISSION_MESSAGES[error.code]
            : error instanceof NuniError && error.code === 'CONFIRMATION_INVALID'
              ? '原操作的登入憑證已無法核對。請查看正式紀錄；這筆操作仍保留為未確認。'
              : '尚未確認原操作的結果。請重新核對；不會再次送出。' };
        }
      })();
      operations.set(key, task);
      try { return await task; } finally { if (operations.get(key) === task) operations.delete(key); }
    },
  };
}
export type NativeAssistantV2Client = ReturnType<typeof createNativeAssistantV2>;

export function nativeAssistantReplyTasks(reply: NativeAssistantReply): NativeAssistantTask[] {
  return reply.tasks ?? reply.cards.map(card => ({ card, state: 'review' }));
}

export function updateNativeAssistantTask(reply: NativeAssistantReply, task: NativeAssistantTask): NativeAssistantReply {
  const same = (card: NativeAssistantCard) => card.mutationId === task.card.mutationId && card.token === task.card.token &&
    card.conversationId === task.card.conversationId && card.schoolId === task.card.schoolId;
  if (!reply.cards.some(same)) return reply;
  const tasks = nativeAssistantReplyTasks(reply).map(item => same(item.card) ? task : item);
  return { ...reply, tasks, ...(reply.executionFollowup && tasks.length === 1 ? { answer: nativeAssistantTaskSummary(tasks[0]) } : {}) };
}

export function nativeAssistantTaskSummary(task: NativeAssistantTask): string {
  if (task.state === 'verified') return task.reminder
    ? `已核對雲端行程。${(require('./nativeAssistantReminder') as typeof import('./nativeAssistantReminder')).nativeAssistantReminderCopy(task.reminder)}`
    : '已讀回並核對雲端行程，這筆行程已完成。';
  if (task.state === 'submitted') return '已讀回相同原文的繳交紀錄，這筆作業已完成。';
  if (task.state === 'review') return '這筆操作尚未送出，請確認下方內容。';
  if (task.state === 'revoked') return '這筆提議已取消。';
  if (task.state === 'executing' || task.state === 'checking') return '正在核對這筆操作，請稍候。';
  return task.message || '尚未確認原操作的結果，請核對原操作。';
}

export function nativeAssistantError(error: unknown): string {
  const code = (error as { code?: string })?.code;
  if (code && Object.hasOwn(ASSISTANT_ASSIGNMENT_SUBMISSION_MESSAGES, code)) return ASSISTANT_ASSIGNMENT_SUBMISSION_MESSAGES[code];
  if (code === 'ASSISTANT_PERMISSION_DENIED') return '這項助理操作權限尚未開啟。請在「助理權限」開啟後，再重新核對原要求。';
  if (code === 'ASSISTANT_PERMISSION_STORE_UNAVAILABLE') return '目前無法核對助理操作權限，請稍後重試。';
  if (code === 'SESSION_CHANGED' || code === 'SESSION_EXPIRED') return '登入狀態已改變，請重新開啟助理。';
  if (code === 'REQUEST_CANCELLED') return '已取消這次核對，輸入內容仍保留。';
  if (code === 'ASSISTANT_WRITE_UNAVAILABLE') return '目前無法寫入雲端資料，這次沒有再次送出。';
  if (code === 'INVALID_RESPONSE') return '回覆內容無法核對，請重新查核原操作。';
  if (code === 'INVALID_INPUT') return '問題請在 1,000 字以內；要繳交的原文請使用作業文字輸入欄。';
  if (error instanceof Error && !(error instanceof NuniError)) return error.message;
  return '目前無法完成這次查詢，請稍後重試。';
}
