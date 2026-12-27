// Dev tool: headless second player to test the host<->client MQTT loop.
// Usage: node tests/fake-client.cjs <ROOM> <name> [secs]
'use strict';
const mqtt = require("mqtt");
const { newGame, play, legalActions } = require("../engine.js");

const room = process.argv[2] || "TEST30";
const name = process.argv[3] || "Fake-April-Z";
const limit = (Number(process.argv[4]) || 180) * 1000;
const topic = "pawnee-letters/v1/" + room.toLowerCase();
const id = "idfake" + Math.random().toString(36).slice(2, 8);
let mySeat = null, S = null, acts = 0, hellos = 0;

const c = mqtt.connect({ protocol: "wss", host: "broker.emqx.io", port: 8084, path: "/mqtt", clientId: "plf" + Math.random().toString(16).slice(2, 8), connectTimeout: 8000 });

function hello() { if (c.connected) { c.publish(topic, JSON.stringify({ t: "hello", name, from: id }), { qos: 1 }); hellos++; } }

c.on("connect", () => {
  console.log("connected", topic);
  c.subscribe(topic, { qos: 1 }, () => { hello(); });
  setInterval(() => { if (mySeat === null && hellos < 10) hello(); }, 2500);
});

c.on("message", (t, payload) => {
  let m; try { m = JSON.parse(payload.toString()); } catch { return; }
  if (!m || m.from === id) return;
  if (m.t !== "st" || !m.s) return;
  S = m.s;
  const seat = S.players.findIndex(p => p.id === id);
  if (seat >= 0 && seat !== mySeat) { mySeat = seat; console.log("seated as", seat, S.players[seat].name, "phase", S.phase); }
  if (S.phase === "playing" && S.turn === mySeat && mySeat !== null) {
    const legal = legalActions(S, mySeat);
    if (!legal.length) { console.log("no legal actions! seat", mySeat); return; }
    const a = legal[Math.floor(Math.random() * legal.length)];
    c.publish(topic, JSON.stringify({ t: "act", seat: mySeat, a, from: id }), { qos: 1 });
    acts++;
    if (acts % 5 === 0) console.log("acted", acts, "round", S.round);
  }
  if (S.phase === "matchOver") { console.log("MATCH OVER after", acts, "acts. treats:", S.players.map(p => p.name + "=" + p.tokens).join(", ")); setTimeout(() => process.exit(0), 500); }
});

c.on("error", e => { console.log("ERR", e.message); });
setTimeout(() => { console.log("TIMEOUT: acts =", acts, "seated =", mySeat, "phase =", S && S.phase); process.exit(mySeat === null ? 2 : 0); }, limit);
