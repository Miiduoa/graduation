import { getPublicSchoolInfo } from '@campus/shared/src/publicSchoolInfo';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';

/** A complete request for the bound school's public library links and location.
 * Read restrictions are parsed by the caller. This recognizer never drops a
 * trailing request, changes the selected school or supplies a guessed POI name.
 */
export function parsePublicLibraryRequest(question: string, schoolId: string): boolean {
  if (typeof question !== 'string' || !question.trim() || question.length > 1000 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(question) || typeof schoolId !== 'string') return false;
  const school = getPublicSchoolInfo(toPublicSchoolId(schoolId));
  if (!school) return false;
  let subject = question.normalize('NFKC').trim().replace(/[。.!！?？]+$/u, '').replace(/\s+/gu, '')
    .replace(/^(?:麻煩你|麻煩|請問|請)/u, '')
    .replace(/^(?:幫我|替我|我想知道|我想)/u, '')
    .replace(/^(?:查一下|看一下|查詢|查看|查|看)/u, '');
  // The official name is obtained from the selected school, never resolved
  // from caller prose. The documented pu/tw-pu pair keeps its original binding.
  const qualifier = [school.name, '本校', '學校', '所選校園', '目前校園']
    .find(name => subject.startsWith(name));
  if (qualifier) subject = subject.slice(qualifier.length).replace(/^的/u, '');
  return /^(?:圖書館|校圖)的?(?:位置(?:與|和|以及|及)公開服務連結|公開服務連結(?:與|和|以及|及)位置)(?:嗎|呢)?$/u.test(subject);
}
