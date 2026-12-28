// Self-test: thousands of random bot games; asserts invariants. Run: node tests/engine.test.cjs
'use strict';
const { newGame, play, legalActions, nextRound, CARD_BY_ID, CARDS } = require("../engine.js");
const DECK_N = CARDS.reduce((a, c) => a + c.c, 0); // deck size follows the card list, never hardcoded

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let checked = 0, rejects = 0, comboWins = 0;
for (let game = 0; game < 3000; game++) {
  const n = 2 + (game % 3); // 2,3,4 players
  const rng = mulberry32(game + 1);
  const players = Array.from({ length: n }, (_, i) => ({ name: "Bot" + i }));
  let g = newGame({ players, rng });
  let steps = 0;
  while (g.phase !== "matchOver") {
    if (++steps > 500) throw new Error(`game ${game}: match did not terminate`);
    if (g.phase === "roundOver") {
      if (!nextRound(g)) throw new Error(`game ${game}: nextRound refused in roundOver`);
      continue;
    }
    // invariant: full deck conserved, hands <= 2
    const total = g.deck.length + g.discard.length + g.players.reduce((a, p) => a + p.hand.length, 0);
    if (total !== DECK_N) throw new Error(`game ${game}: card conservation broken (${total}/${DECK_N})`);
    for (const p of g.players) if (p.hand.length > 2) throw new Error(`game ${game}: hand > 2`);
    const seat = g.turn;
    const legal = legalActions(g, seat);
    if (!legal.length) throw new Error(`game ${game}: no legal actions for seat ${seat} in phase ${g.phase}`);
    const act = legal[Math.floor(rng() * legal.length)];
    // pre-play spot-checks: wrong seat and off-hand index must both be rejected
    if (rng() < 0.05) {
      if (play(g, (seat + 1) % n, act)) throw new Error("play from wrong seat accepted!");
      if (play(g, seat, { ci: 99 })) throw new Error("off-hand card play accepted!");
      rejects++;
    }
    if (!play(g, seat, act)) throw new Error(`game ${game}: legal action refused`);
    if (g.log.some(l => l.includes("greatest duo"))) comboWins++;
  }
  const champ = g.players[g.champ];
  if (!champ || champ.tokens < 3) throw new Error(`game ${game}: matchOver without a 3-treat champ`);
  checked++;
}
console.log(`OK: ${checked} matches, ${rejects} illegal plays rejected, ${comboWins} Ben/Chris combo wins seen`);
