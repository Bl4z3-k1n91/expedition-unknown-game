import { createHmac } from "node:crypto";
import { database } from "../../db/sqlite.js";
import { fail, requireTeamStage, roomEvent } from "../../core/rooms/access.js";
import { runArenaPython } from "./python.js";

export async function roundTwoStarter({ room: pin, player, teamToken }) {
  const room = requireTeamStage(pin, player, teamToken, "r2");
  const event = roomEvent(room);
  const stage = event.stages.find(item => item.id === "r2");
  if (event.id !== "ragtron" || !stage) fail(404, "This room does not run Find the Sabotage.");

  const previous = database.prepare("SELECT published_at FROM competition_round_releases WHERE room_pin = ? AND stage_id = 'r1'").get(pin);
  if (previous?.published_at == null) fail(409, "Wait for the Rebuild the Memory results before starting Round 2.");
  const { unlockAt } = database.prepare(`
    SELECT MIN(unlocked_at) AS unlockAt FROM game_stage_unlocks
    WHERE room_pin = ? AND stage = 'r2' AND (player_name IS NULL OR player_name = ?)
  `).get(pin, player);
  const deadline = Math.max(unlockAt, previous.published_at) + stage.durationSeconds * 1000;
  if (Date.now() >= deadline) fail(409, "Find the Sabotage has ended for this team.");

  const seed = createHmac("sha256", room.host_token).update(`ragtron:r2:${pin}:${player}`).digest("hex");
  return runArenaPython("ragtron.sabotage", seed, [], 10_000);
}
