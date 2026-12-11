# Hair Challenge · Kiosk Game

Walk-up kiosk game built from `Hair Challenge Game (2).html`.
Built with Next.js, React, TypeScript and Tailwind CSS.

Players tap **TAP TO PLAY** to start; no login is needed.
There are 3 stages (**Hair Fall → Damage → Dullness**).
In each stage, images move fast across a reel, and the player has 15 seconds to tap **STOP**.
If the reel stops on the matching image, the player moves to the next stage.
Players who clear all 3 stages win: the screen says they are eligible for a complimentary hair spa treatment, with fireworks.

## How winners are picked

Each STOP is a random draw (secure random numbers in the browser), so tap timing doesn't matter.
The organiser sets the overall **win rate** (default 6%), and each stage uses the cube root of that (6% → about 39.1% per stage).
Each kiosk also has a **prize limit**. Once it is reached, players who clear all 3 stages see a "prizes all claimed" message instead.

The whole game runs in the browser with no server or database.
Settings and counters are saved on each kiosk, in that browser's local storage.
To share 600 prizes across several kiosks, give each one part of the total, for example 150 each for 4 kiosks.

## Staff screen

To open the staff screen, tap the **top-left corner of the game screen 5 times**, or go to `/admin`.
The default PIN is `1234`.

From the staff screen you can:
- set the win rate and this kiosk's prize limit
- see plays, winners and prizes left
- reset the counters

To change the PIN, set `NEXT_PUBLIC_ADMIN_PIN` in the Vercel project's environment variables, then redeploy.

## Run

```bash
npm install
npm run dev          # http://localhost:3000
npm run build && npm start
```

On Vercel it deploys as-is. No extra setup is needed.

## Kiosk setup

Open the site full screen in kiosk mode on each device:

```
msedge.exe --kiosk https://your-site.vercel.app --edge-kiosk-type=fullscreen --no-first-run
chrome.exe --kiosk --noerrdialogs --disable-pinch https://your-site.vercel.app
```

## Files

| Path | Purpose |
| --- | --- |
| `src/components/KioskGame.tsx` | Game screens: start → 3 stages → result |
| `src/components/Reel.tsx` | Fast-moving image reel |
| `src/components/AdminPanel.tsx` | Staff screen |
| `src/lib/game.ts` | Random draws, win rate, prize limit, saved counters |
| `src/lib/config.ts` | Stages, timings, default win rate and prize limit |
