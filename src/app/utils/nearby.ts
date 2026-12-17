// The order of the professionals on the home and on the map: first the ones that have an address near the client (the closest
// first), then the ones that only go to the client's home in the client's city (the best rating first), then the ones that have
// an address far away (the closest first). Nobody is left out: the list is not cut.
type Nearby = { located: boolean; distanceKm: number | null; rating: number };

// Up to this distance an address counts as near
export const NEAR_KM = 50;

// A professional without a distance (the position of the client is not known) goes after the ones that have it, in the order
// she came in
const byDistance = (a: Nearby, b: Nearby) => {
  if (a.distanceKm === null && b.distanceKm === null) return 0;
  if (a.distanceKm === null) return 1;
  if (b.distanceKm === null) return -1;
  return a.distanceKm - b.distanceKm;
};

const isFar = (item: Nearby) =>
  item.located && item.distanceKm !== null && item.distanceKm > NEAR_KM;

export const nearbyOrder = <T extends Nearby>(list: T[]) => [
  ...list.filter((item) => item.located && !isFar(item)).sort(byDistance),
  ...list.filter((item) => !item.located).sort((a, b) => b.rating - a.rating),
  ...list.filter(isFar).sort(byDistance),
];
