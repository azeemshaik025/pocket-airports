# Pocket Airports

Live miniatures of Delhi, Mumbai and Bengaluru airports, with real aircraft and real weather: [pocket-airports.vercel.app](https://pocket-airports.vercel.app).

![Pocket Airports](public/og.jpg)

## Run it locally

With Node 24 or later:

```sh
npm start
```

Open http://localhost:8080.

## Add an airport

1. Add an entry to `AIRPORTS` in `public/airports.js`, keyed by a short lowercase code:
   - `code`: the same as the key
   - `icao`: ICAO code
   - `city`, `local`: the city's name, in English and as its own signs write it
   - `full`: the airport's full name
   - `lat`, `lon`: reference point
   - `fieldFt`: field elevation in feet
   - `bbox`: the area to bake, as south, west, north, east
   - `home`: where the camera starts, in metres east and south of the reference point
   - `zoom`: how close the camera starts
   - `towers` (optional): control towers OpenStreetMap maps only by their base, each `{ x, z, h }` in metres
2. Add the code to `NARROW` and `WIDE` in `public/parked.js`: which aircraft types and airlines fill its stands. An airline with no colours yet goes in `AIRLINES` in `public/airliner.js`.
3. Add the code to the rewrite in `vercel.json`.
4. Run `node bake.mjs <code>`. It writes `airport.json` and the smaller `page.json` to `public/airports/<code>/`. `node page.mjs` rewrites every `page.json` from its `airport.json`.
5. Run `node paint.mjs`, open `http://localhost:8092/paint.html?airport=<code>` and wait for the tab title to read "painted". This takes two to four minutes, and the tiles land in `public/airports/<code>/tiles/`.
6. Do the same with `&night` added to the address. Day and night share one tile grid, so after changing `bbox`, paint both again.
7. Run `npm run check`.

To look around the scene without painting, open `http://localhost:8092/paint.html?airport=<code>&preview&x=-1500&z=720&mpp=0.36`.

## Credits

Inspired by [Tiny SFO](https://tinysfo.com) by Eliot Hertenstein.

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, fetched through the Overpass API
- Live aircraft from [adsb.fi](https://adsb.fi)
- Weather from [aviationweather.gov](https://aviationweather.gov)
- Routes from [VRS standing data](https://github.com/vradarserver/standing-data)
- Airport names from [OurAirports](https://ourairports.com)
- Icon from [Phosphor](https://phosphoricons.com) (MIT)
- 3D rendering with [three.js](https://threejs.org)
- Anek typefaces from [Google Fonts](https://fonts.google.com)

## License

The code is under the [MIT license](LICENSE). The map data and the painted map images in `public/airports/` come from OpenStreetMap and stay under the [Open Database License](https://opendatacommons.org/licenses/odbl/). Other data and assets keep their own terms.
