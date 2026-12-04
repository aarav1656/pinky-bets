const { snapshot, json } = require("../_lib.js");

module.exports = (req, res) => {
  const s = snapshot(), pk = req.query.pubkey;
  const card = s.cards.find((c) => c.pubkey === pk), rs = s.resolutions[pk];
  if (!card || !rs) return json(res, 404, { error: "no resolution for " + pk });
  json(res, 200, { card, descriptor: rs.descriptor, side: rs.side, proof: rs.proof, txs: rs.txs, resolvedAt: rs.resolvedAt });
};
