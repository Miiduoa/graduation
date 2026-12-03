import {
  parseAssistantCalendarEvent,
  parseAssistantCalendarReceipt,
  type AssistantCalendarEvent,
  type AssistantCalendarReceipt,
  type AssistantExecutionStorage,
} from './assistantExecution';
import type { AssistantToolPlan, AssistantWriteTool } from './assistantTool';

/**
 * Validation half of the `calendar.create` tool, expressed with the shared
 * AssistantTool contract. plan / execute / verify run in the Web server and
 * mobile storage layers and are intentionally not part of this file.
 * Behaviour is delegated unchanged to assistantExecution.ts.
 */
export const ASSISTANT_CALENDAR_CREATE = 'calendar.create' as const;

export type AssistantCalendarCreateContract = Pick<
  AssistantWriteTool<AssistantCalendarEvent, unknown, AssistantCalendarReceipt>,
  'parseArgs'
> & {
  name: typeof ASSISTANT_CALENDAR_CREATE;
  risk: 'write';
};

export const assistantCalendarCreateContract: AssistantCalendarCreateContract = {
  name: ASSISTANT_CALENDAR_CREATE,
  risk: 'write',
  parseArgs: parseAssistantCalendarEvent,
};

/**
 * The plan carries the reviewed event and mutation ID. The school is passed
 * separately because AssistantToolPlan does not carry it yet.
 */
export function parseAssistantCalendarCreateReceipt(
  raw: unknown,
  plan: AssistantToolPlan<AssistantCalendarEvent, unknown>,
  scope: { schoolId: string; storage?: AssistantExecutionStorage },
): AssistantCalendarReceipt {
  return parseAssistantCalendarReceipt(raw, {
    schoolId: scope.schoolId,
    mutationId: plan.mutationId,
    event: plan.args,
    ...(scope.storage !== undefined ? { storage: scope.storage } : {}),
  });
}
