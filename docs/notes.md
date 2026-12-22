# QA notes, 2 December 2026

A pass over the local build in Chrome at 2560 × 1269 and in a 390 × 844 frame, on all three airports by day
(`?hour=12`) and by night (`?hour=21`).

What works: load in 1.7 s and 2.2 MB, 60 fps, 72 of 72 requests answered 200, no console errors from the page,
search, the card, the airport switcher, close zoom with no seams or late tiles, and motion: 1,444 frames of every
label sampled with no frame moving backwards and no jumps.

## 1. Zooming while following drops the aircraft

Scrolling while Follow is on turns Follow off and pulls the view toward the cursor: a plane centred at 1280,659 ended
at 1505,557 after five wheel ticks.

Cause: `app.js` stops following on every OrbitControls `start` event, and a wheel tick sends one. `zoomToCursor` then
moves the view toward the pointer, away from the aircraft.

Fix: stop following only when a drag pans (`controls.state` is PAN or TOUCH_PAN), and zoom around the centre while
following. Fixed: after five wheel ticks the plane stays at 1280,623 and Follow stays on; a drag still turns it off.

## 2. Panning or zooming out shows a grey void past the painting

Dragging west from the home view, or zooming out on a wide screen, reaches the edge of the painted tiles: a hard
vertical line with flat grey beyond.

Cause: the camera's centre is kept inside the OSM box grown by 2,500 m, while the painting covers only 400 m past it,
and the clamp ignores how much ground the screen shows around that centre.

Fix: keep the ground the screen covers, less the outer fifth under the cloud ring, inside the painted box
(`extent(A, 400)`, as `paint.js` paints it), and raise `minZoom` until the screen fits. Fixed: zoomed fully out and
dragged to each side, the painting reaches every edge.

## 3. Night floodlights look like polka dots

By night every apron is ringed with separate tan blobs, and half of each blob lies on the grass outside the apron.
Worst at Bengaluru, also at Delhi and Mumbai.

Cause: `pools()` in `detail.js` puts a 58 m pool every 130 m on the apron outline, so pools never touch, and centres
them on the edge.

Fix: drop the apron pools; the apron is already lit evenly through its emissive material. Fixed and the three night
sets repainted. Delhi's day set is repainted too: its tile grid had moved one column since it was painted, and day and
night share one grid.

## 4. Labels pile up where aircraft cluster

At Delhi T3 four labels (ACA43, AIC1DZ, UAL82, VT-IFK) overlap into one unreadable block.

Cause: every moving aircraft shows its label wherever it lands. Worse, `Fleet.tick` hid labels through
`style.display`, which three's CSS2DRenderer resets every frame, so parked aircraft and ground vehicles showed labels
too.

Fix: hide labels through `label.visible`, and each frame leave off a label that would cover one already placed,
placing the selected aircraft first, then those in the air. Fixed: no overlapping labels in 10 samples at 390, 1400 and
2560 px wide.

## 5. Mumbai is empty

Mumbai shows 0 flying, 0 on the ground. adsb.fi reports one aircraft within 250 nm of BOM at midnight local time;
Delhi's 25 nm has 16. adsb.lol sees 3 near Mumbai, airplanes.live none.

Cause: no volunteer receivers near Mumbai feed adsb.fi. The code is fine.

Fix now: say so on the page when the feed is empty instead of showing zeros. Done; coverage came back during the
pass (3 flying, 2 on the ground), so the message is untested live. Later, if wanted: merge adsb.lol as a
second feed, which adds a few aircraft at Mumbai for one more upstream request per poll.

## 6. Phone: the panel and the card leave a third of the screen

At 390 × 844 the panel takes the top 300 px and the card the bottom 240 px. The hint reads "scroll to zoom" on a
touch screen.

Fix: on narrow screens hide the panel's description and details while the card is open, and say "pinch to zoom" on
touch screens. Fixed: with a card open the panel keeps its title and switcher. The touch hint needs a real phone to
see.

## 7. Search by city finds only aircraft with a known route

"mumbai" found nothing while 7 of 15 Delhi aircraft had routes. Not a bug: VRS has no route for the other callsigns.
No change.

## 8. Following an aircraft past the map whites out the view

Found while fixing 2. Following an aircraft outside the area the camera may reach, the view turned white within
seconds.

Cause: the follow loop moved the camera and its target together, then the clamp pulled the target back alone, so the
camera drifted further away every frame and fog, which thickens with distance, covered everything.

Fix: move the camera with every clamp of its target, and clamp the ground beyond an aircraft aloft rather than the
aircraft itself. Fixed: after 8 s following AIC1JT at 9,200 ft the view is clear and parked at the map's edge.

## 9. An arrival lost on final flies on past the airport

Reported after the deploy: IGO1702 drawn in the fields beyond the west end of the runway, still moving.

Cause: receivers lose most arrivals just before touchdown. The server keeps sending the last airborne report for up to
60 s, and gate inference only takes over aircraft last heard on the ground. The page coasted the aircraft at its last
velocity: its descent stopped after 30 s, and once on the ground it carried on at landing speed, 3.5 km past
touchdown 90 s later.

Fix: in `coast()`, a descent that reaches the ground is a landing: the aircraft touches down there and slows by e
every 15 s, about 1 km of rollout from 133 kt. `check.mjs` covers it.

## 10. The page opens too far out

The opening zoom was 1.1, raised to the 1.2 minimum on a 16:9 screen, which shows the whole painted map.

Fix: each airport has its own opening `zoom` in `airports.js`, enough to fill a 16:9 screen with the airport (1.6
for Delhi and Bengaluru, 2.2 for Mumbai), scaled down on narrower screens so a phone still shows the airport.

