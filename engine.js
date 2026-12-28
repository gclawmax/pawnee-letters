// Pawnee Letters — rules engine (Parks & Rec reskin of Love Letter, 21-card deck).
// RE-SKIN GUIDE: this file is the whole theme. Rules key off `kind`, never names.
// To reskin: edit CARDS (name/v/c/text/kind) + the title & colours in index.html.
// `kind` handlers live further down; adding a NEW kind needs a handler there + in legalActions.
'use strict';

const DEFAULT_CARDS = [
  { id: "burt",    name: "Burt Macklin",         v: 1, c: 5, kind: "guess",   text: "When played: name a card and choose a player. If they hold it, they're out." },
  { id: "aprilm",  name: "April Ludgate",        v: 2, c: 2, kind: "peek",    text: "When played: peek at one player's hand." },
  { id: "ron",     name: "Ron Swanson",          v: 3, c: 2, kind: "compare", text: "Compare hands with a player. Lower value is out. Ties: nothing happens." },
  { id: "donna",   name: "Donna Meagle",         v: 4, c: 2, kind: "shield",  text: "Treat yo self: protected from other players' cards until your next turn." },
  { id: "leslie",  name: "Leslie Knope",         v: 5, c: 2, kind: "force",   text: "Choose a player: they discard their whole hand and redraw to 2 cards." },
  { id: "ben",     name: "Ben Wyatt",            v: 6, c: 2, kind: "combo",   text: "If you also hold Chris Traeger, you win the round instantly." },
  { id: "chris",   name: "Chris Traeger",        v: 6, c: 2, kind: "plain",   text: "The greatest game ever played! ...if held with Ben Wyatt." },
  { id: "tammy2",  name: "Tammy Swanson",        v: 7, c: 2, kind: "force2",  text: "Choose a player: they discard their whole hand and redraw to 2 cards." },
  { id: "perverse",name: "Perversive Peter",     v: 8, c: 1, kind: "swap",    text: "Trade hands with another player." },
  { id: "pitgop",  name: "Pit Gopher",           v: 9, c: 1, kind: "boom",    text: "If you play this, you're out. Do not touch the gopher." },
];
let CARDS = DEFAULT_CARDS;
let CARD_BY_ID = Object.fromEntries(CARDS.map((c, i) => [c.id, CARDS[i]]));
const getDeck = () => CARDS; // live read (custom sets swap the binding)
function useDeck(cards) {
  CARDS = cards;
  CARD_BY_ID = Object.fromEntries(cards.map(c => [c.id, c]));
}
const WIN_TARGET = 3; // treats first to 3 wins the night
const MAX_HAND = 2;

function defaultRng() { return Math.random; }

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function fullDeck(rng) {
  const d = [];
  for (const c of CARDS) for (let i = 0; i < c.c; i++) d.push(c.id);
  return shuffle(d, rng);
}

// players: [{name}], tokens optional (carried between rounds)
function newGame({ players, rng = defaultRng(), starter = 0, tokens = null, target = WIN_TARGET }) {
  const rngF = rng || defaultRng();
  const g = {
    phase: "playing",
    round: 1,
    target: target || WIN_TARGET,
    log: [],
    peek: null, // {by, of, cards} — the last reveal; cleared by each new play
    players: players.map((p, i) => ({
      seat: i,
      id: p.id,
      name: p.name,
      tokens: tokens ? tokens[i] : 0,
      hand: [],
      alive: true,
      protected: false,
    })),
    deck: fullDeck(rngF),
    discard: [], // {seat, id}
    turn: starter,
    _rng: rngF,
  };
  for (const p of g.players) p.hand.push(g.deck.pop()); // 1 face-down each
  beginTurn(g);
  return g;
}

function log(g, msg) { g.log.push(msg); if (g.log.length > 60) g.log.splice(0, g.log.length - 60); }

function aliveOthers(g, seat) {
  return g.players.filter(p => p.seat !== seat && p.alive && !p.protected);
}

function beginTurn(g) {
  const p = g.players[g.turn];
  p.protected = false; // shield lasts until your next turn
  if (g.deck.length === 0) return endRound(g, "deck");
  p.hand.push(g.deck.pop()); // draw 1 → hand of 2
  g.phase = "playing";
}

