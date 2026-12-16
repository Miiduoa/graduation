import 'server-only';
import { NuniError } from '@campus/shared/src/nuni';
import { createTronClassAgentService } from '../../server/tronClassAgent';
import { isTronClassIntegrationEnabled } from '../../tronClassIntegrationEnabled';
import { fail } from './contracts';
import { compactTronClassReply, parseTronClassOverviewArgs, tronClassAgentQuestion, type TronClassOverview, type TronClassOverviewArgs } from './tronClassOverview';
import { summarizeTronClassDueWork, type TronClassDueWorkRead } from './tronClassDueWork';

type Input = {
  accountId: string;
  args: TronClassOverviewArgs;
  signal: AbortSignal;
  revalidateAccount: () => Promise<void>;
};
type Service = Pick<ReturnType<typeof createTronClassAgentService>, 'ask'>;

/** Not-connected and missing-permission states are answers, not tool failures. */
const NOT_CONNECTED = new Set(['TRONCLASS_NOT_CONNECTED', 'TRONCLASS_BINDING_REQUIRED', 'TRONCLASS_BINDING_NOT_FOUND',
  'TRONCLASS_RECONNECT_REQUIRED', 'TRONCLASS_SESSION_EXPIRED']);
const NO_PERMISSION = new Set(['TRONCLASS_AGENT_PERMISSION_REQUIRED', 'TRONCLASS_AGENT_PERMISSION_CHANGED']);

export async function readTronClassOverview(input: Input, service?: Service): Promise<TronClassOverview> {
  if (!/^pa_[A-Za-z0-9_-]{1,160}$/.test(input.accountId)) return fail('UNAUTHENTICATED', 401);
  if (!service && !isTronClassIntegrationEnabled()) return fail('TRONCLASS_UNAVAILABLE', 503);
  const args = parseTronClassOverviewArgs(input.args);
  const ownerKey = `platform:${input.accountId}`;
  const agent = service ?? createTronClassAgentService({ signal: input.signal, beforeResult: async () => {
    await input.revalidateAccount();
    input.signal.throwIfAborted();
  } });
  input.signal.throwIfAborted();
  try {
    const reply = await agent.ask(ownerKey, { question: tronClassAgentQuestion(args),
      ...(args.courseId !== undefined ? { courseId: args.courseId, revision: args.revision } : {}) });
    input.signal.throwIfAborted();
    return compactTronClassReply(reply, args);
  } catch (error) {
    input.signal.throwIfAborted();
    const code = error instanceof NuniError ? error.code : undefined;
    if (code && NOT_CONNECTED.has(code)) return { source: 'tronclass', area: args.area, partial: true, unavailable: 'not_connected', href: '/tronclass' };
    if (code && NO_PERMISSION.has(code))
      return { source: 'tronclass', area: args.area, partial: true, unavailable: 'permission_required', href: '/tronclass' };
    throw error;
  }
}

/** Ordinary "my homework" requests use the same school grant as explicit
 * TronClass questions, without relying on a browser-local course snapshot. */
export async function readTronClassDueWork(
  input: Omit<Input, 'args'>, service?: Service,
): Promise<TronClassDueWorkRead> {
  if (!/^pa_[A-Za-z0-9_-]{1,160}$/.test(input.accountId)) return fail('UNAUTHENTICATED', 401);
  if (!service && !isTronClassIntegrationEnabled()) return fail('TRONCLASS_UNAVAILABLE', 503);
  const agent = service ?? createTronClassAgentService({ signal: input.signal, beforeResult: async () => {
    await input.revalidateAccount();
    input.signal.throwIfAborted();
  } });
  input.signal.throwIfAborted();
  try {
    const reply = await agent.ask(`platform:${input.accountId}`, {
      question: tronClassAgentQuestion({ area: 'homework' }),
    });
    input.signal.throwIfAborted();
    return summarizeTronClassDueWork(reply);
  } catch (error) {
    input.signal.throwIfAborted();
    const code = error instanceof NuniError ? error.code : undefined;
    const unavailable = code && NOT_CONNECTED.has(code) ? 'not_connected'
      : code && NO_PERMISSION.has(code) ? 'permission_required' : null;
    if (unavailable) return {
      source: 'tronclass', tasks: [], partial: true, unqueried: [], href: '/tronclass', unavailable,
    };
    throw error;
  }
}
