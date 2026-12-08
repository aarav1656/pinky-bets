// Snapshot cards plus the web pots read live from chain, so a pot is on the home page the moment it lands.
const { snapshot, json } = require("./_lib.js");
const pots = require("../lib/pots.cjs");

let memo = null;
module.exports = async (req, res) => {
  if (!memo || Date.now() - memo.at > 15000) {
    let live = null;
    try { live = await Promise.race([pots.listPots(), new Promise((_, no) => setTimeout(() => no(new Error("devnet read over budget")), 8000))]); }
    catch (e) { console.error("cards:", String(e.message).slice(0, 200)); }
    if (live) memo = { at: Date.now(), live };
  }
  const byKey = new Map(snapshot().cards.map((c) => [c.pubkey, c]));
  for (const p of memo ? memo.live : []) byKey.set(p.pubkey, { ...byKey.get(p.pubkey), ...p });
  json(res, 200, [...byKey.values()]);
};
