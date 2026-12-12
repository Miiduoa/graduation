import type { NextRequest } from 'next/server';
import { NuniError, parseNuniPrincipal } from '@campus/shared/src/nuni';
import { handleV2 } from './assistantV2/handler';
import {
  SESSION_COOKIE, errorResponse, nuniEnabled, platformRequest,
  readPlatformAuthorization, requireSameOrigin,
} from './server';

const actions = new Set(['capability', 'ask', 'plan', 'assignment-targets', 'assignment-preview', 'confirm', 'cancel', 'reconcile']);

/** An explicit native admission boundary. Browser v2 keeps its cookie/CSRF contract. */
export async function handleNativeAssistantV2(request: NextRequest, action: string) {
  try {
    if (!nuniEnabled() || process.env.CAMPUS_ASSISTANT_ENABLED !== 'true' ||
        process.env.CAMPUS_ASSISTANT_V2_ENABLED !== 'true' || !actions.has(action))
      throw new NuniError(404, 'NOT_FOUND');
    if (request.method !== (action === 'capability' ? 'GET' : 'POST'))
      throw new NuniError(405, 'METHOD_NOT_ALLOWED');
    if (request.nextUrl.search) throw new NuniError(400, 'INVALID_INPUT');
    const session = readPlatformAuthorization(request);
    if (!session) throw new NuniError(401, 'SIGN_IN_REQUIRED');
    if (request.cookies.has(SESSION_COOKIE) || request.headers.has('x-campus-session'))
      throw new NuniError(400, 'AMBIGUOUS_AUTHENTICATION');
    // A browser-supplied bearer never exempts a request from its origin boundary.
    if (request.headers.has('origin') || request.headers.has('sec-fetch-site')) requireSameOrigin(request);
    parseNuniPrincipal(await platformRequest('sessions/current', session));
    // The core independently reloads the principal and derives its own HMAC
    // session context. No account ID, context or role from the body is trusted.
    return await handleV2(request, action, session);
  } catch (error) { return errorResponse(error); }
}
