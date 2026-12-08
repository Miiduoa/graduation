import { NuniError } from '@campus/shared/src/nuni';
import { platformRequest, type PlatformSession } from './nuni/server';
import { parseOpsCapabilities, type OpsCapability } from './opsCapabilities';

/**
 * What the deployed API can do beyond the original management routes.
 * An API that predates the list answers 404: that means "nothing new", so the
 * pages keep working exactly as they did. Any other failure is a real failure.
 */
export async function readOpsCapabilities(session: PlatformSession): Promise<OpsCapability[]> {
  try {
    return parseOpsCapabilities(await platformRequest('ops/capabilities', session));
  } catch (error) {
    if (error instanceof NuniError && error.status === 404) return [];
    throw error;
  }
}
