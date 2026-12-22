# Pocket Airports

Live miniatures of Indian airports, one page each: real aircraft, real weather, drawn as a tilted diorama. Delhi IGI is at `/` (and `/del`), Mumbai CSMIA at `/bom`, Bengaluru Kempegowda at `/blr`. Each airport is one entry in `public/airports.js`; its data and painted tiles live in `public/airports/<code>/`.

## Parity map

| tinysfo | Pocket Airports | Phase |
|---|---|---|
| Painted oblique tiles + height maps, parallel 45° view | Tiles painted by `public/paint.js` from our own OSM scene: textured ground, aprons, runway, taxiway and road markings, stands with ground equipment, terminals, hangars, control towers and city blocks modelled by `structures.js`, residential lanes lined with houses where OSM maps the lane but not its buildings (illustrative, like the trees), trees, parked cars; soft shadows, ambient occlusion and inked edges, supersampled 2×. Three levels (4, 1.2 and 0.36 m/px, 0.18 near stands), a day set and a night set, about 2,000 tiles each. The page lays them under live aircraft from one fixed 45° direction and keeps buildings as invisible depth, so aircraft still pass behind them | 1 |
| Live aircraft from adsb.fi | Same feed, 25 nm around VIDP, polled every 2 s by the server | 1 |
| Motion (`motion.js`): drawn a few seconds behind, curve between reports, bounded easing | `public/motion.js`, drawn 8 s behind, since a report takes up to about 7 s to reach the page through the server and the CDN. Reports are good to a few metres sideways, but their times put them 40 m out along the way, so they give the path and the aircraft moves along it with weight: at the speed and climb it reports, leaning at most 6% faster or slower (25% on the ground) towards where the reports put it, never backwards, gaining or losing at most 1.2 m/s² in the air and 2.5 m/s² on the ground. It flares below about 10 m, flies nose up to its path and banks as its turn needs. The page clock follows the freshest feed answer, never a stale cached one, and catches up at most 5% faster than real time. On the ground a frozen reported track gives way to the way the aircraft actually moved. Aircraft taxiing are drawn on the taxiway centre lines, rounding their corners, by the shortest way between two reports and straight on past the last, so a gap in reception never takes one across the grass. Ground aircraft coast 8 s before slowing, since ground reception drops for 10 s and more; an arrival lost on final lands where its descent meets the ground and rolls out about 1.5 km | 1 |
| 3D aircraft wearing AI-painted livery sheets, three tones, outline pass | Models lofted from each type's dimensions (`airliner.js`): drooped nose, swept tail, aerofoil wings with sharklets or raked tips, engines with fans, landing gear below 450 m. A livery sheet drawn in code per airline (plan and both sides), in its colours and name, never its logo. Three-tone toon shading, inverted-hull outline | 1 |
| Jet bridges that dock | From OSM `aeroway=jet_bridge` (106 at Delhi); the nearest free bridge swings to a parked airliner's forward door (two for a widebody) at 1.2 m/s and back when it leaves (`jetways.js`, `docking.js`) | 1 |
| Pushback tugs | Ground motion more than 110° from the nose is a pushback, drawn tail first; a tug rides the towbar, stays 15 s after the push, then drives off | 1 |
| Parked aircraft kept on stands | 190 stands: OSM `parking_position` plus one made for every jet bridge without a mapped stand. An aircraft heard stopping on a stand is parked there; an arrival unheard on the ground for 15 s is drawn taxiing on along the taxiways to the nearest free stand that fits its wingspan and parked there (`gates.mjs`). Each running server guesses for itself, so the page keeps to the first guess it is shown while that one goes on (`believes` in `motion.js`). Kept 12 h, saved to disk | 1 |
| Full gates | `parked.js` and `scenery.js` fill about three stands in four with illustrative aircraft, since crews switch transponders off on stand. They carry no label, are not counted or listed, take no clicks, and make way when a live aircraft turns in; the page says they are scenery | 1 |
| Cloud ring, marine layer | Clouds around the frame in one shader pass (`sky.js`), sliding past the ground as the map moves. Mist from METAR visibility drifts over the painting only, never over aircraft, and is capped so the airport stays readable at any visibility | 1 |
| Day and night, runway and building lights | Real sun position for each airport. The day and night paintings blend per pixel between 1° above and 7° below the horizon, with a warm tint around sunrise and sunset; light changes colour but never drops too low to see by. Runway, approach, PAPI, taxiway, vehicle and aircraft lights are drawn live | 1 |
| Flight info from flysfo.com | Route from VRS standing data, airport names from OurAirports; no gates | 1 |
| ATIS | METAR from aviationweather.gov | 1 |
| Search, info panel, attribution | A board of every aircraft heard, nearest first, filtered by the search box; picking a row flies to the aircraft. Styled as an Indian terminal sign | 1 |
| BART, Caltrain | Delhi Airport Express line from DMRC GTFS timetable, estimated positions | 2 |
| Collection, achievements, TV mode | Same ideas | 2 |
| SID and STAR paths | Drawn from AIP India charts | 3 |
| Highway traffic | Illustrative cars, auto-rickshaws, DTC buses and trucks on the main roads, keeping left, lamps at night | 1 |
| Marshallers, ops trucks | Ground equipment painted beside every stand; moving marshallers and ops trucks not yet | 3 |
| ATC transcripts | No public VIDP feed; skipped | - |

## Known limits

- Community ADS-B coverage in India is thin. At 03:23 IST adsb.fi saw 12 aircraft within 25 nm of Delhi and 68 at SFO at the same moment. A receiver near the airport (RTL-SDR + Raspberry Pi, about ₹5k) fixes this for everyone.
- adsb.fi asks for at most 1 request per second. Each airport is polled at most every 2 s while someone watches it, and airports take turns so the server never asks more than once a second.
- Routes keyed by callsign miss non-numeric callsigns (`IGO59CH`); the card shows no route for those.
- OSM maps Delhi's lanes far better than its houses. About 37,000 of the houses in the painting are placed along mapped lanes, not mapped themselves.
- Mumbai's coverage on adsb.fi is thinner still: at 16:30 IST on 2026-11-29 it saw 3 aircraft within 25 nm of BOM against 20 or more at Delhi.
- The sea is built from OSM coastline lines (`coast.mjs`); an island wholly inside the baked box would show as sea.
- Gate assignments at Delhi are not public, so the stand an arrival is taxied to after it goes quiet is a guess; the card says "estimated".
- OSM maps Delhi's control tower only as a round 16 m building beside T3. It is drawn 102 m tall there (`towers` in `airports.js`); Mumbai's tower is not drawn, since its place is not mapped.

## Deployment

Vercel builds from `main`: `public/` as static files and `api/state.js` as the one function, in Mumbai (`bom1`). The request that finds the feed more than 2 s old refreshes it, and the CDN shares each answer for 2 s, so adsb.fi is only asked while someone is watching. Parked aircraft are kept in one public Vercel Blob file (`keeper.mjs`), written only when they change and at most once an hour: under 750 of the Hobby plan's 2,000 monthly uploads, with reads served from the CDN cache. Both airports share that one file, so adding an airport does not add writes. Locally, `npm start` serves the same way and keeps each airport's parked aircraft in `data/<code>/parked.json`.

## Adding an airport

The steps, painting the tiles included, are in the [README](../README.md#add-an-airport).
