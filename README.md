# Pawnee Letters 🍩

A Parks & Rec–themed [Love Letter](https://en.wikipedia.org/wiki/Love_Letter_(card_game))-format card game. Pure static site — GitHub Pages serves it, no backend.

## Play

1. Open the game, type a room code, **Create game** (you're the host).
2. Friends open the same page, type your code, **Join** — anonymous guest names auto-generated (`Guest-Ron-A` style), no login. 2–4 players.
3. Host hits **Start**. Everyone gets 1 face-down card; on your turn you auto-draw to 2, then play one. Effects fire on play.
4. Round ends when the deck runs dry or everyone else is out; highest remaining card wins the round (ties → discard-pile sum). First to **3 Treats** wins the night.
5. Alone? **Solo practice** on the landing page: you vs 2 table bots, no broker needed after load — good for learning the cards on a phone.

**Cards** (24-card deck, 12 card names): Andy/Jerry/Burt (guess-a-card duels), April (peek), Ron (compare-and-out), Donna (shield), Leslie & Tammy (force redraw), Ben + Chris (play one holding the other = instant round win), Perversive Peter (trade hands), Pit Gopher (playing it = you're out).

## How it works

- `engine.js` — the rules, no DOM. Same file runs the host tab and validates everything. Self-tested with thousands of random bot games (`tests/engine.test.cjs`).
- `app.js` — the host tab is authoritative: it runs the engine, applies plays, broadcasts state. Other tabs render the broadcast and forward your taps. Transport is MQTT-over-WebSockets through public brokers (EMQX → HiveMQ → Mosquitto fallback chain), one topic per room. There is no server to rent or run.
- Anonymous guests = a random browser id + your display name, kept in localStorage only.

## Known limits (by design — this is a party game among friends)

- **Host-dependent**: if the host tab closes, the table stops. Anyone can start a new room.
- **Trusted table**: game state is sent to the room topic; a player willing to open devtools could see hidden hands, and a malicious client could spoof MQTT on the public broker. Fine for friends; don't wager on it.
- AFK players auto-play after 25s so tables keep moving.

Fan project, non-commercial. Love Letter is © Alderac Entertainment Group / Z-Man Games; Parks & Rec is © NBC. Made for fun.
