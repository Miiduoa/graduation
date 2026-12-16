// @vitest-environment node
import { expect, it } from 'vitest';
import {
  assertPuEcampusHistoricalGradesRequestAllowed,
  isPuEcampusDataFetchEnabled,
  isPuEcampusHistoricalGradesFetchEnabled,
  isPuEcampusHistoricalGradesRequestAllowed,
  PU_HISTORICAL_GRADES_URL,
} from '@campus/shared/src/puEcampusDataPolicy';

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
