/** New York City: south, west, north, east. */
export const NYC_BBOX: [number, number, number, number] = [40.4774, -74.2591, 40.9176, -73.7004];

export function inNyc(lat: number, lng: number): boolean {
  const [s, w, n, e] = NYC_BBOX;
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= s && lat <= n && lng >= w && lng <= e;
}

/** Great-circle distance in meters. */
export function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

/**
 * Single-linkage clustering: points closer than `maxM` to any member join its group.
 * Returns groups of indexes, each sorted, groups ordered by first index. O(n^2), fine
 * for a city's few thousand pitches.
 */
export function clusterByDistance(points: Array<{ lat: number; lng: number }>, maxM: number): number[][] {
  const parent = points.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      if (haversineM(points[i].lat, points[i].lng, points[j].lat, points[j].lng) <= maxM) {
        parent[find(j)] = find(i);
      }
    }
  }
  const groups = new Map<number, number[]>();
  points.forEach((_, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), i]);
  });
  return [...groups.values()].sort((a, b) => a[0] - b[0]);
}