function advance(g) {
  const alive = g.players.filter(p => p.alive).map(p => p.seat);
  if (alive.length <= 1) return endRound(g, "last");
  let s = g.turn;
  do { s = (s + 1) % g.players.length; } while (!g.players[s].alive);
  g.turn = s;
  beginTurn(g);
}

function endRound(g, reason) {
  g.phase = "roundOver";
  const alive = g.players.filter(p => p.alive);
  let champ = null;
  if (alive.length === 1) {
    champ = alive[0];
  } else if (alive.length > 1) {
    // highest card wins (empty hand can't win); tie broken by sum of your discard pile
    const val = p => p.hand.length ? CARD_BY_ID[p.hand[0]].v : -1;
    const best = Math.max(...alive.map(val));
    let top = alive.filter(p => val(p) === best);
    if (top.length > 1) {
      const sum = p => p.discardSum != null ? p.discardSum
        : g.discard.filter(d => d.seat === p.seat).reduce((a, d) => a + CARD_BY_ID[d.id].v, 0);
      const bs = Math.max(...top.map(sum));
      top = top.filter(p => sum(p) === bs);
    }
    if (top.length === 1) champ = top[0];
  }
  if (champ) {
    champ.tokens += 1;
    log(g, `${champ.name} wins the round (+1 Treat).`);
    if (champ.tokens >= g.target) { g.phase = "matchOver"; g.champ = champ.seat; }
  } else {
    log(g, "Round tied — no Treat awarded.");
  }
  for (const p of g.players) if (p.alive && p.hand.length) {
    log(g, `${p.name} shows ${p.hand.map(id => CARD_BY_ID[id].name).join(" + ")}.`);
  }
}

// ---- legal actions ----
// returns [{ci, targets:[seat|null], names:[...]|null}] for the seat to play
function optionsFor(g, seat) {
  if (g.phase !== "playing" || g.turn !== seat) return [];
  const p = g.players[seat];
  if (!p.hand.length) return endRound(g, "deck"), []; // degenerate: empty hand ends round
  let handIdxs = p.hand.map((_, i) => i);
  // Countess rule: Tammy + (Ben or Chris) in hand → must play Tammy
  const tammy = p.hand.findIndex(id => CARD_BY_ID[id].kind === "force2");
  const combo = p.hand.some(id => CARD_BY_ID[id].kind === "combo" || CARD_BY_ID[id].kind === "plain");
  if (tammy >= 0 && combo) handIdxs = [tammy];
  const targetsOr = (list) => list.length ? list : [null]; // card fizzles: playable with no target
  const out = [];
  for (const ci of handIdxs) {
    const card = CARD_BY_ID[p.hand[ci]];
    switch (card.kind) {
      case "guess":
        out.push({ ci, targets: targetsOr(aliveOthers(g, seat).map(p2 => p2.seat)), names: CARDS.filter(c => c.id !== card.id).map(c => c.id) });
        break;
      case "peek": case "compare": case "swap":
        out.push({ ci, targets: targetsOr(aliveOthers(g, seat).map(p2 => p2.seat)), names: null });
        break;
      case "force": case "force2":
        out.push({ ci, targets: [seat].concat(aliveOthers(g, seat).map(p2 => p2.seat)), names: null });
        break;
      default:
        out.push({ ci, targets: [null], names: null });
    }
  }
  return out;
}

function legalActions(g, seat) {
  const acts = [];
  for (const o of optionsFor(g, seat)) {
    for (const t of o.targets) {
      if (o.names) for (const n of o.names) acts.push({ ci: o.ci, target: t, name: n });
      else acts.push({ ci: o.ci, target: t });
    }
  }
  return acts;
}

