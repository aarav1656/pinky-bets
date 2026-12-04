const { snapshot, json } = require("./_lib.js");

module.exports = (req, res) => {
  json(res, 503, { error: "gas drip is not available on this host" });
};
