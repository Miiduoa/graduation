import type { ActionDefinition, ActionDomain } from './types';

/** Domains that touch school systems, messaging, orders, accounts or other people's data. */
export const FLAG_REQUIRED_DOMAINS: readonly ActionDomain[] = [
  'school',
  'messaging',
  'ordering',
  'account',
  'admin',
  'community',
  'club',
  'teaching',
  'merchant',
  'lost_found',
];

export const ACTION_FLAG_PREFIX = 'CAMPUS_ASSISTANT_';
const ACTION_FLAG_PATTERN = /^CAMPUS_ASSISTANT_[A-Z0-9_]+$/;
const ID_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const MAX_UNDO_WINDOW_MINUTES = 30;

/**
 * A flag is on only when its environment value is exactly the string 'true'.
 * Actions that are never delegated, or declare no flag, are never on.
 */
export function isActionFlagOn(
  def: Pick<ActionDefinition, 'flag' | 'status'>,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (def.status === 'never' || !def.flag) return false;
  return env[def.flag] === 'true';
}

export function validateCatalog(catalog: readonly ActionDefinition[]): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const tools = new Set<string>();
  for (const def of catalog) {
    const label = def.id || '(missing id)';
    if (!ID_PATTERN.test(def.id)) problems.push(`${label}: id must be snake_case`);
    if (ids.has(def.id)) problems.push(`${label}: duplicate id`);
    ids.add(def.id);
    if (def.toolName !== undefined) {
      if (tools.has(def.toolName)) problems.push(`${label}: duplicate toolName ${def.toolName}`);
      tools.add(def.toolName);
      if (def.status !== 'agent' && def.status !== 'suggest')
        problems.push(`${label}: toolName is only allowed on agent or suggest actions`);
    }
    if (!def.title.trim()) problems.push(`${label}: title must not be empty`);
    if (!def.uiApi.trim()) problems.push(`${label}: uiApi must not be empty`);
    if (!def.roles.length) problems.push(`${label}: roles must not be empty`);
    if ((def.risk === 'R2' || def.risk === 'R3') && !def.requiresConfirmation)
      problems.push(`${label}: R2/R3 action must require confirmation`);
    if (def.risk === 'R3' && def.undo.kind !== 'none')
      problems.push(`${label}: R3 action must have undo.kind "none"`);
    if (def.undo.kind === 'inverse') {
      if (def.risk !== 'R1' && def.risk !== 'R2')
        problems.push(`${label}: inverse undo is only allowed for R1/R2 actions`);
      const { via, windowMinutes } = def.undo;
      if (!via.trim() || !Number.isInteger(windowMinutes) || windowMinutes < 1 ||
          windowMinutes > MAX_UNDO_WINDOW_MINUTES)
        problems.push(`${label}: inverse undo needs via and a windowMinutes between 1 and ${MAX_UNDO_WINDOW_MINUTES}`);
    } else if (!def.undo.reason.trim()) {
      problems.push(`${label}: undo "none" needs a reason`);
    }
    if (def.risk !== 'R0' && def.status === 'agent' && def.idempotency === 'none')
      problems.push(`${label}: non-R0 agent action must declare an idempotency strategy other than "none"`);
    if (def.flag !== undefined && !ACTION_FLAG_PATTERN.test(def.flag))
      problems.push(`${label}: flag ${def.flag} must match ${ACTION_FLAG_PREFIX}[A-Z0-9_]+`);
    if (def.status === 'never') {
      if (def.flag !== undefined) problems.push(`${label}: never action must not declare a flag`);
      if (def.toolName !== undefined) problems.push(`${label}: never action must not declare a toolName`);
    } else if (FLAG_REQUIRED_DOMAINS.includes(def.domain) &&
        !(def.flag ?? '').startsWith(ACTION_FLAG_PREFIX)) {
      problems.push(`${label}: domain ${def.domain} must declare a ${ACTION_FLAG_PREFIX} flag`);
    }
  }
  return problems;
}
