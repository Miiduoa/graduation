import { campusTripUrl } from '@campus/shared/src/campusTrip';
import type { CampusCoordinate } from '@campus/shared/src/campusGeo';
import { parseCampusMapRecord } from '@campus/shared/src/campusMapRecords';
export { distanceMeters, formatDistance } from '@campus/shared/src/campusGeo';

import {
  collection,
  doc,
  getDocsFromServer,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { getAuth, getDb, isFirebaseConfigured } from '@/lib/firebase';

export type MapCoordinate = CampusCoordinate;

export type MapLocation = {
  id: string;
  name: string;
  category: string;
  description: string;
  lat: number;
  lng: number;
  building?: string;
  floor?: string;
  facilities?: string[];
  transitStopIds?: unknown;
};

// A manually confirmed marker must not silently move when the live source replaces it.
export function confirmedRoutePlace(locations: readonly MapLocation[], chosen: MapLocation | null) {
  if (!chosen) return null;
  const matches = locations.filter((place) => place.id === chosen.id);
  if (matches.length !== 1) return null;
  const place = matches[0];
  return place.name === chosen.name && place.category === chosen.category &&
    place.lat === chosen.lat && place.lng === chosen.lng &&
    (place.building ?? null) === (chosen.building ?? null) &&
    (place.floor ?? null) === (chosen.floor ?? null) &&
    isUsableMapCoordinate(place) ? place : null;
}

function validId(value: unknown): value is string {
  // Match the spatial/classroom identity boundary. Never normalize a scope ID
  // into a different school or account, or address an ambiguous saved POI.
  return typeof value === 'string' && value.length > 0 && value.trim() === value &&
    value !== '.' && value !== '..' && !value.includes('/');
}

/** 地點來源最多等這麼久；連線卡住時不能讓畫面永遠停在「正在載入」。 */
export const MAP_SOURCE_TIMEOUT_MS = 8000;

export class MapSourceTimeoutError extends Error {
  constructor() {
    super('Map source timed out');
    this.name = 'MapSourceTimeoutError';
  }
}

export function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new MapSourceTimeoutError()), timeoutMs);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function loadMapLocations(
  schoolId: string,
  { timeoutMs = MAP_SOURCE_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<MapLocation[]> {
  if (!isFirebaseConfigured() || !validId(schoolId)) throw new Error('Map source unavailable');
  // Firestore's one-shot read cannot be aborted. Stop the rest of this
  // request after its deadline instead of starting a second read or parsing
  // a late response that the caller can no longer use.
  let active = true;
  try {
    return await withTimeout(readMapLocations(schoolId, () => active), timeoutMs);
  } finally {
    active = false;
  }
}

async function readMapLocations(schoolId: string, isActive: () => boolean): Promise<MapLocation[]> {
  const db = getDb();
  let snapshot = await getDocsFromServer(collection(db, 'schools', schoolId, 'pois'));
  if (!isActive()) throw new MapSourceTimeoutError();
  // Only use the migration source after the canonical source confirms it is empty.
  if (snapshot.empty) {
    snapshot = await getDocsFromServer(
      query(collection(db, 'pois'), where('schoolId', '==', schoolId)),
    );
  }
  if (!isActive()) throw new MapSourceTimeoutError();
  return snapshot.docs
    .flatMap((entry) => {
      const place = parseCampusMapRecord(entry.id, entry.data(), schoolId);
      if (!place) return [];
      return [{
        id: place.id,
        name: place.name,
        category: place.category,
        description: place.description,
        lat: place.lat,
        lng: place.lng,
        ...(place.building ? { building: place.building } : {}),
        ...(place.floor ? { floor: place.floor } : {}),
        ...(place.facilities.length ? { facilities: place.facilities } : {}),
        ...('transitStopIds' in place ? { transitStopIds: place.transitStopIds } : {}),
      }];
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
}

function assertCurrent(uid: string, current: () => boolean) {
  if (
    !isFirebaseConfigured() ||
    !validId(uid) ||
    !current() ||
    getAuth()?.currentUser?.uid !== uid
  ) {
    throw new Error('Account changed');
  }
}

export async function loadMapFavorites(uid: string, schoolId: string): Promise<string[]> {
  assertCurrent(uid, () => true);
  if (!validId(schoolId)) throw new Error('Invalid school');
  // A stalled Firestore read must not leave the map's saved-place UI waiting
  // indefinitely. Do not fall back to another school's or user's favorites.
  const snapshot = await withTimeout(getDocsFromServer(
    query(
      collection(getDb(), 'users', uid, 'schools', schoolId, 'favorites'),
      where('type', '==', 'poi'),
    ),
  ), MAP_SOURCE_TIMEOUT_MS);
  assertCurrent(uid, () => true);
  return snapshot.docs.flatMap((entry) => {
    const data = entry.data();
    return typeof data.itemId === 'string' &&
      validId(data.itemId) &&
      entry.id === `poi_${data.itemId}` &&
      data.type === 'poi' &&
      data.schoolId === schoolId
      ? [data.itemId]
      : [];
  });
}

export async function setMapFavorite(
  uid: string,
  schoolId: string,
  location: MapLocation,
  saved: boolean,
  current: () => boolean,
): Promise<void> {
  assertCurrent(uid, current);
  if (!validId(schoolId) || !validId(location.id)) throw new Error('Invalid favorite');
  const db = getDb();
  const reference = doc(db, 'users', uid, 'schools', schoolId, 'favorites', `poi_${location.id}`);
  await runTransaction(db, async (transaction) => {
    assertCurrent(uid, current);
    const existing = await transaction.get(reference);
    assertCurrent(uid, current);
    if (!saved) {
      if (existing.exists()) transaction.delete(reference);
    } else if (!existing.exists()) {
      transaction.set(reference, {
        type: 'poi',
        itemId: location.id,
        itemTitle: location.name,
        schoolId,
        addedAt: serverTimestamp(),
      });
    }
  });
  assertCurrent(uid, current);
}

/** Finite WGS-84 point that is not the (0, 0) missing-fix sentinel. */
export function isUsableMapCoordinate(
  place: MapCoordinate | null | undefined,
): place is MapCoordinate {
  return place != null &&
    Number.isFinite(place.lat) && Math.abs(place.lat) <= 90 &&
    Number.isFinite(place.lng) && Math.abs(place.lng) <= 180 &&
    !(place.lat === 0 && place.lng === 0);
}

/** Exact physical equivalence for valid outdoor markers. Do not use a distance
 * tolerance: nearby but distinct points must remain selectable. */
export function isSameWalkingPoint(a: MapCoordinate, b: MapCoordinate): boolean {
  return isUsableMapCoordinate(a) && isUsableMapCoordinate(b) &&
    a.lat === b.lat && (
      a.lng === b.lng ||
      (a.lng === -180 && b.lng === 180) ||
      (a.lng === 180 && b.lng === -180) ||
      Math.abs(a.lat) === 90
    );
}

/** A map marker is not an entrance. Never hand a zero-distance explicit
 * origin to either external walking provider; let the provider choose or
 * confirm the actual start instead. Keep distinct nearby markers unchanged.
 */
function isDistinctWalkingOrigin(
  destination: MapCoordinate,
  origin: MapCoordinate | undefined,
): origin is MapCoordinate {
  return isUsableMapCoordinate(origin) &&
    !isSameWalkingPoint(origin, destination);
}

export function walkingDirectionsUrl(destination: MapCoordinate, origin?: MapCoordinate): string {
  return campusTripUrl(destination, isDistinctWalkingOrigin(destination, origin) ? origin : undefined, 'walking');
}

/** Opens Apple Maps walking directions to the existing marker, not a verified building entrance. */
export function appleWalkingDirectionsUrl(destination: MapCoordinate, origin?: MapCoordinate): string {
  // The documented legacy map URL also works on older iOS versions and WebViews.
  // An omitted saddr lets Maps choose the user's actual starting position.
  const parameters = new URLSearchParams({
    daddr: `${destination.lat},${destination.lng}`,
    dirflg: 'w',
  });
  if (isDistinctWalkingOrigin(destination, origin)) parameters.set('saddr', `${origin.lat},${origin.lng}`);
  return `https://maps.apple.com/?${parameters.toString()}`;
}