// ---- apply a play (the 2nd of the player's 2 cards) ----
// act: {ci, target, name}
function play(g, seat, act) {
  const legal = legalActions(g, seat);
  const ok = legal.some(a => a.ci === act.ci && a.target === (act.target === undefined ? null : act.target) &&
    (a.name ? a.name === act.name : !act.name));
  if (!ok) return false;
  g.peek = null; // each play replaces the previous reveal (was cleared inside beginTurn, i.e. before any client could see it)
  const me = g.players[seat];
  const card = CARD_BY_ID[me.hand[act.ci]];
  me.hand.splice(act.ci, 1);
  g.discard.push({ seat, id: card.id });
  log(g, `${me.name} plays ${card.name}.`);
  const tgt = act.target === null || act.target === undefined ? null : g.players[act.target];

  switch (card.kind) {
    case "guess":
      if (tgt && tgt.hand.includes(act.name)) {
        tgt.alive = false;
        log(g, `${tgt.name} was holding ${CARD_BY_ID[act.name].name} — out!`);
      }
      break;
    case "peek":
      if (tgt && tgt.hand.length) { g.peek = { by: seat, of: tgt.seat, cards: tgt.hand.slice() }; log(g, `${me.name} snoops on ${tgt.name}.`); }
      break;
    case "compare":
      if (tgt && tgt.hand.length && me.hand.length) {
        log(g, `${tgt.name} shows ${CARD_BY_ID[tgt.hand[0]].name}.`);
        const mv = CARD_BY_ID[me.hand[0]].v, tv = CARD_BY_ID[tgt.hand[0]].v;
        if (tv < mv) { tgt.alive = false; log(g, `${tgt.name}'s lower card loses — out!`); }
        else if (mv < tv) { me.alive = false; log(g, `${me.name}'s lower card loses — out!`); }
        else log(g, "Matched values — nobody loses.");
      }
      break;
    case "combo": case "plain": {
      // duo = play one combo/plain card while holding the other (sets define their own pair)
      const other = me.hand.find(id => id !== card.id && CARD_BY_ID[id] && (CARD_BY_ID[id].kind === "combo" || CARD_BY_ID[id].kind === "plain"));
      if (other) {
        log(g, `${me.name} plays ${card.name} holding ${CARD_BY_ID[other].name} — greatest duo! Round won.`);
        me.tokens += 1;
        g.phase = me.tokens >= g.target ? "matchOver" : "roundOver";
        if (g.phase === "matchOver") g.champ = seat;
        return true;
      }
      break;
    }
    case "shield":
      me.protected = true;
      break;
    case "force": case "force2":
      if (tgt) {
        // discard whole hand, redraw up to same size (shorter redraw if deck runs dry)
        const gone = tgt.hand.splice(0, tgt.hand.length);
        for (const id of gone) g.discard.push({ seat: tgt.seat, id });
        while (tgt.hand.length < gone.length && g.deck.length) tgt.hand.push(g.deck.pop());
        log(g, `${tgt.name} redraws their hand.`);
      }
      break;
    case "swap":
      if (tgt) { const t = me.hand; me.hand = tgt.hand; tgt.hand = t; log(g, `${me.name} trades hands with ${tgt.name}.`); }
      break;
    case "boom":
      me.alive = false;
      log(g, `${me.name} played the Pit Gopher. Legendary. Also: out.`);
      break;
  }
  if (g.phase === "playing") advance(g);
  return true;
}

// Host only: start next round (starter rotates)
function nextRound(g) {
  if (g.phase === "matchOver" || g.phase !== "roundOver") return false;
  const n = g.players.length;
  const starters = [];
  for (let i = 1; i <= n; i++) { const s = (g.turnStart + i) % n; if (g.players[s].alive) starters.push(s); }
  const starter = starters.length ? starters[g.round % starters.length] : 0;
  g.round += 1;
  g.turnStart = starter;
  for (const p of g.players) { p.hand = []; p.alive = p.kicked ? false : true; p.protected = false; } // kicked = benched for good
  g.discard = [];
  g.peek = null;
  g.deck = fullDeck(g._rng);
  for (const p of g.players) if (!p.kicked) p.hand.push(g.deck.pop());
  g.turn = starter;
  beginTurn(g);
  return true;
}

// mark who started the round so nextRound can rotate
const _newGame = newGame;
newGame = function (opts) { const g = _newGame(opts); g.turnStart = opts.starter || 0; return g; };

if (typeof module !== "undefined") module.exports = { getDeck, useDeck, CARD_BY_ID, newGame, play, legalActions, optionsFor, nextRound, WIN_TARGET };
