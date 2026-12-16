import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";

const temp = mkdtempSync(join(tmpdir(), "r2-upload-api-"));
process.env.COMPETITION_DB_PATH = join(temp, "test.sqlite");
process.env.RAGTRON_R2_ARTIFACT_DIR = join(temp, "artifacts");
process.env.RAGTRON_R2_VARIANT_SECRET = "round-two-integration-secret";
const { default: upload } = await import("../api/ragtron-r2.js");
const { roomAction } = await import("../core/rooms/service.js");
const { database } = await import("../db/sqlite.js");
const { r2Action } = await import("../events/ragtron/r2/round-two.js");
after(() => { database.close(); rmSync(temp, { recursive: true, force: true }); });

function openRound() {
  const created = roomAction({ action: "create", eventId: "ragtron" });
  const joined = roomAction({ action: "join", pin: created.room.pin, player: "alpha" });
  database.prepare("INSERT INTO competition_round_releases(room_pin, stage_id, closed_at, published_at) VALUES (?, 'r1', ?, ?)").run(created.room.pin, Date.now(), Date.now());
  r2Action({ action: "r2Start", room: created.room.pin, hostToken: created.hostToken });
  return { room: created.room.pin, player: "alpha", teamToken: joined.teamToken };
}
function body(fields, archive) { const b="test-boundary"; let text=""; for (const [key,value] of Object.entries(fields)) text += `--${b}\r\nContent-Disposition: form-data; name=\"${key}\"\r\n\r\n${value}\r\n`; return { type:`multipart/form-data; boundary=${b}`, raw:Buffer.concat([Buffer.from(text),Buffer.from(`--${b}\r\nContent-Disposition: form-data; name=\"archive\"; filename=\"submission.zip\"\r\n\r\n`),archive,Buffer.from(`\r\n--${b}--`)] ) }; }
function call(raw, type) { const res={ status(c){this.code=c;return this;}, json(v){this.value=v;return this;} }; upload({ method:"POST", rawBody:raw, headers:{"content-type":type} },res); return res; }
function zip(name, manifest) { const file=join(temp,name); const script="from zipfile import ZipFile; import json,sys; z=ZipFile(sys.argv[1],'w'); z.writestr('kit-manifest.json',json.dumps(json.loads(sys.argv[2]))); z.writestr('pipeline/retriever.py','x'); z.close()"; execFileSync("python",["-c",script,file,JSON.stringify(manifest)]); return readFileSync(file); }
function validZip(name, team, source = "x") { const file=join(temp,name); const script="from zipfile import ZipFile; from hashlib import sha256; import hmac,json,sys; m={'room':sys.argv[2],'team':sys.argv[3],'variantId':'a'*24}; p=json.dumps(m,sort_keys=True,separators=(',',':')).encode(); m['signature']=hmac.new(sys.argv[4].encode(),p,sha256).hexdigest(); z=ZipFile(sys.argv[1],'w'); z.writestr('kit-manifest.json',json.dumps(m)); z.writestr('pipeline/retriever.py',sys.argv[5]); z.close()"; execFileSync("python",["-c",script,file,team.room,team.player,process.env.RAGTRON_R2_VARIANT_SECRET,source]); return readFileSync(file); }

test("upload API rejects oversized multipart bodies with 413", () => { const r=call(Buffer.alloc(1088*1024+1),"multipart/form-data; boundary=x"); assert.equal(r.code,413); });
test("upload API rejects corrupt ZIP archives", () => { const team=openRound(); const packet=body({...team,submissionId:"11111111-1111-4111-8111-111111111111",kind:"check"},Buffer.from("not-a-zip")); const r=call(packet.raw,packet.type); assert.equal(r.code,400); assert.match(r.value.error,/ZIP|archive/i); });
test("upload API rejects forged manifests", () => { const team=openRound(); const archive=zip("forged.zip",{room:team.room,team:team.player,signature:"0".repeat(64)}); const packet=body({...team,submissionId:"22222222-2222-4222-8222-222222222222",kind:"check"},archive); const r=call(packet.raw,packet.type); assert.equal(r.code,409); assert.match(r.value.error,/manifest/i); });
test("upload API enforces cooldown and rejects conflicting duplicate IDs", () => { const team=openRound(), id="33333333-3333-4333-8333-333333333333", archive=validZip("cooldown.zip",team); let packet=body({...team,submissionId:id,kind:"check"},archive); assert.equal(call(packet.raw,packet.type).code,202); packet=body({...team,submissionId:"44444444-4444-4444-8444-444444444444",kind:"check"},archive); assert.equal(call(packet.raw,packet.type).code,429); database.prepare("UPDATE ragtron_r2_artifacts SET created_at=? WHERE id=?").run(Date.now()-60001,id); packet=body({...team,submissionId:id,kind:"check"},validZip("different.zip",team,"different")); assert.equal(call(packet.raw,packet.type).code,409); });
test("upload API permits one final and rejects final or any upload after close", () => { const team=openRound(), archive=validZip("final.zip",team); let packet=body({...team,submissionId:"55555555-5555-4555-8555-555555555555",kind:"final"},archive); assert.equal(call(packet.raw,packet.type).code,202); packet=body({...team,submissionId:"66666666-6666-4666-8666-666666666666",kind:"final"},archive); assert.equal(call(packet.raw,packet.type).code,409); const host=database.prepare("SELECT host_token FROM game_rooms WHERE pin=?").get(team.room); /* close directly to exercise the upload boundary */ database.prepare("UPDATE ragtron_r2_rounds SET closed_at=? WHERE room_pin=?").run(Date.now(),team.room); packet=body({...team,submissionId:"77777777-7777-4777-8777-777777777777",kind:"check"},archive); assert.equal(call(packet.raw,packet.type).code,409); });
