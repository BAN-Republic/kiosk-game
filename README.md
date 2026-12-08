# Hair Challenge · Kiosk Game

Walk-up kiosk game built from `Hair Challenge Game (2).html`.
Built with Next.js 15 (App Router), React 19, TypeScript and Tailwind CSS v4.

Each player plays 3 image-reel stages (**Hair Fall → Damage → Dullness**), with 10 seconds per stage.
Tapping **STOP** asks the server for the result, and the reel lands on the matching image or a wrong one.
Clearing all 3 stages wins a prize and shows a 6-character claim code.

## How it works

```
 Kiosk screens (Chrome/Edge kiosk mode)  ──LAN──►  One Next.js server (this app)
   full-screen touch UI                             • secure RNG decides each STOP
                                                    • shared 600-prize counter (atomic)
                                                    • adaptive daily quota controller
                                                    • state saved to data/state.json
```

- **Result decided by the server only.** When STOP is tapped, the outcome comes from `crypto` on the server. Tap timing has no effect, and a kiosk cannot fake a win.
- **Hard cap of 600 prizes.** All kiosks share one counter. Once it reaches 0, a player who clears all 3 stages gets a "prizes all claimed" screen instead of a prize.
- **Adaptive probability** (default): `p(t) = clamp(Q_rem / N̂_rem, 0, 0.5)` and `p(stage) = p^(1/3)`.
  - Each day has a quota based on the 10-day forecast, with weekends getting more.
  - Unused quota rolls over to the next day.
  - `N̂_rem` mixes the forecast crowd with the live play count, using the venue opening hours.
- **Fixed mode** keeps a constant per-stage chance instead. The default is 39.1%, which gives about 6% overall.
- The server also checks the stage order and the 10-second deadline (plus a grace period), so a stale or replayed STOP is rejected.

## Two ways to host it

| | Venue LAN server | Vercel |
| --- | --- | --- |
| Where state lives | `data/state.json` on that machine | Upstash Redis |
| Internet needed at the venue | No | Yes, on every kiosk, all event long |
| Setup | `npm run kiosk` on one PC | Add Upstash Redis to the Vercel project |

The app picks the storage on its own: Redis when its environment variables are set, otherwise the local file.
On Vercel with no Redis, kiosks show "Game paused" and the staff console explains why, rather than handing out prizes from a counter that isn't shared.

### Deploying on Vercel

1. In the Vercel project, open **Storage → Create Database → Upstash (Redis)** and connect it to this project.
   This sets `KV_REST_API_URL` and `KV_REST_API_TOKEN` for you. `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` also work.
2. Under **Settings → Environment Variables**, add:
   - `ADMIN_PIN`: your staff PIN
   - `EVENT_TIMEZONE`: the venue's time zone, for example `Asia/Colombo`. Vercel servers run on UTC, so without this the event days and opening hours are wrong. You can also change it later in `/admin`.
3. Redeploy.
4. Open `/admin` and check that it says **Storage: Upstash Redis**.

The prize cap is enforced inside Redis by one atomic script, so it holds across all of Vercel's server instances.

## Run

```bash
npm install
npm run build
npm run kiosk        # next start on 0.0.0.0:3000 (reachable from other kiosks on the LAN)
```

For development: `npm run dev` → http://localhost:3000

### Admin PIN

The staff console is at `/admin`. To open it from the kiosk screen, tap the **top-left corner 5 times**.
The default PIN is `1234`. Set your own PIN before the event:

```bash
# PowerShell
$env:ADMIN_PIN="739215"; npm run kiosk
```

The staff console lets you:
- pause or resume all kiosks
- switch between adaptive and fixed mode and set the fixed per-stage chance
- set the event start date and opening hours
- see plays, stage clears and winners for each day against the quota
- check prize codes at the counter
- set this screen's kiosk ID
- reset all counters (you must type `RESET` first)

## Kiosk setup (each screen)

Point each kiosk browser at the server's LAN address, for example `http://192.168.1.50:3000`.

**Windows (Edge):**
```
msedge.exe --kiosk http://192.168.1.50:3000 --edge-kiosk-type=fullscreen --no-first-run
```
**Chrome:**
```
chrome.exe --kiosk --noerrdialogs --disable-pinch --overscroll-history-navigation=0 http://192.168.1.50:3000
```

The game UI:
- has zoom and right-click disabled, and blocks text selection and image dragging
- requests a screen wake lock and full screen on the first tap
- returns to the attract screen 12 seconds after each result
- shows a "Please wait" screen and retries if it loses connection to the server

It scales to both portrait (1080×1920) and landscape (1920×1080) screens.

## Files

| Path | Purpose |
| --- | --- |
| `src/lib/engine.ts` | Server engine: RNG, adaptive p, stage checks, venue clock |
| `src/lib/store.ts` | Storage: file backend (LAN) and Upstash Redis backend (Vercel) |
| `src/lib/config.ts` | Stages, 10-day forecast, quotas, timings |
| `src/app/api/*` | `play/start`, `play/stop`, `play/timeout`, `status`, `admin` |
| `src/components/KioskGame.tsx` | Kiosk UI: attract → 3 stages → result |
| `src/components/Reel.tsx` | Animated image reel (lands on the image the server picked) |
| `src/components/AdminPanel.tsx` | Staff console |
| `data/state.json` | Live counters and winner codes (back this up during the event) |

> In file mode, run **one** server process. The counter is atomic only inside that one process. For anything serverless or multi-instance, use Redis.
