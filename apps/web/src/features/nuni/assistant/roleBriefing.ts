import type { AssistantRoleProfileId } from '@campus/shared/src/assistantRoleProfiles';
import { parseAssistantTaskPlan } from '@campus/shared/src/assistantTaskPlan';
import { parseAssistantTaskRetry } from '@campus/shared/src/assistantTaskRetry';
import { isPersonalImportDate } from '@campus/shared/src/imports/validation';

/** A daily briefing reads verified sources only. Reject an unexpected model
 * response or action card before it can replace any existing pending action. */
export function isAssistantRoleBriefingReply(raw: unknown, profileId: AssistantRoleProfileId): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const reply = raw as Record<string, unknown>;
  const briefing = reply.roleBriefing;
  if (!briefing || typeof briefing !== 'object' || Array.isArray(briefing)) return false;
  const context = briefing as Record<string, unknown>;
  if (context.version !== 1 || context.profileId !== profileId ||
      typeof context.date !== 'string' || !isPersonalImportDate(context.date) ||
      Object.keys(context).some(key => !['version', 'profileId', 'date'].includes(key)) ||
      reply.version !== 2 || reply.modelCalls !== 0 || reply.dataRead !== true ||
      typeof reply.answer !== 'string' || !Array.isArray(reply.steps) ||
      !Array.isArray(reply.cards) || reply.cards.length !== 0) return false;
  if (reply.steps.some(step => !step || typeof step !== 'object' || Array.isArray(step) ||
      typeof step.name !== 'string' || typeof step.status !== 'string' || typeof step.summary !== 'string')) return false;
  const plan = parseAssistantTaskPlan(reply.taskPlan);
  if (!plan?.steps.length || plan.steps.some(step => step.status === 'ready' || step.cardIds?.length)) return false;
  return reply.taskRetry === undefined || parseAssistantTaskRetry(reply.taskRetry, plan) !== null;
}
