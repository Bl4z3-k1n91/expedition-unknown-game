import { database, transaction } from "../../db/sqlite.js";
import { runArenaPython } from "./python.js";
import { advanceDueRounds, dataDirectory } from "./round-one.js";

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

async function grade(config) {
  const output = await runArenaPython("ragtron.grade", config, ["--data", dataDirectory()]);
  const result = JSON.parse(output.toString("utf8"));
  if (result.total !== 150 || !Number.isInteger(result.hits) || result.hits < 0 || result.hits > result.total) {
    throw new Error("Invalid Round 1 grader result");
  }
  return result;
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
