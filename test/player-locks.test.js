import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";
import { withLock, withPlayerLocks } from "../src/infra/locks.js";

const MEMBERS = ["a", "b", "c", "d"];

function openLockDb() {
  const db = new Database(":memory:");
  db.exec(fs.readFileSync(new URL("../src/db/schema.sql", import.meta.url), "utf8"));
  return db;
}

test("a busy party member is retried a fixed number of times without holding the others", async () => {
  const db = openLockDb();
  try {
    const attempts = [];
    const counted = {
      prepare(sql) {
        const statement = db.prepare(sql);
        if (!sql.startsWith("INSERT OR IGNORE INTO locks")) return statement;
        return { run: (key, ...rest) => { attempts.push(key); return statement.run(key, ...rest); } };
      }
    };
    let ran = 0;
    let freeWhileWaiting = 0;
    await withLock(db, "lock:user:d", "other-action", 8000, async () => {
      const timer = setInterval(() => {
        const held = db.prepare("SELECT COUNT(*) AS count FROM locks WHERE owner='party'").get().count;
        assert.equal(held, 0, "no member may stay locked between attempts");
        freeWhileWaiting += 1;
      }, 10);
      try {
        await assert.rejects(
          withPlayerLocks(counted, MEMBERS, "party", () => { ran += 1; }),
          (error) => error.code === "ERR_LOCK_BUSY"
        );
      } finally {
        clearInterval(timer);
      }
    });
    assert.equal(ran, 0);
    assert.ok(freeWhileWaiting > 0);
    assert.deepEqual(attempts, Array.from({ length: 4 }, () => MEMBERS.map((id) => `lock:user:${id}`)).flat());
  } finally {
    db.close();
  }
});

test("a party action runs once with every member locked after a short wait", async () => {
  const db = openLockDb();
  try {
    let release;
    const other = withLock(db, "lock:user:c", "other-action", 8000, () => new Promise((resolve) => { release = resolve; }));
    setTimeout(() => release(), 40);
    let ran = 0;
    const result = await withPlayerLocks(db, MEMBERS, "party", () => {
      ran += 1;
      return db.prepare("SELECT COUNT(*) AS count FROM locks WHERE owner='party'").get().count;
    });
    await other;
    assert.deepEqual([ran, result], [1, MEMBERS.length]);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM locks").get().count, 0);
  } finally {
    db.close();
  }
});
