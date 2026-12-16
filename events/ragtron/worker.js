import { database, transaction } from "../../db/sqlite.js";
import { runArenaPython } from "./python.js";
import { advanceDueRounds, dataDirectory } from "./round-one.js";
import { advanceRoundTwo, teamSeed } from "./round-two.js";

function claim() {
  return transaction(() => {
    const job = database.prepare(`
      SELECT job.id, job.artifact, job.stage_id, job.player_name, room.host_token, room.pin
      FROM competition_submissions AS job JOIN game_rooms AS room ON room.pin = job.room_pin
      WHERE job.event_id = 'ragtron' AND job.status = 'queued' AND room.closed_at IS NULL
        AND (job.stage_id = 'r1' OR (job.stage_id = 'r2' AND ?))
      ORDER BY job.submitted_at, job.id LIMIT 1
    `).get(Boolean(process.env.RAGTRON_R2_IMAGE) ? 1 : 0);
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

async function gradeRoundTwo(job) {
  const input = JSON.stringify({ seed: teamSeed(job, job.player_name), sources: JSON.parse(job.artifact) });
  const output = await runArenaPython("ragtron.sabotage_grade", input, ["--image", process.env.RAGTRON_R2_IMAGE]);
  const result = JSON.parse(output.toString("utf8"));
  if (!Number.isFinite(result.rawScore) || result.rawScore < 0 || result.rawScore > 100 ||
      !Number.isInteger(result.checksPassed) || result.checksPassed < 0 || result.checksPassed > 8) {
    throw new Error("Invalid Round 2 grader result");
  }
  return result;
}

export function startRagtronWorker() {
  // One worker runs in the LAN server process. Resume interrupted jobs after a restart.
  database.prepare(`
    UPDATE competition_submissions SET status = 'queued'
    WHERE event_id = 'ragtron' AND stage_id IN ('r1', 'r2') AND status = 'grading'
  `).run();
  let running = false;

  async function tick() {
    if (running) return;
    running = true;
    try {
      const job = claim();
      if (job) {
        try {
          const result = job.stage_id === "r2" ? await gradeRoundTwo(job) : await grade(job.artifact);
          const score = job.stage_id === "r2" ? result.rawScore / 100 : result.hits / result.total;
          database.prepare("UPDATE competition_submissions SET status = 'graded', score = ?, payload = ? WHERE id = ?")
            .run(score, JSON.stringify(result), job.id);
        } catch (error) {
          console.error(`RAGtron grader failed on ${job.id}: ${error.code || error.name}`);
          database.prepare("UPDATE competition_submissions SET status = 'failed' WHERE id = ?").run(job.id);
        }
      }
      advanceDueRounds();
      advanceRoundTwo();
    } catch (error) {
      console.error("RAGtron worker tick failed", error);
    } finally {
      running = false;
    }
  }

  const timer = setInterval(() => void tick(), 1000);
  timer.unref();
}
