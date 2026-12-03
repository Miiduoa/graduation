import type { resolveAssistantRoleBriefing } from '@campus/shared/src/assistantRoleBriefing';
import { bounded, taipeiDate, V2Error, type Adapter, type Binding } from './contracts';
import { createTools } from './tools';
import { crossServiceRequest } from './crossServiceRequest';
import { runCrossService } from './crossService';
import { issueTaskRetry } from './taskRetry';

type Briefing = NonNullable<ReturnType<typeof resolveAssistantRoleBriefing>>;
const BRIEFING_READ_TOOLS = new Set([
  'get_due_work', 'get_teaching_overview', 'get_merchant_overview',
  'get_campus_announcements', 'get_school_info', 'get_schedule', 'get_calendar',
]);

/** A fixed application-owned request joins existing scoped readers. It cannot
 * introduce model instructions, proposals, new permissions or another runtime.
 * Keep the expanded request in the retry proof so "today" and the task profile
 * remain bound to the original read even across midnight or a UI role switch. */
export async function prepareRoleBriefing(input: {
  briefing: Briefing;
  binding: Binding;
  adapter: Adapter;
  secret: string;
  now: number;
  signal: AbortSignal;
}) {
  const { briefing, binding, adapter, secret, now } = input;
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(55000)]);
  signal.throwIfAborted();
  const request = crossServiceRequest(briefing.request, now, binding.schoolId);
  // Fail before any source call if a future preset accidentally contains a
  // proposal, navigation action or a reader outside this bounded briefing.
  if (!request || request.operations.some(operation => operation.kind === 'read'
    ? !BRIEFING_READ_TOOLS.has(operation.tool || '')
    : operation.kind !== 'clubs')) throw new V2Error(503, 'ROLE_BRIEFING_UNAVAILABLE');
  const tools = createTools(adapter, binding, secret, now, false, false, '', false,
    briefing.request, undefined, briefing.profileId);
  const merchantSelections: Record<string, { tenantId: string; locationId: string }> = {};
  const result = await bounded(child => runCrossService({ request, tools, binding,
    signal: child, now, onMerchantSelection: (stepId, target) => { merchantSelections[stepId] = target; } }),
  signal, 55000);
  signal.throwIfAborted();
  if (result.cards.length) throw new V2Error(503, 'ROLE_BRIEFING_UNSAFE');
  const taskRetry = issueTaskRetry({ question: briefing.request, request, plan: result.taskPlan,
    binding, secret, now, taskProfile: briefing.profileId, merchantSelections, roleBriefing: true });
  return {
    version: 2 as const,
    ...result,
    answer: `${briefing.title}\n${briefing.scopeNote}\n\n${result.answer}`,
    roleBriefing: { version: 1 as const, profileId: briefing.profileId, date: taipeiDate(now) },
    ...(taskRetry ? { taskRetry } : {}),
    modelCalls: 0,
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    simulation: adapter.simulation,
  };
}
