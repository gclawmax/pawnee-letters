# Pawnee Letters 🍩

A Parks & Rec–themed [Love Letter](https://en.wikipedia.org/wiki/Love_Letter_(card_game))-format card game. Pure static site — GitHub Pages serves it, no backend.

## Play

1. Open the game, type a room code or hit **🎲 Roll a random code** (6 characters, auto-filled), **Create game** (you're the host). Tick **Lock this room** for a private table.
2. Friends open the same page, type your code, **Join game** — anonymous guest names auto-generated (`Guest-Ron-A` style), no login. 2–4 players. On a **locked** room, joiners wait in the lobby as spectators until the host taps **Invite seat**. Anyone can be **Kicked** mid-match by the host (they become a spectator immediately and can't rejoin for the night). Only works with 3+ players seated, so you can't gut a 2-player game.
3. Host hits **Start**. Everyone gets 1 face-down card; on your turn you auto-draw to 2, then play one. Effects fire on play.
4. Round ends when the deck runs dry or everyone else is out; highest remaining card wins the round (ties → discard-pile sum). First to **3 Treats** wins the night.
5. Alone? **Solo practice** on the landing page: you vs 2 table bots, no broker needed after load — good for learning the cards on a phone.

**Cards** (21-card deck, 10 card names): Burt Macklin ×5 (guess-a-card duel — the "Guard" slot), April (peek), Ron (compare-and-out), Donna (shield), Leslie & Tammy (force redraw), Ben + Chris (play one holding the other = instant round win), Perversive Peter (trade hands), Pit Gopher (playing it = you're out). A full reminder list is in-game: the **📋 Cards** button in the top bar.

## Reskinning (the format is the point)

There's a no-code route: **`maker.html`** (linked from the landing page) — the Set Generator. Upload a card-back photo, name your cards, set copies/values, pick a rule per card, save to the device or export a `.plset.json` to share. Per-card face pictures are optional (the "Per-card images" checkbox): they stay on each device — a friend who loads your shared `.plset.json` sees the art too. Multiplayer tables automatically play with the **host's** deck (it travels with the game state), so a table never needs everyone to load the same file. Or do it by hand:

The Love Letter *format* lives in `engine.js` and is theme-free: rules key off a card's `kind` — the full set is `plain, guess, peek, compare, shield, force, force2, combo, swap, boom` — never off names. A `combo` card + a `plain` card auto-pair as your duo (hold both → instant round win). To build your own deck:

1. Copy the repo. Edit the `CARDS` array at the top of `engine.js` — each card is `{id, name, value, copies, kind, text}`. That drives the deck, the bots, the discard pile and the 📋 reminder sheet.
2. Keep values 1–9 and the same kind mix and it plays like Love Letter; the bot AI and the 3000-game self-test (`node tests/engine.test.cjs`) adapt to whatever deck you define.
3. Change the flavour in `index.html`: title, `:root` colours.

Adding a genuinely new `kind` needs a handler in `engine.js` (play + legalActions) — copy the `guess` one as a template.

## How it works

- `engine.js` — the rules, no DOM. Same file runs the host tab and validates everything. Self-tested with thousands of random bot games (`tests/engine.test.cjs`).
- `app.js` — the host tab is authoritative: it runs the engine, applies plays, broadcasts state. Other tabs render the broadcast and forward your taps. Transport is MQTT-over-WebSockets through public brokers (EMQX → HiveMQ → Mosquitto fallback chain), one topic per room. There is no server to rent or run.
- Anonymous guests = a random browser id + your display name, kept in localStorage only.

## Known limits (by design — this is a party game among friends)

- **Host-dependent**: if the host tab closes, the table stops. Anyone can start a new room.
- **Trusted table**: game state is sent to the room topic; a player willing to open devtools could see hidden hands, and a malicious client could spoof MQTT on the public broker. Fine for friends; don't wager on it.
- AFK players auto-play after 25s so tables keep moving — but that timer runs in the **host tab**, and browsers throttle timers in backgrounded tabs. For smooth play, the host should keep the game tab in the foreground (or be ready to tap now and then).

Fan project, non-commercial. Love Letter is © Alderac Entertainment Group / Z-Man Games; Parks & Rec is © NBC. Made for fun.

## Tokens
Won tokens show as donuts by default. In the Set Generator, tick **Custom Tokens** to rename them (e.g. "Token of affection") and/or upload one small image used per won token — it's saved in your `.plset.json`, so friends who load your shared file get your token skin too. The lobby's **Tokens to win** selector (2–7) sets how many tokens end a match; the host's pick applies to the table, and everyone's screen shows "first to N" in the top bar.

## Favourite sets
`sets/sets.json` lists community decks (same .plset.json format the Set Generator exports). They appear in the lobby's 'Table set' dropdown; the host's pick is the table's deck and guests sync to it automatically. Made a great set? Send your .plset.json to Matt — it lands in `sets/` + `sets.json` and everyone gets it. New sets are smoke-tested at 2/3/4 players by `tests/engine.test.cjs`.
