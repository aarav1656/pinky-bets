const { snapshot, json } = require("./_lib.js");

module.exports = (req, res) => {
  json(res, 200, snapshot().leaderboard || []);
};
