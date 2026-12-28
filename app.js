'use strict';
// Pawnee Letters client. Static site, no backend: the host tab runs engine.js
// authoritatively, everyone else renders broadcast states and forwards plays.
// Transport: MQTT-over-WebSockets through public brokers (fallback chain).
// shortcut: trust model is "party of friends" — game state is visible to any
// tab that opens devtools; a malicious client could spoof MQTT. Upgrade path
// if strangers abuse it: room key + server relay.

const $ = s => document.querySelector(s);

// ---------- identity ----------
const LS = window.localStorage;
const me = { id: LS.plid || (LS.plid = "id" + Math.random().toString(36).slice(2, 10)), name: LS.plname || "" };
// Set Generator support: local custom deck + photo card backs (written by maker.html)
try {
  const mySet = JSON.parse(LS.plSet || "null");
  if (mySet && Array.isArray(mySet.cards) && mySet.cards.length) {
    useDeck(mySet.cards);
    if (mySet.back) document.documentElement.style.setProperty("--backimg", `url("${mySet.back}")`);
  }
} catch { /* bad plSet JSON: play with default deck */ }
const TOK = (() => { try { const s = JSON.parse(LS.plSet || "null"); return Object.assign({ name: "Token", img: null }, (s && s.token) || {}); } catch { return { name: "Token", img: null }; } })();
const tokStr = n => n ? (TOK.img ? ('<img class="tokpic" src="' + TOK.img + '">').repeat(n) : "🍩".repeat(n)) : "";
const tokWord = n => TOK.name + (n === 1 ? "" : "s");
// Face art lives only on the device that made it (too big for the public broker).
const LOCAL_IMG = new Map(getDeck().filter(c => c.img).map(c => [c.id, c.img]));
const AUTO_DECK = getDeck(); // whatever booted: your saved Maker set, else Pawnee default
// ---- Favourite community sets: sets/sets.json lists {name, file}. Host's lobby pick = table's deck.
const FAVS = [];
fetch("sets/sets.json").then(r => r.ok ? r.json() : []).then(list => {
  list.forEach(f => FAVS.push(f));
  const sel = $("#setsel");
  list.forEach(f => { const o = document.createElement("option"); o.value = f.file; o.textContent = "⭐ " + f.name; sel.appendChild(o); });
}).catch(() => {}); // file:// or offline: dropdown stays default-only
const winTarget = () => { const el = $("#toktarget"); return +((el && el.value) || 3) || 3; };
function pickSetThen(start) {
  const f = $("#setsel") && $("#setsel").value;
  if (!f) { useDeck(AUTO_DECK); start(); return; }
  fetch("sets/" + f).then(r => { if (!r.ok) throw new Error("http " + r.status); return r.json(); })
    .then(j => { useDeck(j.cards); start(); })
    .catch(() => net("Couldn't load \"" + f + "\" — start with the default set instead."));
}

