const { snapshot, json } = require("./_lib.js");

module.exports = (req, res) => {
  json(res, 503, { error: "available in the Telegram deployment" });
};
