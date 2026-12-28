// Self-test: thousands of random bot games per deck; asserts invariants.
// Run: node tests/engine.test.cjs
'use strict';
const { newGame, play, legalActions, nextRound, getDeck, useDeck } = require("../engine.js");

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Run `games` seeded bot games on the currently-loaded deck.
// Also asserts: every play of a combo/plain card while holding its partner
// (the other combo/plain card) wins the round with a Treat.
function runGames(games, label) {
  const byId = Object.fromEntries(getDeck().map(c => [c.id, c]));
  const DECK_N = getDeck().reduce((a, c) => a + c.c, 0);
  let checked = 0, rejects = 0, duoWins = 0, duoViolations = 0;
  for (let game = 0; game < games; game++) {
    const n = 2 + (game % 3); // 2,3,4 players
    const rng = mulberry32(game + 1);
    const players = Array.from({ length: n }, (_, i) => ({ name: "Bot" + i }));
    let g = newGame({ players, rng });
    let steps = 0;
    while (g.phase !== "matchOver") {
      if (++steps > 500) throw new Error(`${label} game ${game}: match did not terminate`);
      if (g.phase === "roundOver") {
        if (!nextRound(g)) throw new Error(`${label} game ${game}: nextRound refused in roundOver`);
        continue;
      }
      // invariant: full deck conserved, hands <= 2
      const total = g.deck.length + g.discard.length + g.players.reduce((a, p) => a + p.hand.length, 0);
      if (total !== DECK_N) throw new Error(`${label} game ${game}: card conservation broken (${total}/${DECK_N})`);
      for (const p of g.players) if (p.hand.length > 2) throw new Error(`${label} game ${game}: hand > 2`);
      const seat = g.turn;
      const legal = legalActions(g, seat);
      if (!legal.length) throw new Error(`${label} game ${game}: no legal actions for seat ${seat} in phase ${g.phase}`);
      const act = legal[Math.floor(rng() * legal.length)];
      // pre-play spot-checks: wrong seat and off-hand index must both be rejected
      if (rng() < 0.05) {
        if (play(g, (seat + 1) % n, act)) throw new Error("play from wrong seat accepted!");
        if (play(g, seat, { ci: 99 })) throw new Error("off-hand card play accepted!");
        rejects++;
      }
      const handIds = g.players[seat].hand;
      const handKinds = handIds.map(id => byId[id].kind);
      // a "duo play" = two DIFFERENT cards, both combo/plain (ben+ben is not a duo)
      const wasDuo = handIds.length === 2 && handIds[0] !== handIds[1] && handKinds.every(k => k === "combo" || k === "plain");
      const tk = g.players[seat].tokens;
      if (!play(g, seat, act)) throw new Error(`${label} game ${game}: legal action refused`);
      if (wasDuo) {
        if (g.players[seat].tokens === tk + 1 && g.phase !== "playing") duoWins++;
        else duoViolations++;
      }
    }
    const champ = g.players[g.champ];
    if (!champ || champ.tokens < 3) throw new Error(`${label} game ${game}: matchOver without a 3-treat champ`);
    checked++;
  }
  console.log(`OK [${label}]: ${checked} matches, ${rejects} illegal plays rejected, ${duoWins} duo wins seen, ${duoViolations} violations`);
  return { duoWins, duoViolations };
}

const r1 = runGames(3000, "pawnee");
if (r1.duoViolations > 0 || r1.duoWins === 0) throw new Error("duo rule broken on default deck");

// ---- custom set (what the Set Generator produces): 13 cards, made-up duo pair ----
useDeck([
  { id: "spark",  name: "Spark",   v: 1, c: 5, kind: "guess",   text: "name a card" },
  { id: "visor",  name: "Visor",   v: 3, c: 2, kind: "compare", text: "compare" },
  { id: "ward",   name: "Ward",    v: 4, c: 2, kind: "shield",  text: "shield" },
  { id: "duo1",   name: "Duo One", v: 6, c: 2, kind: "combo",   text: "duo" },
  { id: "duo2",   name: "Duo Two", v: 6, c: 2, kind: "plain",   text: "duo partner" },
  { id: "kaboom", name: "Kaboom",  v: 9, c: 2, kind: "boom",    text: "self-out" },
]);
const r2 = runGames(1000, "custom");
if (r2.duoViolations > 0) throw new Error("duo rule broken on custom deck");
if (r2.duoWins === 0) throw new Error("custom duo pair never fired — auto-pairing suspect");

