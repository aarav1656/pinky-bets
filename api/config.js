const { snapshot, json } = require("./_lib.js");

module.exports = (req, res) => {
  const c = snapshot().config;
  json(res, 200, { ...c, botUsername: null, miniAppUrl: null });
};
