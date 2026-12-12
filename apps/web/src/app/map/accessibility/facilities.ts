import { providenceEntranceReference } from '@campus/shared/src/providenceEntranceReferences';
import type { CampusMapPlaceLike } from '@campus/shared/src/providenceCampusMap';

export const facilityTypes = { all: '全部', lift: '電梯', ramp: '坡道', other: '其他' } as const;
export type FacilityType = keyof typeof facilityTypes;
type Category = Exclude<FacilityType, 'all'>;
export type Facility = {
  key: string;
  label: string;
  category: Category;
  location: CampusMapPlaceLike;
  position?: string;
  source?: string;
};

// Physical pages 2–4 of the university's facilities table. Transcribe only the
// 「坡道及扶手」 and 「升降設備」 columns. Entries describe published positions,
// not live equipment status or step-free routes. Keep the existing source and
// marker identity checks before attaching a row to the map.
const officialPositions: Record<string, { ramp: string; lift?: string }> = {
  'pu-boduo': { ramp: '1 樓東側、北側', lift: '1 樓西北側、東側' },
  'pu-gelun': { ramp: '1 樓南側、3 樓東側' },
  'pu-fangji': { ramp: '2 樓南側', lift: '1 樓東側' },
  'pu-wenxing': { ramp: '1 樓南側、東南側', lift: '1 樓西側' },
  'pu-renyuan': { ramp: '1 樓中央、東側', lift: '1 樓東側' },
  'pu-zhugu': { ramp: '1 樓西側', lift: '1 樓北側、東側' },
};

function categoryFor(label: string): Category | null {
  if (/電梯|升降設備|elevator|\blift\b/i.test(label)) return 'lift';
  if (/坡道|\bramp\b/i.test(label)) return 'ramp';
  if (/無障礙|導盲|自動門|accessible|braille/i.test(label)) return 'other';
  return null;
}

export function campusFacilities(schoolId: string, locations: CampusMapPlaceLike[]): Facility[] {
  const facilities: Facility[] = [];
  for (const location of locations) {
    const positions = officialPositions[location.id];
    const reference = positions && providenceEntranceReference(schoolId, location, locations);
    if (reference) {
      for (const category of ['ramp', 'lift'] as const) {
        const position = positions[category];
        if (position)
          facilities.push({
            key: JSON.stringify([location.id, 'official', category]),
            category,
            position,
            location,
            label: category === 'ramp' ? '坡道及扶手' : '電梯（升降設備）',
            source: reference.sourceUrl,
          });
      }
    }
    for (const label of new Set(location.facilities?.map((text) => text.trim()).filter(Boolean))) {
      const category = categoryFor(label);
      if (category)
        facilities.push({
          key: JSON.stringify([location.id, 'catalogue', label]),
          category,
          label,
          location,
        });
    }
  }
  return facilities;
}

export function matchFacilities(rows: Facility[], type: FacilityType, text: string) {
  const normalize = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase('zh-TW');
  const query = normalize(text);
  return rows.filter(
    ({ category, label, location, position }) =>
      (type === 'all' || category === type) &&
      [
        label,
        location.name,
        location.building,
        location.floor,
        position,
        facilityTypes[category],
      ].some((value) => value && normalize(value).includes(query)),
  );
}
