import type { NextRequest } from 'next/server';
import { NuniError, parseNuniPrincipal } from '@campus/shared/src/nuni';
import { parseAgentAwarenessMutation, type AgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import { agentAwarenessRuntime, type AgentAwarenessRuntime } from './agentAwarenessRuntime';
import { SESSION_COOKIE, boundedJson, errorResponse, jsonResponse, platformRequest,
  readPlatformAuthorization, requireSameOrigin, requireSession } from './server';

function school(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(value) || value === 'personal')
    throw new NuniError(400, 'INVALID_INPUT');
  return value;
}

export function createAgentAwarenessHandler(
  resolve: () => AgentAwarenessRuntime = agentAwarenessRuntime,
  workerEnabled: () => boolean = () => process.env.CAMPUS_AGENT_AWARENESS_WORKER_ENABLED === 'true',
) {
  return async (request: NextRequest, action?: string) => {
    try {
      if (action && action !== 'refresh') throw new NuniError(404, 'NOT_FOUND');
      if (action === 'refresh' ? request.method !== 'POST' : !['GET', 'POST'].includes(request.method))
        throw new NuniError(405, 'METHOD_NOT_ALLOWED');
      const params = request.nextUrl.searchParams;
      if (request.method === 'GET') {
        if (params.size !== 1 || params.getAll('schoolId').length !== 1) throw new NuniError(400, 'INVALID_INPUT');
      } else if (request.nextUrl.search) throw new NuniError(400, 'INVALID_INPUT');
      const native = readPlatformAuthorization(request);
      if (request.headers.has('authorization') && !native) throw new NuniError(401, 'SIGN_IN_REQUIRED');
      if (native && request.cookies.has(SESSION_COOKIE)) throw new NuniError(400, 'AMBIGUOUS_AUTHENTICATION');
      if ((!native && request.method === 'POST') || request.headers.has('origin') ||
          request.headers.get('sec-fetch-site') === 'cross-site') requireSameOrigin(request);
      const session = native ?? requireSession(request);
      const principal = parseNuniPrincipal(await platformRequest('sessions/current', session));
      const accountId = principal.platformAccountId;
      const { store, service } = resolve();
      let result: AgentAwarenessSnapshot;
      if (request.method === 'GET') {
        result = await store.read({ accountId, schoolId: school(params.get('schoolId')) });
      } else if (action === 'refresh') {
        const input = await boundedJson(request, 256);
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 1 || !('schoolId' in input))
          throw new NuniError(400, 'INVALID_INPUT');
        result = await service.refresh({ accountId, schoolId: school(input.schoolId) }, { signal: request.signal });
      } else {
        const input = parseAgentAwarenessMutation(await boundedJson(request, 12_000));
        result = await store.command({ accountId, schoolId: input.schoolId }, input.expectedRevision, input.command);
      }
      // A successful on-demand read is not evidence that a persistent worker was enabled.
      if (result.preferences.enabled && !workerEnabled()) result = { ...result, runtime: { ...result.runtime, status: 'unavailable' } };
      return jsonResponse(result);
    } catch (error) { return errorResponse(error); }
  };
}

export const handleAgentAwareness = createAgentAwarenessHandler();
