import { getAssistantLibraryCatalog } from '@campus/shared/src/assistantLibraryCatalog';
import { parseCampusMapCommand } from '@campus/shared/src/assistantCampusMapIntent';
import {
  buildCampusClassroomMapHref,
  resolveCampusClassroom,
} from '@campus/shared/src/campusClassroomLookup';
import { suggestCampusDestinations } from '@campus/shared/src/campusIntent';
import {
  PROVIDENCE_WALK_ORIGIN,
  hasBundledCampusPlaces,
  isBusStopLocation,
  locationMatchesSearch,
  walkingMinutesFromMeters,
  withProvidenceCampusPlaces,
} from '@campus/shared/src/providenceCampus';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import {
  CAMPUS_NEXT,
  campusDirectionEnded,
  campusEtaView,
  distanceMetres,
  hasCampusNext,
  headingBucket,
  pickCampusNext,
  type CampusEtaKind,
  type CampusEtaView,
  type TransitArrival,
} from './transit';

/**
 * Questions nuni can answer for anyone, signed in or not, from public campus
 * data: the next buses at the campus stop, where a building is, and where the
 * library publishes its opening hours. Everything else stays with the
 * signed-in assistant or the service shortcuts.
 */
export type PublicCampusPlace = {
  id: string;
  name: string;
  category: string;
  /** Straight-line estimate from the main entrance; null for bus stops. */
  walkMinutes: number | null;
  mapHref: string;
};

export type PublicCampusQuestion =
  | { kind: 'bus'; schoolId: string; stopName: string }
  | { kind: 'place'; schoolId: string; query: string; places: PublicCampusPlace[] }
  | { kind: 'library-hours'; schoolId: string; libraryName: string; hoursUrl: string };

const MAX_PLACES = 3;
const LIBRARY = /圖書館|校圖|總圖|library/i;
const HOURS =
  /幾點|開到|開館|閉館|開放時間|營業時間|開門|關門|有開|opening hours|open (?:today|now|until)|closing time/i;

function cleanPhrase(phrase: unknown): string {
  if (typeof phrase !== 'string' || phrase.length > 160 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(phrase)) {
    return '';
  }
  return phrase.normalize('NFKC').trim();
}

export function resolvePublicCampusQuestion(
  phrase: unknown,
  schoolId: string | null | undefined,
): PublicCampusQuestion | null {
  const text = cleanPhrase(phrase);
  const school = schoolId?.trim();
  if (!text || !school) return null;
  const publicSchool = toPublicSchoolId(school) ?? school;

  if (LIBRARY.test(text) && HOURS.test(text)) {
    const library = getAssistantLibraryCatalog(school);
    return library?.hoursUrl
      ? {
          kind: 'library-hours',
          schoolId: school,
          libraryName: library.name,
          hoursUrl: library.hoursUrl,
        }
      : null;
  }

  const map = parseCampusMapCommand(text);
  if (map?.kind === 'place' && hasBundledCampusPlaces(publicSchool)) {
    const locations = withProvidenceCampusPlaces(publicSchool, []);
    const resolution = resolveCampusClassroom({ schoolId: school, query: map.query, locations });
    const exact = resolution.status === 'matched' && resolution.matches.length === 1;
    // "圖書館在哪" names a kind of place, not a building: fall back to the
    // published names and facilities, and leave bus stops to the bus answer.
    const matches =
      resolution.status === 'matched' || resolution.status === 'ambiguous'
        ? resolution.matches
        : locations.filter(
            (location) =>
              !isBusStopLocation(location) && locationMatchesSearch(location, map.query),
          );
    if (!matches.length || matches.length > MAX_PLACES) return null;
    const places = matches.flatMap((match): PublicCampusPlace[] => {
      // An exact match keeps the person's own wording, so a room number reaches the map search.
      const mapHref = buildCampusClassroomMapHref({
        schoolId: school,
        location: exact ? map.query : match.name,
      });
      if (!mapHref) return [];
      const metres = distanceMetres(
        { lat: PROVIDENCE_WALK_ORIGIN.lat, lon: PROVIDENCE_WALK_ORIGIN.lng },
        { lat: match.lat, lon: match.lng },
      );
      return [
        {
          id: match.id,
          name: match.name,
          category: match.category,
          walkMinutes: isBusStopLocation(match) ? null : walkingMinutesFromMeters(metres),
          mapHref,
        },
      ];
    });
    return places.length ? { kind: 'place', schoolId: school, query: map.query, places } : null;
  }

  if (hasCampusNext(school)) {
    const destinations = suggestCampusDestinations(text);
    if (destinations.length === 1 && destinations[0] === '/bus') {
      return { kind: 'bus', schoolId: school, stopName: CAMPUS_NEXT[school].stopName };
    }
  }
  return null;
}

export type PublicBusRow = {
  key: string;
  route: string;
  heading: string;
  eta: string;
  kind: CampusEtaKind;
};

export type PublicBusBoard =
  | { status: 'rows'; rows: PublicBusRow[] }
  | { status: 'ended' }
  | { status: 'empty' };

function isCatchableKind(kind: CampusEtaKind): boolean {
  switch (kind) {
    case 'soon':
    case 'live':
    case 'scheduled':
    case 'night':
      return true;
    case 'ended':
    case 'empty':
      return false;
    default: {
      const _never: never = kind;
      return _never;
    }
  }
}

/** Soonest expected arrival across live countdowns and scheduled clocks. */
function expectedDepartureAt(
  arrival: TransitArrival | null,
  view: CampusEtaView,
  now: number,
): number {
  switch (view.kind) {
    case 'soon':
    case 'live': {
      if (!arrival || arrival.seconds === null || !arrival.updatedAt) return now;
      const timestamp = Date.parse(arrival.updatedAt);
      const remaining = arrival.seconds - Math.max(0, now - timestamp) / 1000;
      return now + remaining * 1000;
    }
    case 'scheduled':
    case 'night': {
      const at = arrival?.scheduledAt ? Date.parse(arrival.scheduledAt) : Number.NaN;
      return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
    }
    case 'ended':
    case 'empty':
      return Number.POSITIVE_INFINITY;
    default: {
      const _never: never = view.kind;
      return _never;
    }
  }
}

/** The next few departures a person can still catch, soonest first. */
export function publicBusBoard(arrivals: TransitArrival[], now: number, limit = 3): PublicBusBoard {
  const views = pickCampusNext(arrivals, now).map((row) => ({
    row,
    view: campusEtaView(row.arrival, now),
  }));
  const rows = views
    .filter(({ view }) => isCatchableKind(view.kind))
    .sort((left, right) => {
      const byTime =
        expectedDepartureAt(left.row.arrival, left.view, now) -
        expectedDepartureAt(right.row.arrival, right.view, now);
      return (
        byTime ||
        left.row.route.localeCompare(right.row.route, 'zh-Hant', { numeric: true }) ||
        left.row.heading.localeCompare(right.row.heading, 'zh-Hant')
      );
    })
    .slice(0, limit)
    .map(({ row, view }) => ({
      key: `${row.route}:${row.heading}`,
      route: row.route,
      heading:
        headingBucket(row.heading) || (row.heading ? `往${row.heading.replace(/^往\s*/, '')}` : ''),
      eta: view.text,
      kind: view.kind,
    }));
  if (rows.length) return { status: 'rows', rows };
  return campusDirectionEnded(
    views.map(({ row }) => row),
    now,
  )
    ? { status: 'ended' }
    : { status: 'empty' };
}
