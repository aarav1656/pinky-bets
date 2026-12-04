const { snapshot, json } = require("./_lib.js");

module.exports = (req, res) => {
  const s = snapshot();
  json(res, 200, { ...s.stats, source: "snapshot", snapshotAt: s.exportedAt });
};