// ---------- shared UI helpers ----------
function cardEl(card, faceUp, clickable) {
  const d = document.createElement("div");
  d.className = "card" + (faceUp ? "" : " back");
  if (faceUp) {
    d.innerHTML = `<div class="val">${card.v}</div><div class="nm">${card.name}</div><div class="tx">${card.text}</div>`;
    if (card.img) { d.style.backgroundImage = `url("${card.img}")`; d.classList.add("art"); }
  } else {
    d.innerHTML = `<div class="nm">🂠</div><div class="tx">face-down</div>`;
  }
  if (clickable) d.dataset.click = "1";
  return d;
}
const NAME_BAD = /[<>&"]/g;
function cleanName(n) { return String(n || "").replace(NAME_BAD, "").trim().slice(0, 22) || "Guest"; }

// ---------- app state ----------
const App = {
  C: null, topic: null, room: null, isHost: false,
  S: null,            // game state (real engine game on host, clone on others)
  mySeat: null,
  pick: null,         // {ci, target} staged picker
  nudges: 12,         // join-request retries before giving up
  lastPeek: "", peekShow: null,
  deadline: 0,
};

// ---------- transport ----------
const BROKERS = [
  ["broker.emqx.io", 8084, "/mqtt"],
  ["broker.hivemq.com", 8884, "/mqtt"],
  ["test.mosquitto.org", 9002, "/mqtt"],
  ["test.mosquitto.org", 8081, "/mqtt"],
];

function connectBroker(i, onready) {
  if (i >= BROKERS.length) { net("no broker reachable 😕"); return; }
  const [host, port, path] = BROKERS[i];
  net("connecting " + host + "…");
  let c = mqtt.connect({
    protocol: "wss", host, port, path,
    clientId: "pl" + Math.random().toString(16).slice(2, 10),
    keepalive: 30, connectTimeout: 6000,
  });
  let up = false;
  c.on("connect", () => {
    if (up) return; up = true;
    net("online · " + host);
    c.subscribe(App.topic, { qos: 1 });
    onready();
  });
  c.on("message", (t, payload) => {
    let m; try { m = JSON.parse(payload.toString()); } catch { return; }
    if (!m || m.from === me.id) return; // ignore our own echoes
    onNet(m);
  });
  c.on("error", () => { if (!up) { try { c.end(true); } catch {} connectBroker(i + 1, onready); } });
  c.on("close", () => { if (up) { up = false; net("reconnecting…"); } });
  App.C = c;
}

function net(t) { $("#net").textContent = t; }
function pub(m) { if (App.C && App.C.connected) App.C.publish(App.topic, JSON.stringify({ ...m, from: me.id }), { qos: 1 }); }
function broadcast() {
  if (App.S) App.S._lastBcast = Date.now();
  const s = serialize(App.S);
  pub({ t: "st", host: me.id, s, cards: getDeck().map(({ img, ...r }) => r) }); // clients run the host's deck — ids must match; art never goes on the wire
  if (App.isHost) render(); // host's own UI updates via the same render path
}
function serialize(g) {
  const { _rng, _lastAct, _lastBcast, ...rest } = JSON.parse(JSON.stringify(g));
  return rest;
}

// ---------- host logic ----------
function addSeat(id, rawName, waitNextRound) {
  const S = App.S;
  let name = cleanName(rawName);
  const used = new Set(S.players.map(p => p.name));
  if (used.has(name)) {
    const stem = (name.match(/^(.*)-[A-Z]$/) || [null, name])[1];
    let k = 65;
    while (k < 91 && used.has(stem + "-" + String.fromCharCode(k))) k++;
    name = stem + "-" + String.fromCharCode(k < 91 ? k : 65 + Math.floor(Math.random() * 26)) + Math.floor(Math.random() * 99);
  }
  S.players.push({ seat: S.players.length, id, name, tokens: 0, hand: [], alive: !waitNextRound, protected: false });
}
// returns true if the hello changed anything (pending list / seat) → worth a broadcast
function hostSeat(m, direct) {
  const S = App.S;
  if (S.players.some(p => p.id === m.from)) return false; // already seated — or kicked: the seat memory blocks rejoining
  if (S.locked && !direct) {
    if (S.phase !== "lobby") return false; // locked rooms only queue joiners in the lobby
    if (S.denied.includes(m.from) || S.pending.some(p => p.id === m.from)) return false;
    if (S.pending.length >= 6) return false;
    S.pending.push({ id: m.from, name: cleanName(m.name) });
    return true;
  }
  if (!direct && S.phase !== "lobby" && S.phase !== "matchOver") return false; // mid-match hello (unlocked) = spectate only
  if (S.players.filter(p => !p.kicked).length >= 4) return false;
  // mid-match invites wait for the next round (an empty hand mid-round would stall the table)
  addSeat(m.from, m.name, direct && S.phase === "playing");
  return true;
}
function kickSeat(i) {
  const S = App.S, p = S.players[i];
  if (!p || p.kicked) return;
  if (S.players.filter(q => !q.kicked && q.seat !== i).length < 2) { net("kicking would leave fewer than 2 players"); return; }
  p.kicked = true; p.alive = false; p.hand = [];
  log(S, `${p.name} was kicked from the table.`);
  if (S.phase === "playing" && S.turn === i) advance(S);
  broadcast();
}

function hostApplyAct(m) {
  const g = App.S, seat = m.seat;
  const p = g.players[seat];
  if (!p || p.id !== m.from) return;
  if (g.phase !== "playing" || g.turn !== seat) return;
  const a = m.a || {};
  const act = { ci: a.ci, target: a.target === undefined ? null : a.target };
  if (a.name) act.name = a.name;
  if (play(g, seat, act)) { g._lastAct = Date.now(); broadcast(); }
}

function hostApply(m) {
  if (m.t === "hello" || m.t === "join") {
    if (hostSeat(m)) broadcast(); // only speak when the table actually changed
  } else if (m.t === "act") {
    hostApplyAct(m);
  }
}

// ---------- messaging entry ----------
function onNet(m) {
  if (App.isHost) { hostApply(m); return; }
  if (m.t === "st" && m.s) {
    if (m.cards) useDeck(m.cards.map(c => { const im = LOCAL_IMG.get(c.id); return im ? { ...c, img: im } : c; })); // re-attach my local face art by id
    App.S = m.s;
    App.hostId = m.host;
    App.mySeat = App.S.players.findIndex(p => p.id === me.id);
    if (App.mySeat < 0 || App.S.players[App.mySeat].kicked) App.mySeat = null; // kicked = watch, don't wait on your turn
    render();
    // lobby seat still open and I'm just watching → nudge for a seat (capped)
    if (App.mySeat === null && (App.S.phase === "lobby" || App.S.phase === "matchOver") && App.nudges-- > 0) {
      setTimeout(() => pub({ t: "hello", name: cleanName(me.name) }), 3000 + Math.random() * 2000);
    }
  }
}

// ---------- rendering ----------
function pname(i) { const p = App.S.players[i]; return p ? p.name : "?"; }

function render() {
  const S = App.S;
  if (!S) return;
  $("#lobby").hidden = true; $("#game").hidden = false;
  const hostName = (S.players.find(p => p.id === (App.isHost ? me.id : App.hostId)) || {}).name || "?";
  $("#roomtag").textContent = `Room ${App.room}${S.locked ? " 🔒" : ""} · host: ${hostName}${App.mySeat === null ? (S.locked ? " · spectating — the host invites seats" : " · spectating") : ""} · first to ${S.target || 3} ${tokWord(S.target || 3)}`;
  $("#deckc").textContent = `Round ${S.round} · deck: ${S.deck.length} cards`;

  $("#players").innerHTML = "";
  S.players.forEach(p => {
    const d = document.createElement("div");
    d.className = "pl" + (p.seat === App.mySeat ? " me" : "") + (p.alive ? "" : " dead") + (p.protected ? " shield" : "") + (S.phase === "playing" && S.turn === p.seat ? " acting" : "");
    // card backs only — this strip shows who's alive and how many they hold; your own hand renders once, in #hand below
    const hands = p.hand.map(() => cardEl(null, false));
    d.innerHTML = `<b>${p.name}</b>${tokStr(p.tokens)}${p.protected ? " · shielded" : ""}${p.alive ? "" : (p.kicked ? " · kicked" : " · out")}`;
    hands.forEach(h => d.appendChild(h));
    if (App.isHost && !p.kicked && p.id !== me.id && S.players.filter(q => !q.kicked).length > 2) {
      const kb = document.createElement("button");
      kb.className = "alt"; kb.textContent = "kick"; kb.style.cssText = "font-size:.7rem;padding:2px 8px;margin-top:5px;display:block";
      kb.onclick = () => kickSeat(p.seat);
      d.appendChild(kb);
    }
    $("#players").appendChild(d);
  });

  // hand + picker
  const handEl = $("#hand"), midEl = $("#mid");
  handEl.innerHTML = ""; midEl.innerHTML = "";
  if (S.phase === "lobby") {
    const n = S.players.length;
    midEl.innerHTML = `<p style="font-size:.85rem">Seats taken: ${n}/4. Players join by opening this page and entering the code — no login.</p>`;
    if (App.isHost) {
      const b = document.createElement("button");
      b.textContent = `Start game (${n} player${n === 1 ? "" : "s"})`;
      b.disabled = n < 2;
      b.onclick = () => {
        App.pick = null;
        App.S = newGame({ players: S.players.map(p => ({ name: p.name, id: p.id })), starter: 0, target: S.target || winTarget() });
        App.S._lastAct = Date.now();
        broadcast();
      };
      midEl.appendChild(b);
      if (n < 2) midEl.insertAdjacentHTML("beforeend", `<p style="font-size:.8rem;color:var(--dim)">needs at least 2 players</p>`);
      if (S.locked) {
        midEl.insertAdjacentHTML("beforeend", `<p style="font-size:.8rem;color:var(--dim)">🔒 Locked lobby — nobody plays until you invite them.</p>`);
        (S.pending || []).forEach(pd => {
          const row = document.createElement("p");
          row.style.cssText = "font-size:.85rem;margin:.3rem 0";
          const who = document.createElement("b"); // textContent: names arrive over an open broker
          who.textContent = pd.name + " wants to join ";
          row.appendChild(who);
          const inv = document.createElement("button"); inv.textContent = "Invite seat"; inv.style.marginRight = "6px";
          inv.onclick = () => { S.pending = S.pending.filter(x => x.id !== pd.id); hostSeat({ from: pd.id, name: pd.name }, true); broadcast(); };
          const blk = document.createElement("button"); blk.className = "alt"; blk.textContent = "Block";
          blk.onclick = () => { S.pending = S.pending.filter(x => x.id !== pd.id); if (!S.denied.includes(pd.id)) S.denied.push(pd.id); broadcast(); };
          row.appendChild(inv); row.appendChild(blk);
          midEl.appendChild(row);
        });
      }
    } else if (S.locked) {
      midEl.insertAdjacentHTML("beforeend", `<p style="font-size:.8rem;color:var(--dim)">🔒 Locked table — you can watch, and the host can invite you to play.</p>`);
    }
  }
  const mine = App.mySeat !== null && S.phase === "playing" && S.turn === App.mySeat && !App.isHost ||
               App.isHost && S.phase === "playing" && S.turn === 0;
  if (S.phase === "playing") {
    $("#whoseturn").textContent = `${pname(S.turn)} to play` + (App.isHost || App.mySeat === S.turn ? "" : " · auto-plays if they go AFK");
  } else {
    $("#whoseturn").textContent = S.phase === "lobby" ? "Lobby — waiting to start" : S.phase === "matchOver" ? "Match over" : "Round over";
  }
  const mySeatNow = App.isHost ? 0 : App.mySeat;
  const meP = (mySeatNow === null || mySeatNow === undefined) ? null : S.players[mySeatNow];
  if (meP && S.phase !== "lobby") {
    if (App.mySeat !== null) handEl.innerHTML = `<p style="font-size:.8rem;color:var(--dim)">Your cards — tap one on your turn</p>`;
    meP.hand.forEach((id, ci) => {
      const el = cardEl(CARD_BY_ID[id], true, true);
      if (!mine) el.style.opacity = ".55";
      if (App.pick && App.pick.ci === ci) el.classList.add("sel");
      if (mine) el.onclick = () => { App.pick = { ci }; render(); };
      handEl.appendChild(el);
    });
    if (mine && App.pick) renderPicker(midEl, S, mySeatNow);
  }

  $("#disc").innerHTML = S.discard.map(d => `<span class="chip">${pname(d.seat)}: ${CARD_BY_ID[d.id].name}</span>`).join("");
  $("#log").textContent = S.log.slice(-12).join("\n");

  // overlays
  const ovl = $("#ovl"), box = $("#ovlbox");
  ovl.hidden = true;
  if (S.phase === "roundOver" || S.phase === "matchOver") {
    App.peekShow = null; // the round reveal shows every hand anyway
    ovl.hidden = false;
    let h = `<h2>${S.phase === "matchOver" ? "🏆 " + (S.players[S.champ] || {}).name + " wins the night!" : "Round over — the reveal"}</h2>`;
    h += S.players.map(p => `${p.name}: ${p.hand.map(id => CARD_BY_ID[id].name).join(" + ") || "empty hand"}`).join("<br>");
    if (App.isHost && S.phase === "roundOver") h += `<p><button id="nextr">Start next round</button></p>`;
    if (App.isHost && S.phase === "matchOver") h += `<p><button id="rematch">New match (back to lobby)</button></p>`;
    if (!App.isHost) h += `<p style="color:var(--dim)">waiting for the host…</p>`;
    box.innerHTML = h;
    const b = $("#nextr"); if (b) b.onclick = () => { App.pick = null; if (nextRound(App.S)) { App.S._lastAct = Date.now(); broadcast(); } };
    const rb = $("#rematch"); if (rb) rb.onclick = () => {
      App.S = { phase: "lobby", round: 1, target: (App.S && App.S.target) || 3, log: ["Lobby reopened."], peek: null, deck: [], discard: [], turn: 0, turnStart: 0,
        locked: S.locked, pending: [], denied: S.denied || [],
        players: [{ seat: 0, id: me.id, name: cleanName(me.name), tokens: 0, hand: [], alive: true, protected: false }] };
      broadcast();
    };
  } else if (S.peek && S.peek.by === App.mySeat) {
    const key = JSON.stringify(S.peek) + S.round + S.log.length;
    if (key !== App.lastPeek) { App.lastPeek = key; App.peekShow = S.peek; } // hold it locally so later state messages cannot erase the reveal
  }
  if (App.peekShow && S.phase === "playing" && App.mySeat !== null && App.mySeat >= 0) {
    ovl.hidden = false;
    box.innerHTML = `<h2>👀 Snoop</h2><p>You snooped on <b>${pname(App.peekShow.of)}</b>. Their hand:</p><div id="peekcard"></div><p><button onclick="App.peekShow=null;render()">Seen</button></p>`;
    const pc = $("#peekcard"); App.peekShow.cards.forEach(id => { if (CARD_BY_ID[id]) pc.appendChild(cardEl(CARD_BY_ID[id], true)); });
  }
}

function renderPicker(el, S, seat) {
  const opts = optionsFor(S, seat).filter(o => o.ci === App.pick.ci);
  if (!opts.length) { el.textContent = "No plays for that card."; return; }
  const done = (target, name) => {
    App.pick = null;
    const a = { ci: target.ci, target: target.target === undefined ? null : target.target };
    if (name) a.name = name;
    if (App.isHost) hostApplyAct({ from: me.id, seat, a });
    else pub({ t: "act", seat, a });
    if (!App.isHost) { $("#mid").textContent = "sent to host…"; }
  };
  for (const o of opts) {
    if (App.pick.target === undefined) {
      for (const t of o.targets) {
        const b = document.createElement("button");
        b.className = "alt"; b.style.marginRight = "6px";
        b.textContent = t === null ? "no target (fizzle)" : (t === seat ? "yourself" : pname(t));
        b.onclick = () => { App.pick.target = t; render(); };
        el.appendChild(b);
      }
    } else if (o.names) {
      const wrap = document.createElement("div");
      wrap.innerHTML = `Name a card <b>${pname(App.pick.target)}</b> might be holding:<br>`;
      for (const n of o.names) {
        const b = document.createElement("button");
        b.className = "alt"; b.style.cssText = "margin:4px 4px 0 0;padding:6px 8px;font-size:.75rem";
        b.textContent = CARD_BY_ID[n].name;
        b.onclick = () => done({ ci: App.pick.ci, target: App.pick.target }, n);
        wrap.appendChild(b);
      }
      const skip = document.createElement("button");
      skip.style.cssText = "margin:4px 0 0 4px"; skip.textContent = "🎲 Blind guess: random name";
      skip.onclick = () => done({ ci: App.pick.ci, target: App.pick.target }, o.names[Math.floor(Math.random() * o.names.length)]);
      wrap.appendChild(skip);
      el.appendChild(wrap);
    } else {
      const b = document.createElement("button");
      b.textContent = "Play it";
      b.onclick = () => done({ ci: App.pick.ci, target: App.pick.target });
      el.appendChild(b);
    }
  }
}

// host auto-play: keeps the table moving even if someone tabs away
setInterval(() => {
  if (!App.isHost || !App.S || App.S.phase !== "playing") return;
  const now = Date.now();
  // periodic rebroadcast: a lost MQTT message self-heals within ~10s instead of stalling
  if (App.C && App.C.connected && now - (App.S._lastBcast || 0) > 9000) { broadcast(); return; }
  const bot = App.bots && App.bots.includes(App.S.turn);
  if (now - (App.S._lastAct || 0) < (bot ? 1600 : 25000)) return;
  const acts = legalActions(App.S, App.S.turn);
  if (acts.length) {
    const a = acts[Math.floor(Math.random() * acts.length)];
    log(App.S, `${pname(App.S.turn)} ${bot ? "(table bot) plays a card blind." : "was AFK — auto-played."}`);
    App.S._lastAct = now;
    play(App.S, App.S.turn, a);
    broadcast();
  }
}, 800);

// ---------- entry points ----------
function startHost(room) {
  me.name = cleanName($("#name").value);
  App.isHost = true; App.bots = []; App.room = room; App.topic = "pawnee-letters/v1/" + room.toLowerCase();
  App.mySeat = 0;
  App.S = { phase: "lobby", round: 1, target: winTarget(), log: ["Lobby open — send friends the code " + room], peek: null, deck: [], discard: [], turn: 0, turnStart: 0,
    locked: !!$("#lockopt").checked, pending: [], denied: [],
    players: [{ seat: 0, id: me.id, name: cleanName(me.name), tokens: 0, hand: [], alive: true, protected: false }] };
  App.deadline = Date.now();
  LS.plname = cleanName(me.name);
  connectBroker(0, () => broadcast());
  render();
}

function startPractice() {
  me.name = cleanName($("#name").value) || "You";
  App.isHost = true; App.bots = [1, 2]; App.room = "SOLO"; App.topic = "";
  App.mySeat = 0;
  App.S = newGame({ players: [
    { name: me.name, id: me.id },
    { name: "Bot Andy", id: "bot1" },
    { name: "Bot April", id: "bot2" }], starter: 0, target: winTarget() });
  App.S._lastAct = Date.now();
  LS.plname = me.name;
  render();
}

function startClient(room) {
  App.isHost = false; App.bots = []; App.room = room; App.topic = "pawnee-letters/v1/" + room.toLowerCase();
  LS.plname = cleanName($name.value);
  connectBroker(0, () => {
    let n = 0;
    const ask = () => {
      if (App.S) return;
      if (++n > 5) { net("no game found at that code — create one instead?"); return; }
      pub({ t: "hello", name: cleanName($name.value) });
    };
    ask(); setInterval(ask, 5000); // nudge for state; keeps late joiners fresh
  });
  render();
}

// ---------- wire up ----------
const $name = $("#name"), $room = $("#room");
const hash = (location.hash.match(/room=([A-Za-z0-9]{2,8})/) || [])[1];
if (hash) $room.value = hash.toUpperCase();
// random codes keep casual tables off the "guess the topic" path; no I/O/0/1 to keep phone typing sane
const rollCode = () => Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");
if (!hash) $room.value = rollCode();
$("#rollbtn").onclick = () => { $room.value = rollCode(); };
$name.value = me.name || ("Guest-" + ["Ron", "Leslie", "Andy", "April", "Donna", "Tom", "Ben", "Chris", "Jerry", "Jean-Ralphio", "Ann", "Mark", "Bobby", "Tammy", "Shauna", "Joan"][Math.floor(Math.random() * 16)] + "-" + String.fromCharCode(65 + Math.floor(Math.random() * 26)));
$("#create").onclick = () => { const r = $room.value.trim() || "PARK"; pickSetThen(() => startHost(r.toUpperCase().replace(/[^A-Z0-9]/gi, ""))); };
$("#joinbtn").onclick = () => { if ($room.value.trim()) startClient($room.value.trim().toUpperCase()); };
$("#practice").onclick = () => pickSetThen(startPractice);
$("#syncbtn").onclick = () => { if (App.isHost) broadcast(); else pub({ t: "hello", name: cleanName($name.value) }); };
$("#sheetbtn").onclick = () => {
  const ovl = $("#ovl"), box = $("#ovlbox");
  if (!ovl.hidden && box.dataset.sheet) { ovl.hidden = true; return; }
  box.innerHTML = `<h2>The cards</h2>` +
    CARDS.map(c => `<div style="margin:.35rem 0"><b>${c.name}</b> ×${c.c} <span style="color:var(--dim)">(v${c.v})</span> — ${c.text}</div>`).join("") +
    `<p><button onclick="document.querySelector('#ovl').hidden=true">Close</button></p>`;
  box.dataset.sheet = "1";
  ovl.hidden = false;
};
$("#ovl").onclick = e => { if (e.target.id === "ovl" && !App.peekShow) e.target.hidden = true; }; // snoop pins until Seen // backdrop tap dismisses
