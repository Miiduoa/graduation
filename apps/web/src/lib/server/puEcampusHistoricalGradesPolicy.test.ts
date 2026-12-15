// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import {
  assertPuEcampusHistoricalGradesRequestAllowed,
  isPuEcampusDataFetchEnabled,
  isPuEcampusHistoricalGradesFetchEnabled,
  isPuEcampusHistoricalGradesRequestAllowed,
  PU_HISTORICAL_GRADES_URL,
} from '@campus/shared/src/puEcampusDataPolicy';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const denoEnv = (get: (name: string) => string | undefined) => vi.stubGlobal('Deno', { env: { get } });

it('reads the switch from Deno when process env is unset', () => {
  const get = vi.fn((name: string) => (name === 'PU_ECAMPUS_HISTORICAL_GRADES_ENABLED' ? 'off' : undefined));
  denoEnv(get);
  expect(isPuEcampusHistoricalGradesFetchEnabled()).toBe(false);
  expect(get).toHaveBeenCalledWith('PU_ECAMPUS_HISTORICAL_GRADES_ENABLED');
});

it('prefers the process env value over Deno', () => {
  const get = vi.fn(() => 'off');
  denoEnv(get);
  vi.stubEnv('PU_ECAMPUS_HISTORICAL_GRADES_ENABLED', 'true');
  expect(isPuEcampusHistoricalGradesFetchEnabled()).toBe(true);
  expect(get).not.toHaveBeenCalled();
});

it('stays on when Deno denies env access', () => {
  denoEnv(() => { throw new Error('PermissionDenied'); });
  expect(isPuEcampusHistoricalGradesFetchEnabled()).toBe(true);
});

it('is on when the switch is unset', () => {
  expect(process.env.PU_ECAMPUS_HISTORICAL_GRADES_ENABLED).toBeUndefined();
  expect(isPuEcampusHistoricalGradesFetchEnabled()).toBe(true);
  expect(isPuEcampusHistoricalGradesRequestAllowed(PU_HISTORICAL_GRADES_URL, 'GET')).toBe(true);
});

it.each(['false', '0', ' OFF ', 'No'])('switches historical grades off with %j', (value) => {
  vi.stubEnv('PU_ECAMPUS_HISTORICAL_GRADES_ENABLED', value);
  expect(isPuEcampusHistoricalGradesFetchEnabled()).toBe(false);
  expect(isPuEcampusHistoricalGradesRequestAllowed(PU_HISTORICAL_GRADES_URL, 'GET')).toBe(false);
  expect(isPuEcampusHistoricalGradesRequestAllowed('https://mypu.pu.edu.tw/index_redirect_mypu.php', 'POST')).toBe(false);
  expect(() => assertPuEcampusHistoricalGradesRequestAllowed(PU_HISTORICAL_GRADES_URL, 'GET'))
    .toThrow(expect.objectContaining({ code: 'PU_ECAMPUS_GRADES_SCOPE' }));
  expect(isPuEcampusDataFetchEnabled()).toBe(false);
});

it.each(['', 'true', '1', 'yes', 'on'])('keeps historical grades on with %j', (value) => {
  vi.stubEnv('PU_ECAMPUS_HISTORICAL_GRADES_ENABLED', value);
  expect(isPuEcampusHistoricalGradesFetchEnabled()).toBe(true);
});

it('keeps legacy self-login readers off while historical grades have their own capability', () => {
  expect(isPuEcampusDataFetchEnabled()).toBe(false);
  expect(isPuEcampusHistoricalGradesFetchEnabled()).toBe(true);
  expect(PU_HISTORICAL_GRADES_URL).toBe('https://mypu.pu.edu.tw/score_query/score_all.php');
});

it.each([
  ['GET', 'https://alcat.pu.edu.tw/index_chkLogin.php?link=index_ToNewPlt.php?sysID=score_query'],
  ['GET', 'https://alcat.pu.edu.tw/index_ToNewPlt.php?sysID=score_query'],
  ['POST', 'https://mypu.pu.edu.tw/index_redirect_mypu.php'],
  ['GET', 'https://mypu.pu.edu.tw/score_query/score_all.php'],
  ['get', 'https://mypu.pu.edu.tw/score_query/score_all.php'],
  ['GET', 'https://mypu.pu.edu.tw:443/score_query/score_all.php'],
])('allows %s %s', (method, target) => {
  expect(isPuEcampusHistoricalGradesRequestAllowed(target, method)).toBe(true);
  expect(() => assertPuEcampusHistoricalGradesRequestAllowed(target, method)).not.toThrow();
});

it.each([
  // wrong method
  ['POST', 'https://mypu.pu.edu.tw/score_query/score_all.php'],
  ['HEAD', 'https://mypu.pu.edu.tw/score_query/score_all.php'],
  ['GET', 'https://mypu.pu.edu.tw/index_redirect_mypu.php'],
  ['POST', 'https://alcat.pu.edu.tw/index_ToNewPlt.php?sysID=score_query'],
  ['POST', 'https://alcat.pu.edu.tw/index_check.php'],
  // extra or missing query
  ['GET', 'https://mypu.pu.edu.tw/score_query/score_all.php?year=113'],
  ['GET', 'https://mypu.pu.edu.tw/score_query/score_all.php?'],
  ['POST', 'https://mypu.pu.edu.tw/index_redirect_mypu.php?next=1'],
  ['GET', 'https://alcat.pu.edu.tw/index_ToNewPlt.php?sysID=score_query&x=1'],
  ['GET', 'https://alcat.pu.edu.tw/index_ToNewPlt.php'],
  ['GET', 'https://alcat.pu.edu.tw/index_ToNewPlt.php?sysID=other'],
  ['GET', 'https://alcat.pu.edu.tw/index_chkLogin.php?link=index_ToNewPlt.php?sysID=other'],
  // other paths
  ['GET', 'https://mypu.pu.edu.tw/score_query/score_detail.php'],
  ['GET', 'https://mypu.pu.edu.tw/score_query/'],
  ['GET', 'https://alcat.pu.edu.tw/score_query/score_all.php'],
  ['GET', 'https://alcat.pu.edu.tw/stu_query/query_course.html'],
  // scheme, port, credentials, hash, host
  ['GET', 'http://mypu.pu.edu.tw/score_query/score_all.php'],
  ['GET', 'https://mypu.pu.edu.tw:8443/score_query/score_all.php'],
  ['GET', 'https://user:pass@mypu.pu.edu.tw/score_query/score_all.php'],
  ['GET', 'https://mypu.pu.edu.tw/score_query/score_all.php#top'],
  ['GET', 'https://evil.example/score_query/score_all.php'],
  ['GET', 'https://tronclass.pu.edu.tw/score_query/score_all.php'],
  ['GET', 'not a url'],
])('rejects %s %s', (method, target) => {
  expect(isPuEcampusHistoricalGradesRequestAllowed(target, method)).toBe(false);
  expect(() => assertPuEcampusHistoricalGradesRequestAllowed(target, method))
    .toThrow(expect.objectContaining({ code: 'PU_ECAMPUS_GRADES_SCOPE', message: '歷年成績連線範圍不符。' }));
});
