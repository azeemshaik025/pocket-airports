// The airports this site models. Everything specific to one airport lives here; the rest works on any of them.
// `bbox` (south, west, north, east) is the area baked from OSM and painted; `home` is where the camera first looks, in
// metres east and south of the reference point, and `zoom` how close, enough to fill a 16:9 screen with the airport.
// `local` is the city's name as its own signs write it. `towers` are control towers OSM maps only by their base, in the same metres.
export const AIRPORTS = {
  del: {
    code: 'del', icao: 'VIDP', city: 'Delhi', local: 'दिल्ली', full: "Delhi's Indira Gandhi International Airport",
    lat: 28.5665, lon: 77.1031, fieldFt: 777, bbox: [28.525, 77.045, 28.600, 77.140], home: [-900, 1300], zoom: 1.6,
    towers: [{ x: -1048, z: 1144, h: 102 }],
  },
  bom: {
    code: 'bom', icao: 'VABB', city: 'Mumbai', local: 'मुंबई', full: "Mumbai's Chhatrapati Shivaji Maharaj International Airport",
    lat: 19.0887, lon: 72.8679, fieldFt: 39, bbox: [19.045, 72.815, 19.135, 72.925], home: [-700, -100], zoom: 2.2,
  },
  blr: {
    code: 'blr', icao: 'VOBL', city: 'Bengaluru', local: 'ಬೆಂಗಳೂರು', full: "Bengaluru's Kempegowda International Airport",
    lat: 13.1979, lon: 77.7063, fieldFt: 3000, bbox: [13.155, 77.655, 13.245, 77.760], home: [200, 0], zoom: 1.6,
  },
};

export const airportFor = code => AIRPORTS[code] ?? AIRPORTS.del;

// A flat projection around the airport's reference point: x metres east, z metres south (three.js y is up).
export function projector(a) {
  const kx = Math.cos(a.lat * Math.PI / 180) * 111320, kz = 110540;
  return (lat, lon) => [(lon - a.lon) * kx, -(lat - a.lat) * kz];
}

// The baked area in those metres, grown by `margin` for OSM ways that run past its edge.
export function extent(a, margin = 0) {
  const p = projector(a), [x0, z1] = p(a.bbox[0], a.bbox[1]), [x1, z0] = p(a.bbox[2], a.bbox[3]);
  return { x0: x0 - margin, x1: x1 + margin, z0: z0 - margin, z1: z1 + margin };
}
