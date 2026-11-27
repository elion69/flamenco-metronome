# Metronome: tap tempo and flamenco compás

A phone-first metronome web app (PWA) built to match the Interval Timer: black screen, a big
center dot inside a ring, thick controls, works offline, no install from a store.

## What it does

- **Big dot:** tap it 3 or 4 times to set the tempo (reads from the 2nd tap, averages the last 4,
  ignores a doubled tap, starts over after 2 s). Hold it to start or stop. The big play button
  also starts and stops. Settings can flip the dot to tap = start/stop, with a separate Tap button.
- **Tempo:** −5, −1, +1, +5 (hold to repeat), or type the BPM. 20 to 360 BPM. The classical
  marking (Larghissimo … Prestissimo) updates live.
- **Meters:** plain click (no accents), 2/4, 3/4, 4/4, 5/4, 6/8, 7/8 (2+2+3, 3+2+2, 2+3+2), 12/8.
- **Subdivisions:** quarter, eighths, triplets, sixteenths, dotted eighth, offbeat only, backbeat, shuffle.
- **Accents:** tap any beat on the ring to cycle normal, accent, strong, muted. Reset per meter or palo.
- **Compás mode:** a 12-count ring (12 at the top, like the reloj) with Soleá, Bulerías, Alegrías,
  Seguiriya, Fandangos de Huelva (plus a 3 and 5 variant), Tangos, Tientos, Rumba and Guajiras.
- **Sounds (made on the phone):** click, woodblock, rimshot, beep, palmas claras, palmas sordas,
  cajón bass, cajón slap, claras + bass. Pick per level, or use a kit.
- **Practice timer:** stopwatch or a countdown block (5 to 45 min, or custom), gentle chime, optional
  auto-stop. Starts with the click. Tap the clock to pause, hold to reset.
- **Trainers:** speed trainer (+X BPM every N bars or minutes, up or down, hold or start again),
  gap trainer (N bars on, M bars silent), random beat drop.
- **Presets:** save everything under a name; shows your best BPM per preset.
- **Practice log:** any session over 60 s is logged by itself (date, start, end, minutes, mode,
  palo or meter, BPM range, preset). Export as text, CSV or JSON, or share.
  Each session also goes into the shared activity outbox used by the Counter and the Interval Timer.
- Light and dark, screen awake while playing, flash and vibration on the beat, count-in,
  Bluetooth delay setting for the visuals.

## How timing works

Clicks are booked ahead on the audio clock (lookahead scheduling): ~0.2 s ahead on screen,
~4 s ahead with the screen off, re-booked instantly on any change. Times are added up from the
start time, so there is no drift. A near-silent noise bed keeps Android's audio alive with the
screen off, the same trick the Interval Timer uses.

"Keep playing when you leave the app" (Settings, on by default) also loops a 6-second, nearly
silent sound in an `<audio>` element and sets Media Session details, so Android treats the click
like music playback: it keeps going when you switch apps or open the camera, and shows a
notification with play and pause. Like any music app, it can pause other music.

## Files

- `src/metronome/` — tempo, rhythm, palos, engine, trainers, practice timer, practice log and state
  are pure modules with tests; `sounds.js`, `scheduler.js`, `wake.js`, `background.js` and `mount.js` are the browser parts.
- `src/activity/` — the shared activity log core and outbox. Keep these two files identical to
  `src/activity/` in elion69/counter and elion69/interval-timer (taken from counter 3a77c07, 11/27/26).
- `sw.js` — offline copy. `manifest.webmanifest`, `icons/` — install.

## Run it

```
npm test                 # 48 logic tests, no dependencies
python3 -m http.server   # then open http://localhost:8000
```

No build step and no packages. Deploys to GitHub Pages as-is with `.github/workflows/pages.yml`.
