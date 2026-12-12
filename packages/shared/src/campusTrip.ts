import type { CampusCoordinate } from './campusGeo';

export const travelModes = [
  { value: 'walking', label: '步行' },
  { value: 'transit', label: '大眾運輸' },
  { value: 'driving', label: '開車' },
  { value: 'bicycling', label: '自行車' },
] as const;
export type TravelMode = (typeof travelModes)[number]['value'];

/** Google Maps chooses the origin when the user hasn't selected one in nuni. */
export function campusTripUrl(
  destination: CampusCoordinate,
  origin: CampusCoordinate | undefined,
  mode: TravelMode,
) {
  const params = new URLSearchParams({
    api: '1',
    destination: `${destination.lat},${destination.lng}`,
    travelmode: mode,
  });
  if (origin) params.set('origin', `${origin.lat},${origin.lng}`);
  return `https://www.google.com/maps/dir/?${params}`;
}
