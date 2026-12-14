import test from "node:test";
import assert from "node:assert/strict";
import { database } from "../db/sqlite.js";
import { defineEvent } from "../core/events/registry.js";
import room from "../api/room.js";
import resources from "../api/resources.js";
import submissions from "../api/submissions.js";
import notebooks from "../api/notebooks.js";
import scores from "../api/scores.js";

function post(handler, body, expected = 200) {
  const res = {
    status(code) { this.code = code; return this; },
    json(value) { this.value = value; }
  };
  handler({ method: "POST", body }, res);
  assert.equal(res.code, expected, res.value.error);
  return res.value;
}

function create(t, eventId = "synthetic-ml") {
  const { room: { pin }, hostToken } = post(room, { action: "create", eventId }, 201);
  t.after(() => database.prepare("DELETE FROM game_rooms WHERE pin = ?").run(pin));
  return { pin, hostToken };
}

function join({ pin }, player) {
  const { teamToken } = post(room, { action: "join", pin, player });
  return { pin, player, teamToken };
}

test("only the original team session can resume or change its progress", t => {
  const host = create(t);
  const alpha = join(host, "alpha");
  const beta = join(host, "beta");
  const other = join(create(t), "alpha");
  const progress = { choices: [1, 2] };
  post(room, { action: "saveProgress", ...alpha, progress });
  post(room, { action: "join", pin: host.pin, player: "alpha" }, 409);
  post(room, { action: "get", pin: host.pin, player: "alpha" }, 401);
  for (const teamToken of [beta.teamToken, other.teamToken, host.hostToken, "invalid"]) {
    post(room, { action: "get", ...alpha, teamToken }, 403);
    post(room, { action: "reconnect", ...alpha, teamToken }, 403);
    post(room, { action: "saveProgress", ...alpha, teamToken, progress: {} }, 403);
  }
  const restored = post(room, { action: "reconnect", ...alpha });
  assert.deepEqual(restored.room.progress, { alpha: progress });
  assert.deepEqual(post(room, { action: "get", ...beta }).room.progress, {});
  assert.deepEqual(post(room, { action: "get", pin: host.pin }).room.players, []);
  const dashboard = post(room, { action: "get", ...host });
  assert.equal(dashboard.room.players.length, 2);
  for (const token of [host.hostToken, alpha.teamToken, beta.teamToken]) {
    assert.ok(!JSON.stringify([dashboard, restored]).includes(token));
  }
  const stored = database.prepare("SELECT host_token FROM game_rooms WHERE pin = ?").get(host.pin);
  assert.notEqual(stored.host_token, host.hostToken);
  const session = database.prepare("SELECT token_hash FROM team_sessions WHERE room_pin = ? AND player_name = ?")
    .get(host.pin, alpha.player);
  assert.notEqual(session.token_hash, alpha.teamToken);
});

test("host controls and score history are scoped to the room", t => {
  const host = create(t);
  const team = join(host, "alpha");
  const other = create(t);
  for (const action of ["start", "close", "unlock"]) {
    const body = { action, pin: host.pin, stage: "execute" };
    post(room, body, 401);
    post(room, { ...body, hostToken: team.teamToken }, 403);
    post(room, { ...body, hostToken: other.hostToken }, 403);
  }
  post(room, { action: "unlock", ...host, stage: "execute", player: "absent" }, 404);
  const score = { room: host.pin, player: team.player, stage: "execute", payload: { points: 1 } };
  post(scores, score, 401);
  post(scores, { ...score, hostToken: team.teamToken }, 403);
  post(scores, { ...score, hostToken: other.hostToken }, 403);
  const res = { status(code) { this.code = code; return this; }, json(value) { this.value = value; } };
  scores({ method: "GET", url: "/api/scores?room=" + host.pin }, res);
  assert.equal(res.code, 401);
  assert.equal(res.value.activity, undefined);
  const view = post(room, { action: "get", ...host }).room;
  assert.equal(view.status, "lobby");
  assert.deepEqual(view.scores, []);
  assert.deepEqual(view.stageUnlocks.global, ["configure"]);
});

