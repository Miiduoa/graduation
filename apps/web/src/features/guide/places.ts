import {
  PROVIDENCE_BUS_STOPS,
  PROVIDENCE_CAMPUS_PLACES,
  PROVIDENCE_WALK_ORIGIN,
  hasBundledCampusPlaces,
  walkingMinutesFromMeters,
  type ProvidencePlace,
} from '@campus/shared/src/providenceCampusMap';
import { distanceMeters } from '@/lib/campusPoiLookup';

/** Everyday words students use for a place that has a different official name. */
const ALIASES: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
  [/圖書館|圖館|自習|k書|讀書|唸書|念書/i, ['pu-library']],
  [/體育館|球場|打球|健身/, ['pu-gym']],
  [/游泳|泳池/, ['pu-pool']],
  [/保健|健康中心|醫務|看醫生|受傷/, ['pu-health']],
  [/郵局|寄信|寄包裹/, ['pu-post']],
  [/聖母堂|教堂|彌撒/, ['pu-chapel']],
  [/機車(?:停車|車位|要停)|停機車/, ['pu-parking-moto']],
  [/停車|車位/, ['pu-parking-p1', 'pu-parking-p2', 'pu-parking-moto']],
  [/女(?:生)?宿/, ['pu-xijia']],
  [/男(?:生)?宿/, ['pu-sigao']],
  [/宿舍|住宿/, ['pu-xijia', 'pu-sigao']],
  [/影印|列印|印東西|印報告|印講義/, ['pu-zhishan', 'pu-library']],
  [/校門|大門|門口/, ['pu-gate-osm']],
];

const PLACE_SUFFIX = /(?:樓|學苑|餐廳|圖書館|體育館)$/;

function normalize(text: string): string {
  return text.normalize('NFKC').toLocaleLowerCase('zh-TW').replace(/\s+/g, '');
}

export type GuidePlace = {
  id: string;
  name: string;
  category: string;
  facilities: readonly string[];
  /** Straight-line estimate from the main gate; null when it cannot be computed. */
  walkMinutes: number | null;
};

function toGuidePlace(place: ProvidencePlace): GuidePlace {
  const walkMinutes = walkingMinutesFromMeters(distanceMeters(PROVIDENCE_WALK_ORIGIN, place));
  return {
    id: place.id,
    // The gate marker has no confirmed official name; students simply call it the gate.
    name: place.id === 'pu-gate-osm' ? '校門口' : place.name,
    category: place.category,
    facilities: place.facilities ?? [],
    walkMinutes,
  };
}

/**
 * Campus places named or implied by a question. Only schools with a reviewed
 * bundled map are searched; other schools return an empty list.
 */
export function findCampusPlaces(question: string, schoolId: string | null): GuidePlace[] {
  if (!schoolId || !hasBundledCampusPlaces(schoolId)) return [];
  const text = normalize(question);
  if (!text) return [];
  const byId = new Map(PROVIDENCE_CAMPUS_PLACES.map((place) => [place.id, place]));
  const exact = PROVIDENCE_CAMPUS_PLACES.filter(
    (place) => place.id !== 'pu-gate-osm' && text.includes(normalize(place.name)),
  );
  if (exact.length) return exact.map(toGuidePlace);
  const found = new Map<string, ProvidencePlace>();
  for (const place of PROVIDENCE_CAMPUS_PLACES) {
    const short = normalize(place.name).replace(PLACE_SUFFIX, '');
    if (short.length >= 2 && short !== normalize(place.name) && text.includes(short))
      found.set(place.id, place);
  }
  if (!found.size) {
    for (const [pattern, ids] of ALIASES) {
      if (!pattern.test(text)) continue;
      for (const id of ids) {
        const place = byId.get(id);
        if (place) found.set(id, place);
      }
      break;
    }
  }
  return [...found.values()].slice(0, 4).map(toGuidePlace);
}

export function campusPlaceCategories(schoolId: string | null): string[] {
  if (!schoolId || !hasBundledCampusPlaces(schoolId)) return [];
  return [...new Set(PROVIDENCE_CAMPUS_PLACES.map((place) => place.category))];
}

export type GuideBusStop = { id: string; name: string; routes: string };

/** Reviewed stop list around the campus; arrival times always come from the bus page. */
export function campusBusStops(schoolId: string | null): GuideBusStop[] {
  if (!schoolId || !hasBundledCampusPlaces(schoolId)) return [];
  // Both sides of a road share one stop name; students look for the name, so merge them.
  const byName = new Map<string, GuideBusStop>();
  for (const stop of PROVIDENCE_BUS_STOPS) {
    const routes = stop.description.replace(/[；;，,]?\s*(?:逐路線)?方向請到公車頁確認。?/g, '。')
      .replace(/到站時間請到公車頁查詢。?/g, '').replace(/。+$/u, '').trim();
    if (!routes) continue;
    const known = byName.get(stop.name);
    if (!known) byName.set(stop.name, { id: stop.id, name: stop.name, routes });
    else if (!known.routes.includes(routes)) known.routes = `${known.routes}；${routes}`;
  }
  return [...byName.values()];
}
