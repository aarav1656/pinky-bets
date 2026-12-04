const { snapshot, json } = require("../_lib.js");

module.exports = (req, res) => {
  const since = Number(req.query.since || 0);
  const rows = snapshot().samples[req.query.market] || [];
  json(res, 200, rows.filter((r) => r.ts >= (Number.isFinite(since) ? since : 0)));
};