test("team APIs check the session and combine personal and global stage access", t => {
  const host = create(t);
  const alpha = join(host, "alpha");
  const beta = join(host, "beta");
  const other = join(create(t), "alpha");
  const request = { room: host.pin, player: alpha.player, stage: "execute" };
  const reservation = { ...request, resource: "evaluations", amount: 1, reservationId: "one" };
  const notebook = { roomId: host.pin, teamId: alpha.player, stageId: "execute", eventId: "synthetic-ml" };
  post(resources, { ...reservation, teamToken: alpha.teamToken }, 409);
  post(room, { ...host, action: "start" });
  post(resources, { ...reservation, teamToken: alpha.teamToken }, 403);
  post(room, { ...host, action: "unlock", stage: "execute", player: alpha.player });
  for (const [handler, body] of [[resources, reservation], [submissions, request], [notebooks, notebook]]) {
    post(handler, body, 401);
    for (const teamToken of [other.teamToken, beta.teamToken, host.hostToken]) {
      post(handler, { ...body, teamToken }, 403);
    }
  }
  post(notebooks, { ...notebook, teamToken: alpha.teamToken, eventId: "different" }, 403);
  post(resources, { ...reservation, player: beta.player, teamToken: beta.teamToken }, 403);
  post(resources, { ...reservation, teamToken: alpha.teamToken }, 201);
  post(resources, { ...reservation, stage: "configure", teamToken: alpha.teamToken }, 201);
  assert.equal(post(room, { ...beta, action: "get" }).room.stageUnlocks.players.alpha, undefined);
});

test("expiry and explicit close invalidate both roles and preserve history", t => {
  for (const mode of ["expiry", "close"]) {
    const host = create(t);
    const team = join(host, "alpha");
    if (mode === "close") post(room, { ...host, action: "close" });
    else database.prepare("UPDATE game_rooms SET expires_at = ? WHERE pin = ?").run(Date.now(), host.pin);
    post(room, { ...host, action: "start" }, 404);
    post(room, { ...team, action: "reconnect" }, 404);
    post(room, { pin: host.pin, action: "join", player: "new" }, 404);
    post(notebooks, { roomId: host.pin, teamId: team.player, teamToken: team.teamToken, stageId: "configure" }, 404);
    assert.ok(database.prepare("SELECT 1 FROM game_activity_log WHERE room_pin = ?").get(host.pin));
  }
});

test("registered stages work across events and repeated host actions are idempotent", t => {
  defineEvent({ id: "quiz", version: "1", stages: [{ id: "intro" }, { id: "final", dependencies: ["intro"] }] });
  const host = create(t, "quiz");
  post(room, { action: "get", pin: host.pin + "0" }, 400);
  post(room, { action: "join", pin: host.pin, player: "bad name" }, 400);
  post(room, { ...host, action: "unlock", stage: "execute" }, 400);
  for (let i = 0; i < 2; i++) {
    post(room, { ...host, action: "start" });
    post(room, { ...host, action: "unlock", stage: "final" });
  }
  const view = post(room, { ...host, action: "get" }).room;
  assert.deepEqual(view.stageUnlocks.global, ["intro", "final"]);
  assert.equal(view.activity.filter(item => item.event === "room_started").length, 1);
});

test("a registry update cannot change the stages or version of a running room", t => {
  const eventId = "versioned-event";
  defineEvent({ id: eventId, version: "1", stages: [{ id: "first" }] });
  const original = create(t, eventId);
  const team = join(original, "alpha");
  post(room, { ...original, action: "start" });
  defineEvent({ id: eventId, version: "2", stages: [{ id: "replacement" }] });
  const newer = create(t, eventId);
  const restored = post(room, { ...team, action: "reconnect" }).room;
  assert.equal(restored.event.version, "1");
  assert.deepEqual(restored.event.stages.map(stage => stage.id), ["first"]);
  post(room, { ...original, action: "unlock", stage: "replacement" }, 400);
  assert.equal(post(room, { ...newer, action: "get" }).room.event.version, "2");
});

test("a valid team session cannot submit a notebook issued to another team or room", t => {
  const first = create(t);
  const second = create(t);
  const alpha = join(first, "alpha");
  const beta = join(first, "beta");
  const otherAlpha = join(second, "alpha");
  for (const host of [first, second]) {
    post(room, { ...host, action: "start" });
    post(room, { ...host, action: "unlock", stage: "submit" });
  }
  const { manifest } = post(notebooks, {
    roomId: alpha.pin,
    teamId: alpha.player,
    teamToken: alpha.teamToken,
    stageId: "submit",
    eventId: "synthetic-ml"
  });
  const files = [{ name: "predictions.csv", bytes: 100, mimeType: "text/csv" }];
  for (const { pin, player, teamToken } of [beta, otherAlpha]) {
    const denied = post(submissions, { room: pin, player, teamToken, stage: "submit", manifest, files }, 409);
    assert.equal(denied.error, "Manifest identity mismatch");
  }
  post(submissions, {
    room: alpha.pin, player: alpha.player, teamToken: alpha.teamToken, stage: "submit", manifest, files
  }, 201);
});
