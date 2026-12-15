import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { database, transaction } from "../../db/sqlite.js";
import { advanceDueRounds, dataDirectory } from "./round-one.js";

const root = fileURLToPath(new URL("../..", import.meta.url));

function claim() {
  return transaction(() => {
    const job = database.prepare(`
      SELECT id, artifact FROM competition_submissions
      WHERE event_id = 'ragtron' AND stage_id = 'r1' AND status = 'queued'
      ORDER BY submitted_at, id LIMIT 1
    `).get();
    if (job) database.prepare("UPDATE competition_submissions SET status = 'grading' WHERE id = ?").run(job.id);
    return job;
  });
}

function grade(config) {
  return new Promise((resolve, reject) => {
    const python = process.env.RAGTRON_PYTHON || (process.platform === "win32" ? "python" : "python3");
    const child = execFile(python, ["-m", "ragtron.grade", "--data", dataDirectory()], {
      cwd: root, timeout: 45_000, maxBuffer: 32 * 1024, windowsHide: true
    }, (error, output) => {
      if (error) return reject(error);
      try {
        const result = JSON.parse(output);
        if (result.total !== 150 || !Number.isInteger(result.hits) || result.hits < 0 || result.hits > result.total) {
          return reject(new Error("Invalid Round 1 grader result"));
        }
        resolve(result);
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.on("error", () => {}); // A child that exits early also reports its failure through execFile.
    child.stdin.end(config);
  });
}

export function startRagtronWorker() {
  // One worker runs in the LAN server process. Resume interrupted jobs after a restart.
  database.prepare(`
    UPDATE competition_submissions SET status = 'queued'
    WHERE event_id = 'ragtron' AND stage_id = 'r1' AND status = 'grading'
  `).run();
  let running = false;

  async function tick() {
    if (running) return;
    running = true;
    try {
      const job = claim();
      if (job) {
        try {
          const result = await grade(job.artifact);
          database.prepare("UPDATE competition_submissions SET status = 'graded', score = ?, payload = ? WHERE id = ?")
            .run(result.hits / result.total, JSON.stringify(result), job.id);
        } catch (error) {
          console.error(`RAGtron grader failed on ${job.id}: ${error.code || error.name}`);
          database.prepare("UPDATE competition_submissions SET status = 'failed' WHERE id = ?").run(job.id);
        }
      }
      advanceDueRounds();
    } catch (error) {
      console.error("RAGtron worker tick failed", error);
    } finally {
      running = false;
    }
  }

  const timer = setInterval(() => void tick(), 1000);
  timer.unref();
}
