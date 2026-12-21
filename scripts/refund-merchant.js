import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { applyMerchantRefunds } from "../src/game/staffRefund.js";

const args = process.argv.slice(2);
if (args.length !== 4 || !path.isAbsolute(args[0]) || !["global", "server"].includes(args[1]) ||
    !["--dry-run", "--apply"].includes(args[2]) || args[3] !== "--confirm-all-writers-stopped") {
  throw new Error("Usage: node scripts/refund-merchant.js /absolute/path/to/noodlestory.sqlite global|server --dry-run|--apply --confirm-all-writers-stopped");
}
const databasePath = args[0];
if (fs.realpathSync(databasePath) !== databasePath || !fs.statSync(databasePath).isFile()) {
  throw new Error("Database path must be an existing real file, not a symlink");
}
const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const db = new Database(databasePath, { fileMustExist: true });
try {
  const result = applyMerchantRefunds(db, { globalMode: args[1] === "global", dryRun: args[2] === "--dry-run" });
  console.log(`Refund campaign ${result.status}: ${result.profiles} profiles, ${result.total}c.`);
} finally {
  db.close();
}
