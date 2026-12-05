import { providencePlaceSourceUrl, type CampusMapPlaceLike } from './providenceCampusMap';
import { toPublicSchoolId } from './schoolIds';

/** Published text only. These records do not establish door coordinates,
 * opening hours, a usable walking network, or wheelchair access. */
export type ProvidenceEntranceReference = Readonly<{
  sourceBuildingName: string;
  page: number;
  positions: readonly string[];
  sourceUrl: string;
  retrievedAt: string;
  sourceUpdatedAt: null;
}>;

const SOURCE_URL = 'https://osasse.pu.edu.tw/var/file/155/1155/img/9/766567062.pdf';
const RETRIEVED_AT = '2026-12-04';

function reference(
  sourceBuildingName: string, page: number, positions: readonly string[],
): ProvidenceEntranceReference {
  return Object.freeze({
    sourceBuildingName, page, positions: Object.freeze([...positions]),
    sourceUrl: `${SOURCE_URL}#page=${page}`,
    retrievedAt: RETRIEVED_AT,
    // Neither HTTP Last-Modified nor PDF metadata dates verify the contents.
    sourceUpdatedAt: null,
  });
}

// Visually checked against the physical PDF pages on 2026-12-04. Every value
// comes from the 「避難層出入口」 column, not the neighboring ramp/indoor-door
// columns. Keep ambiguously grouped research buildings and library wings out.
// The university resource center links this document at https://osasse.pu.edu.tw/.
const REFERENCES = new Map<string, ProvidenceEntranceReference>([
  ['pu-zhugu', reference('主顧樓', 4, ['1 樓西側'])],
  ['pu-renyuan', reference('教學大樓(任垣樓)', 4, ['1 樓中央'])],
  ['pu-gelun', reference('食營實習大樓(格倫樓)', 3, ['1 樓南側', '3 樓東側'])],
  ['pu-wenxing', reference('行政大樓(文興樓)', 3, ['1 樓南側', '1 樓東南側'])],
  ['pu-boduo', reference('文學院(伯鐸樓)', 2, ['1 樓東側', '1 樓北側'])],
  ['pu-fangji', reference('生態館(方濟樓)', 3, ['2 樓南側'])],
]);

function sameOptionalLabel(a: string | undefined, b: string | undefined): boolean {
  return (a?.trim() || null) === (b?.trim() || null);
}

/** Attach university text only to a uniquely present, sourced building.
 * Pass the full current catalogue, not the visible/filtered destinations.
 * A previously selected marker cannot retain this text after replacement.
 * Only public metadata uses the known canonical school alias; remote account
 * scope and navigation coordinates are deliberately untouched.
 */
export function providenceEntranceReference(
  schoolId: string,
  location: CampusMapPlaceLike,
  locations: readonly CampusMapPlaceLike[],
): ProvidenceEntranceReference | null {
  if (toPublicSchoolId(schoolId) !== 'pu') return null;
  const result = REFERENCES.get(location.id);
  if (!result) return null;
  const matches = locations.filter((candidate) => candidate.id === location.id);
  if (matches.length !== 1) return null;
  const current = matches[0];
  if (current.name !== location.name || current.category !== location.category ||
      current.lat !== location.lat || current.lng !== location.lng ||
      !sameOptionalLabel(current.building, location.building) ||
      !sameOptionalLabel(current.floor, location.floor) ||
      !providencePlaceSourceUrl('pu', current)) return null;
  return result;
}