// ---- kicked/benched player: never holds cards, never gets a turn, match still completes ----
{
  const rng = mulberry32(4242);
  let g = newGame({ players: [{ name: "A" }, { name: "B" }, { name: "C" }], rng });
  const benched = g.players[2];
  benched.kicked = true; benched.alive = false; benched.hand = [];
  let steps = 0;
  while (g.phase !== "matchOver") {
    if (++steps > 500) throw new Error("kicked table: match did not terminate");
    if (g.phase === "roundOver") { if (!nextRound(g)) throw new Error("kicked table: nextRound refused"); continue; }
    if (benched.hand.length) throw new Error("kicked table: benched player holds cards");
    if (g.turn === 2) throw new Error("kicked table: benched player got the turn");
    const legal = legalActions(g, g.turn);
    if (!legal.length) throw new Error(`kicked table: no legal actions for seat ${g.turn}`);
    play(g, g.turn, legal[Math.floor(rng() * legal.length)]);
  }
  const champ = g.players[g.champ];
  if (!champ || champ.tokens < 3 || champ.name === "C") throw new Error("kicked table: bad champion");
  console.log("OK [kicked bench]: benched player skipped all match, ran to completion");
}
// ---- Snoop (peek): the reveal must survive the play that created it.
// Bug (fixed 28 Dec): beginTurn cleared g.peek inside the same synchronous
// play() call, so no broadcast ever carried a reveal and no client ever saw it.
{
  useDeck([
    { id: "t-peek", name: "Snoop", v: 2, c: 3, kind: "peek", text: "peek a hand" },
    { id: "t-dud", name: "Dud", v: 1, c: 8, kind: "plain", text: "-" },
  ]);
  const rng = mulberry32(99);
  const g = newGame({ players: [{ name: "A" }, { name: "B" }], rng });
  g.players[0].hand = ["t-peek", "t-dud"];
  g.players[1].hand = ["t-dud"];
  g.turn = 0;
  if (!play(g, 0, { ci: 0, target: 1 })) throw new Error("snoop play rejected");
  if (!g.peek || g.peek.by !== 0 || g.peek.of !== 1 || !g.peek.cards.includes("t-dud"))
    throw new Error("snoop reveal lost inside play() — clients could never render it");
  const s = g.turn;
  const a = legalActions(g, s)[0];
  const wasPeek = g.players[s].hand[a.ci] === "t-peek";
  play(g, s, a);
  if (!wasPeek && g.peek && g.peek.by === 0) throw new Error("stale snoop survived the next play");
  console.log("OK [snoop]: reveal survives its play, replaced by the next one");
}
// ---- favourite pool: every hosted set must smoke-test clean on both player counts
{
  const fs = require("fs"), path = require("path");
  const dir = path.join(__dirname, "..", "sets");
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".plset.json"));
  if (files.length < 1) throw new Error("favourite pool is empty");
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    useDeck(j.cards);
    for (const n of [2, 3, 4]) {
      const rng = mulberry32(5150 + n);
      const g = newGame({ players: Array.from({ length: n }, (_, i) => ({ name: "B" + i })), rng });
      let steps = 0;
      while (g.phase !== "matchOver") {
        if (++steps > 500) throw new Error(`favourite ${f}: match did not terminate`);
        if (g.phase === "roundOver") { if (!nextRound(g)) throw new Error(`favourite ${f}: nextRound refused`); continue; }
        const acts = legalActions(g, g.turn);
        if (!acts.length) throw new Error(`favourite ${f}: no legal actions seat ${g.turn}`);
        play(g, g.turn, acts[Math.floor(rng() * acts.length)]);
      }
    }
    console.log(`OK [favourite]: ${j.name} plays clean at 2/3/4 players`);
  }
}
{ // configurable win target
  const rng = mulberry32(9090);
  for (let m = 0; m < 40; m++) {
    const g = newGame({ players: [{ name: "A" }, { name: "B" }, { name: "C" }], rng, target: 2 });
    let steps = 0;
    while (g.phase !== "matchOver") {
      if (++steps > 500) throw new Error("target-2 match did not terminate");
      if (g.phase === "roundOver") { if (!nextRound(g)) throw new Error("nextRound refused"); continue; }
      const acts = legalActions(g, g.turn);
      play(g, g.turn, acts[Math.floor(rng() * acts.length)]);
    }
    if (g.players[g.champ].tokens !== 2) throw new Error("match ended at " + g.players[g.champ].tokens + " tokens");
  }
  console.log("OK [target]: first-to-2 nights end at exactly 2");
}
console.log("ALL GOOD");
