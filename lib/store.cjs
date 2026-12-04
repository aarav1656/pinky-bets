// SQLite store (node:sqlite). One file, synchronous, shared by keeper, bot and HTTP server.
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const FILE = process.env.PINKY_DB || path.join(__dirname, "..", "data", "pinky.sqlite");
fs.mkdirSync(path.dirname(FILE), { recursive: true });
const db = new DatabaseSync(FILE);
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS cards (
  pubkey TEXT PRIMARY KEY,            -- house: market PDA. bet: bet-vault PDA
  kind TEXT NOT NULL,                 -- 'house' | 'bet'
  market TEXT,                        -- market PDA (bet: set at launch)
  name TEXT NOT NULL,
  descriptor TEXT NOT NULL,           -- JSON: {kind:'sports'|'oracle'|'hackathon'|'referee', ...}
  end_ts INTEGER NOT NULL,            -- trading/market end (unix s)
  commit_end_ts INTEGER,              -- bet only
  status TEXT NOT NULL DEFAULT 'open',-- open | launched | resolved | void | refund
  winning_side TEXT,
  chat_id TEXT, message_id TEXT, creator_tg TEXT,
  create_tx TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS samples (market TEXT NOT NULL, ts INTEGER NOT NULL, price REAL NOT NULL, PRIMARY KEY (market, ts));
CREATE TABLE IF NOT EXISTS resolutions (
  pubkey TEXT PRIMARY KEY, descriptor TEXT NOT NULL, side TEXT, proof TEXT NOT NULL, txs TEXT NOT NULL, resolved_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wallets (tg_id TEXT PRIMARY KEY, username TEXT, pubkey TEXT NOT NULL, linked_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`);

const now = () => Math.floor(Date.now() / 1000);
const parse = (r) => r && { ...r, descriptor: JSON.parse(r.descriptor) };

module.exports = {
  db,
  upsertCard(c) {
    db.prepare(`INSERT INTO cards (pubkey,kind,market,name,descriptor,end_ts,commit_end_ts,status,chat_id,message_id,creator_tg,create_tx,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(pubkey) DO UPDATE SET market=excluded.market, name=excluded.name, descriptor=excluded.descriptor, end_ts=excluded.end_ts, commit_end_ts=excluded.commit_end_ts`)
      .run(c.pubkey, c.kind, c.market || null, c.name, JSON.stringify(c.descriptor), c.endTs, c.commitEndTs || null, c.status || "open", c.chatId || null, c.messageId || null, c.creatorTg || null, c.createTx || null, now());
  },
  getCard: (pubkey) => parse(db.prepare("SELECT * FROM cards WHERE pubkey=?").get(pubkey)),
  listCards: () => db.prepare("SELECT * FROM cards ORDER BY end_ts ASC").all().map(parse),
  listCardsByChat: (chatId) => db.prepare("SELECT * FROM cards WHERE chat_id=? ORDER BY end_ts ASC").all(String(chatId)).map(parse),
  setCard(pubkey, patch) { // patch keys: market,status,winning_side,message_id
    for (const [k, v] of Object.entries(patch)) {
      if (!["market", "status", "winning_side", "message_id", "chat_id"].includes(k)) throw new Error("bad card field " + k);
      db.prepare("UPDATE cards SET " + k + "=? WHERE pubkey=?").run(v, pubkey);
    }
  },
  addSample: (market, ts, price) => db.prepare("INSERT OR IGNORE INTO samples VALUES (?,?,?)").run(market, ts, price),
  samples: (market, since = 0) => db.prepare("SELECT ts, price FROM samples WHERE market=? AND ts>=? ORDER BY ts").all(market, since),
  saveResolution(r) {
    db.prepare("INSERT OR REPLACE INTO resolutions VALUES (?,?,?,?,?,?)").run(r.pubkey, JSON.stringify(r.descriptor), r.side || null, JSON.stringify(r.proof), JSON.stringify(r.txs), now());
  },
  getResolution(pubkey) {
    const r = db.prepare("SELECT * FROM resolutions WHERE pubkey=?").get(pubkey);
    return r && { pubkey: r.pubkey, descriptor: JSON.parse(r.descriptor), side: r.side, proof: JSON.parse(r.proof), txs: JSON.parse(r.txs), resolvedAt: r.resolved_at };
  },
  linkWallet: (tgId, username, pubkey) => db.prepare("INSERT OR REPLACE INTO wallets VALUES (?,?,?,?)").run(String(tgId), username || null, pubkey, now()),
  walletOf: (tgId) => db.prepare("SELECT * FROM wallets WHERE tg_id=?").get(String(tgId)),
  tgOf: (pubkey) => db.prepare("SELECT * FROM wallets WHERE pubkey=?").get(pubkey),
  listWallets: () => db.prepare("SELECT * FROM wallets").all(),
  kvGet: (k) => { const r = db.prepare("SELECT v FROM kv WHERE k=?").get(k); return r ? r.v : null; },
  kvSet: (k, v) => db.prepare("INSERT OR REPLACE INTO kv VALUES (?,?)").run(k, String(v)),
};
