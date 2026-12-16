import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";

const temporary = mkdtempSync(join(tmpdir(), "ragtron-r2-artifacts-"));
process.env.RAGTRON_R2_ARTIFACT_DIR = temporary;
process.env.COMPETITION_DB_PATH = join(temporary, "round2.sqlite");
const { storeArchive } = await import("../events/ragtron/r2/artifacts.js");
const { dockerArguments } = await import("../events/ragtron/r2/grader.js");
const { database } = await import("../db/sqlite.js");

test.after(() => {
  database.close();
  rmSync(temporary, { recursive: true, force: true });
});

function createArchive(path) {
  const script = [
    "from zipfile import ZIP_DEFLATED, ZipFile",
    "import json, sys",
    "with ZipFile(sys.argv[1], 'w', compression=ZIP_DEFLATED) as z:",
    " z.writestr('kit-manifest.json', json.dumps({'room':'123456','team':'alpha','variantId':'a'*24,'signature':'b'*64}))",
    " z.writestr('pipeline/retriever.py', 'def search():\\n return []\\n')",
  ].join("\n");
  execFileSync("python", ["-c", script, path]);
}

test("artifact storage validates a ZIP before committing it and preserves idempotent bytes", () => {
  const source = join(temporary, "source.zip");
  createArchive(source);
  const id = randomUUID();
  const first = storeArchive(id, readFileSync(source));
  const second = storeArchive(id, readFileSync(source));
  assert.equal(first.existing, false);
  assert.equal(second.existing, true);
  assert.equal(first.sha256, second.sha256);
  assert.equal(first.manifest.room, "123456");
  assert.equal(first.files.some(file => file.name === "pipeline/retriever.py"), true);
});

test("docker grader command has no network, drops privileges, and mounts only the archive", () => {
  const args = dockerArguments("C:/private/submission.zip", "ragtron-r2-grader:test");
  assert.deepEqual(args.slice(0, 7), ["run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL"]);
  assert.ok(args.includes("no-new-privileges"));
  assert.ok(args.includes("65534:65534"));
  assert.ok(args.includes("--pids-limit"));
  assert.ok(args.includes("/workspace:rw,noexec,nosuid,size=16m,uid=65534,gid=65534,mode=700"));
  assert.ok(args.some(value => value.includes("dst=/input/submission.zip,readonly")));
  assert.equal(args.some(value => value.includes("data/private")), false);
  assert.equal(args.at(-1), "ragtron-r2-grader:test");
});
