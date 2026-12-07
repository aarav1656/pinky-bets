#!/usr/bin/env node
// Keeper-side publisher: re-export the public snapshot (cards, receipts, stats recomputed from chain) and deploy it when
// something a visitor can see changed, or when the deployed snapshot is older than MAX_AGE_MIN. Run from launchd every 15 minutes.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const stamp = path.join(root, ".progress", "last-publish.json");
const MAX_AGE_MIN = 120;
const run = (cmd, args, ms) => spawnSync(cmd, args, { cwd: root, encoding: "utf8", timeout: ms });

const ex = run(process.execPath, ["scripts/export-snapshot.cjs"], 280000);
if (ex.status !== 0) { console.error("export failed", (ex.stderr || "").slice(-300)); process.exit(1); }
const snap = JSON.parse(fs.readFileSync(path.join(root, "data", "public-snapshot.json"), "utf8"));
const view = JSON.stringify({ cards: snap.cards, resolutions: snap.resolutions, stats: { ...snap.stats, computedFromChainAt: 0, slot: 0 } });
const hash = crypto.createHash("sha256").update(view).digest("hex");
let prev = {};
try { prev = JSON.parse(fs.readFileSync(stamp, "utf8")); } catch {}
const ageMin = (Date.now() - (prev.at || 0)) / 60000;
if (prev.hash === hash && ageMin < MAX_AGE_MIN) { console.log(new Date().toISOString(), "unchanged, no deploy (last deploy " + ageMin.toFixed(0) + " min ago)"); process.exit(0); }
const dep = run("vercel", ["deploy", "--prod", "--yes"], 420000);
const ok = dep.status === 0 && /Aliased: /.test(dep.stdout + dep.stderr);
console.log(new Date().toISOString(), ok ? "deployed" : "deploy FAILED", ((dep.stdout || "") + (dep.stderr || "")).split("\n").filter((l) => /Aliased|Error/.test(l)).join(" | "));
if (ok) fs.writeFileSync(stamp, JSON.stringify({ hash, at: Date.now() }));
process.exit(ok ? 0 : 1);
