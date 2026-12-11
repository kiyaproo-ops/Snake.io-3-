# Snake Arena - real-time multiplayer snake on GitHub Pages

100% static (HTML + CSS + vanilla JS). Networking is MQTT over secure WebSocket (MQTT.js from a CDN) through public brokers. The host's browser runs the whole simulation; guests only send inputs and render what they receive. Up to 5 humans, no bots.

## Deploy on GitHub Pages

1. Create a new **public** repository on GitHub (e.g. `snake-arena`).
2. Click **Add file -> Upload files** and drag in `index.html`, `style.css`, `game.js`, `network.js` (and this README). Commit to `main`.
3. Open **Settings -> Pages**. Under **Build and deployment** choose **Source: Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**.
4. Wait 1-2 minutes, then open `https://USERNAME.github.io/REPO` (replace USERNAME and REPO).

Local test without GitHub: `python3 -m http.server 8000` in the folder, then open `http://localhost:8000`.

## Testing guide

1. Open the link on device/window A, click **Create Room**. A 4-digit code appears (use **Copy**).
2. Open the link on device/window B (up to 4 more), click **Join Room**, enter the code, **Join**.
3. Everyone appears in the lobby; edit your name in the lobby. Only the host sees **Start Game**.
4. Host presses **Start Game**. Steer with the mouse (or drag on touch), boost with Space / click / the on-screen button.

Things to try:
- A 6th player joining -> "Room is full".
- Wrong or unused code -> "Room not found".
- A guest closes the tab -> their snake turns into orbs for everyone.
- The host closes the tab -> guests see "Host left the game" and return home.
- Joining after the game started works if a slot is free.
- Language button (top right) switches English / Persian (RTL).
- Shareable link: `https://USERNAME.github.io/REPO/?join=1234` pre-fills the code.

Tips:
- **Use separate windows side by side, not background tabs.** Browsers throttle hidden tabs; the host simulation uses a Web Worker timer to keep running, but guests in hidden tabs may still render slowly.
- Every player must reach one of the same brokers. The host uses the first broker that connects; guests scan the list until they find the room. The status pill (top center) shows the broker in use. If a guest's network blocks the host's broker, the guest sees "Room not found".
- Public brokers are shared and best-effort; do not put anything private on them.

## Protocol (compact JSON arrays)

Topics, under the random prefix `zq7k3x/snake4/<ROOM>/`: `state` (host to all), `in/<playerId>` (guest to host), `presence` (retained). Last Will: host -> retained `{c:0}` on presence; guest -> `["b"]` on its own `in/` topic.

| Direction | Message |
|---|---|
| guest -> host | `["j",name]` join, `["i",angle*100,boost]` input (on change + every 250 ms), `["k"]` lobby keepalive, `["n",name]`, `["r"]` respawn, `["b"]` bye |
| host -> all | `["S",seq,snakes,addedOrbs,removedOrbIds]` at 20 Hz (body points delta-encoded), `["O",orbs]` full orb snapshot every 3 s, `["L",started,roster]`, `["G",R]` start, `["a",pid,slot]` / `["d",pid,reason]` accept / deny, `["D",slot,score,killer]` death, `["X"]` host left |

Heartbeat timeout is 5 s on both sides as a backup to Last Will.

## Rules and where they live (`game.js`)

| Tag | Rule | Where |
|---|---|---|
| R01 | Arena, border, camera zoom-out, minimap | `draw`, `drawMinimap` |
| R02 | Mouse/touch steering, Space/click/button boost | `setupInput` |
| R03 | Constant movement, limited turn rate | `stepSnake` |
| R04 | Fixed orb count, respawn | `spawnNatural`, `simTick` |
| R05 | Eat to grow / score | `eatOrbs`, `scoreOf` |
| R06 | Boost shrinks, drops orbs, off at min length | `stepSnake` |
| R07 | Head vs other body kills; own body safe | `checkCollisions` |
| R08 | Head-to-head: **both die** | `checkCollisions` |
| R09 | Border kills | `checkCollisions` |
| R10 | Death -> larger orbs along body, killer gets no points | `killSnake` |
| R11 | Score/length + leaderboard | `updateScore`, `updateLeaderboard` |
| R12 | Game Over, respawn at safe spot | `onLocalDeath`, `respawn`, `spawnSnake` |
| R13 | Visuals | `drawSnake`, `makeOrbSprite`, grid in `draw` |
| R14 | Culling, guest interpolation | `buildView`, `drawSnake` |
| R15 | Responsive, touch, RTL/EN | `style.css`, `I18N`, `applyLang` |
| R16 | Rooms, errors, lobby, leave handling | `createRoom`, `joinRoom`, `handleJoin`, `removePlayer`, `network.js` |
