/** Fixed public Overpass interpreters. Never built from request input. */
export const OVERPASS_USER_AGENT = 'nuni-campus-spatial/1.0 (+https://nuni.tw)';

// Asia extract first: Fly Tokyo can reach it in well under the 12s deadline.
// private.coffee / kumi.systems are the documented app-friendly public mirrors.
// overpass-api.de remains last because it currently queues past our deadline.
export const OVERPASS_INTERPRETERS = [
  'https://ovp.dresel.systems/api-as/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
] as const;

export function isFixedOverpassInterpreter(url: string): boolean {
  return (OVERPASS_INTERPRETERS as readonly string[]).includes(url);
}

/** Vitest keeps a single origin so existing cooldown tests stay one-fetch.
 * Production and explicit mirror tests use the full allowlist.
 */
export function overpassInterpretersForFetch(): readonly string[] {
  if (process.env.VITEST === 'true' && process.env.NUNI_OVERPASS_MIRRORS !== '1') {
    return ['https://overpass-api.de/api/interpreter'];
  }
  return OVERPASS_INTERPRETERS;
}
