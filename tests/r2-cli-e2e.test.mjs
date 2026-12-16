import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";

const root = new URL("..", import.meta.url).pathname.slice(1).replaceAll("/", "\\");
const temp = mkdtempSync(join(tmpdir(), "r2-cli-e2e-"));
const port = 38123;
process.env.COMPETITION_DB_PATH = join(temp, "db.sqlite");
process.env.RAGTRON_R2_ARTIFACT_DIR = join(temp, "artifacts");
process.env.RAGTRON_R2_VARIANT_SECRET = "cli-e2e-organizer-secret";
const { roomAction } = await import("../core/rooms/service.js");
const { database } = await import("../db/sqlite.js");
const { r2Action } = await import("../events/ragtron/r2/round-two.js");
const created = roomAction({ action: "create", eventId: "ragtron" });
const joined = roomAction({ action: "join", pin: created.room.pin, player: "alpha" });
database.prepare("INSERT INTO competition_round_releases(room_pin, stage_id, closed_at, published_at) VALUES (?, 'r1', ?, ?)").run(created.room.pin, Date.now(), Date.now());
r2Action({ action: "r2Start", room: created.room.pin, hostToken: created.hostToken });
database.close();
const server = spawn(process.execPath, ["dev-server.js"], { cwd: root, env: { ...process.env, PORT: String(port) }, windowsHide: true });
async function ready() { for (let i=0;i<150;i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return; } catch {} await new Promise(r=>setTimeout(r,100)); } throw new Error("server did not start"); }
after(async () => { if (!server.killed) server.kill(); await new Promise(resolve => server.once("exit", resolve)); rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

test("ARENA CLI doctor and pull r2 work against the live local server", async () => {
  await ready(); const cwd=join(temp,"client"); mkdirSync(join(cwd,".arena"),{recursive:true}); writeFileSync(join(cwd,".arena","session.json"),JSON.stringify({server:`http://127.0.0.1:${port}`,room:created.room.pin,player:"alpha",teamToken:joined.teamToken}));
  const doctor=spawnSync("python",[join(root,"public","arena.py"),"doctor","--server",`http://127.0.0.1:${port}`],{cwd,encoding:"utf8",timeout:30000}); assert.equal(doctor.status,0,doctor.stderr); assert.match(doctor.stdout,/Connected/);
  const pull=spawnSync("python",[join(root,"public","arena.py"),"pull","r2"],{cwd,encoding:"utf8",timeout:30000}); assert.equal(pull.status,0,pull.stderr); assert.match(pull.stdout,/starter downloaded/i);
});
