// Shared helpers for the Vercel read path: snapshot loader and JSON responses.
const fs = require("fs");
const path = require("path");

let snap;
function snapshot() {
  if (!snap) snap = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "public-snapshot.json"), "utf8"));
  return snap;
}
function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("access-control-allow-origin", "*");
  res.end(JSON.stringify(body));
}
module.exports = { snapshot, json };
