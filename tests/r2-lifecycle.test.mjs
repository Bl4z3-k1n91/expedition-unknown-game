import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "ragtron-r2-life-"));
process.env.COMPETITION_DB_PATH = join(dir, "test.sqlite");
process.env.RAGTRON_R2_VARIANT_SECRET = "integration-test-secret-material";
const { roomAction } = await import("../core/rooms/service.js");
const { database } = await import("../db/sqlite.js");
const { r2Action } = await import("../events/ragtron/r2/round-two.js");

after(() => { database.close(); rmSync(dir, { recursive: true, force: true }); });

test("Round 2 rejects unauthenticated, locked, and closed actions while preserving hint idempotency", () => {
  const created = roomAction({ action: "create", eventId: "ragtron" });
  const host = { room: created.room.pin, hostToken: created.hostToken };
  const joined = roomAction({ action: "join", pin: host.room, player: "alpha" });
  const team = { room: host.room, player: "alpha", teamToken: joined.teamToken };
  assert.throws(() => r2Action({ action: "r2Start", room: host.room }), { status: 401 });
  assert.throws(() => r2Action({ action: "r2Start", ...host }), { status: 409 });
  database.prepare("INSERT INTO competition_round_releases(room_pin, stage_id, closed_at, published_at) VALUES (?, 'r1', ?, ?)").run(host.room, Date.now(), Date.now());
  assert.equal(r2Action({ action: "r2Start", ...host }).status, "open");
  assert.throws(() => r2Action({ action: "r2Hint", room: host.room, player: "alpha", bugId: "stale-index" }), { status: 401 });
  const first = r2Action({ action: "r2Hint", ...team, bugId: "stale-index", requestId: "hint-one" });
  const again = r2Action({ action: "r2Hint", ...team, bugId: "stale-index", requestId: "hint-two" });
  assert.equal(first.alreadyRedeemed, false); assert.equal(again.alreadyRedeemed, true);
  r2Action({ action: "r2Finish", ...host });
  assert.throws(() => r2Action({ action: "r2Hint", ...team, bugId: "case-filter", requestId: "hint-three" }), { status: 409 });
});
