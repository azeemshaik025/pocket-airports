// Aircraft sizes, shared by the page's models and the server's choice of stand.
// ICAO type -> [length m, wingspan m, fuselage radius m, layout]
const TYPES = {
  A319: [33.8, 35.8, 2, 'jet'], A320: [37.6, 35.8, 2, 'jet'], A20N: [37.6, 35.8, 2, 'jet'], A321: [44.5, 35.8, 2, 'jet'], A21N: [44.5, 35.8, 2, 'jet'],
  B737: [33.6, 34.3, 1.9, 'jet'], B738: [39.5, 35.8, 1.9, 'jet'], B38M: [39.5, 35.9, 1.9, 'jet'], B739: [42.1, 35.8, 1.9, 'jet'], B39M: [42.2, 35.9, 1.9, 'jet'],
  B752: [47.3, 38, 1.9, 'jet'], B763: [54.9, 47.6, 2.5, 'jet'], B772: [63.7, 60.9, 3.1, 'jet'], B77L: [63.7, 64.8, 3.1, 'jet'], B77W: [73.9, 64.8, 3.1, 'jet'],
  B788: [56.7, 60.1, 2.9, 'jet'], B789: [62.8, 60.1, 2.9, 'jet'], B78X: [68.3, 60.1, 2.9, 'jet'],
  A332: [58.8, 60.3, 2.8, 'jet'], A333: [63.7, 60.3, 2.8, 'jet'], A339: [63.7, 64, 2.8, 'jet'], A359: [66.8, 64.8, 3, 'jet'], A35K: [73.8, 64.8, 3, 'jet'],
  A388: [72.7, 79.8, 3.6, 'quad'], B744: [70.7, 64.4, 3.2, 'quad'], B748: [76.3, 68.4, 3.2, 'quad'], A346: [75.4, 63.5, 2.8, 'quad'],
  AT72: [27.2, 27.1, 1.4, 'prop'], AT76: [27.2, 27.1, 1.4, 'prop'], AT45: [22.7, 24.6, 1.4, 'prop'], DH8D: [32.8, 28.4, 1.35, 'prop'],
  E170: [29.9, 26, 1.5, 'jet'], E75L: [31.7, 28.7, 1.5, 'jet'], E190: [36.2, 28.7, 1.5, 'jet'], CRJ2: [26.8, 21.2, 1.35, 'rear'], CRJ7: [32.5, 23.2, 1.35, 'rear'],
};
const BY_CATEGORY = { A1: [9, 11, 0.7, 'prop'], A2: [16, 17, 1, 'rear'], A3: TYPES.A320, A4: TYPES.B752, A5: TYPES.B77W, A7: [13, 11, 1.1, 'heli'] };
const BIZJET = /^(GL[0-9EF]|GA[2-8]|CL[36]|C5|C6|C7|FA[5-8X]|F2TH|F900|E[35]5P|LJ|H25|PC24|C25)/;

export function dimsOf(type, cat) {
  if (cat?.startsWith('C')) return [7, 2.6, 1, 'vehicle'];
  return TYPES[type] ?? (BIZJET.test(type) ? [24, 25, 1.2, 'rear'] : BY_CATEGORY[cat] ?? TYPES.A320);
}
