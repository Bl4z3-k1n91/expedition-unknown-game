import { execFile } from "node:child_process";
import { database, logActivity, transaction } from "../../../db/sqlite.js";
import { scoreGraderResult } from "./scoring.js";
import { publishR2IfReady } from "./round-two.js";
import { requireRoom, roomEvent } from "../../../core/rooms/access.js";

const image = process.env.RAGTRON_R2_GRADER_IMAGE || "ragtron-r2-grader:1.0.0";

export function dockerArguments(archivePath, graderImage = image) {
  return [
    "run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
    "--user", "65534:65534", "--cpus", "1", "--memory", "768m", "--pids-limit", "64",
    "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m,mode=1777", "--tmpfs", "/workspace:rw,noexec,nosuid,size=16m,uid=65534,gid=65534,mode=700",
    "--mount", `type=bind,src=${archivePath},dst=/input/submission.zip,readonly`, graderImage,
  ];
}

export function runDockerGrade(archivePath) {
  return new Promise((resolve, reject) => {
    execFile("docker", dockerArguments(archivePath), { timeout: 45_000, maxBuffer: 64 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      const finalLine = stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);
      try {
        const result = JSON.parse(finalLine || "{}");
        if (!error && typeof result.ok === "boolean") return resolve(result);
      } catch {}
      reject(Object.assign(new Error("Round 2 grader failed."), { cause: error, detail: String(stderr || stdout).slice(0, 1024) }));
    });
  });
}

function claim() {
  return transaction(() => {
    const job = database.prepare("SELECT id, archive_path FROM ragtron_r2_artifacts WHERE status = 'queued' ORDER BY created_at, id LIMIT 1").get();
    if (job) database.prepare("UPDATE ragtron_r2_artifacts SET status = 'grading', updated_at = ? WHERE id = ?").run(Date.now(), job.id);
    return job;
  });
}

export async function processNextR2Job(grade = runDockerGrade) {
  const job = claim();
  if (!job) return null;
  try {
    const result = await grade(job.archive_path);
    const hints = database.prepare("SELECT COUNT(*) AS count FROM ragtron_r2_hints WHERE room_pin=(SELECT room_pin FROM ragtron_r2_artifacts WHERE id=?) AND player_name=(SELECT player_name FROM ragtron_r2_artifacts WHERE id=?)").get(job.id, job.id).count;
    const scored = scoreGraderResult(result, hints);
    database.prepare("UPDATE ragtron_r2_artifacts SET status = 'graded', result = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(scored), Date.now(), job.id);
    const artifact = database.prepare("SELECT room_pin FROM ragtron_r2_artifacts WHERE id=?").get(job.id);
    const room = requireRoom(artifact.room_pin);
    const config = roomEvent(room).stages.find(item => item.id === "r2");
    if (config) publishR2IfReady(room, config);
    return { id: job.id, status: "graded", result: scored };
  } catch (error) {
    console.error(`RAGtron Round 2 grader failed on ${job.id}: ${error.cause?.code || error.name}`);
    database.prepare("UPDATE ragtron_r2_artifacts SET status = 'failed', result = ?, updated_at = ? WHERE id = ?").run(JSON.stringify({ error: "grading-failed" }), Date.now(), job.id);
    const artifact = database.prepare("SELECT room_pin, player_name FROM ragtron_r2_artifacts WHERE id=?").get(job.id);
    logActivity(artifact.room_pin, artifact.player_name, "r2_grading_failed", { submissionId: job.id });
    return { id: job.id, status: "failed" };
  }
}
export function startR2Worker() {
  let running = false;
  const tick = async () => {
    if (running) return; running = true;
    try { await processNextR2Job(); } finally { running = false; }
  };
  const timer = setInterval(() => void tick(), 1_000);
  timer.unref();
}
