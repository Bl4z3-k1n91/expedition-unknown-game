const eventSelect = document.querySelector("#event-select");
const roomPin = document.querySelector("#room-pin");
const message = document.querySelector("#host-message");
const createButton = document.querySelector("#new-room");
const startButton = document.querySelector("#start-room");
const closeButton = document.querySelector("#close-room");
const storageKey = "competition-host-session";

let hostSession = JSON.parse(sessionStorage.getItem(storageKey) ?? sessionStorage.getItem("clearway-host-room") ?? "null");
let currentRoom;
let refreshTimer;

const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const api = async (path, body, method = "POST") => {
  const response = await fetch(path, {
    method,
    headers: method === "POST" ? { "Content-Type": "application/json" } : {},
    ...(method === "POST" ? { body: JSON.stringify(body) } : {})
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
};

function renderRoom(room) {
  currentRoom = room;
  roomPin.textContent = `Room ${room.pin}`;
  message.textContent = room.archived ? `${room.event.name} · Archived results` : `${room.event.name} · ${room.status} · ${room.event.version}`;
  document.querySelector("#player-count").textContent = room.players.length;
  document.querySelector("#players").innerHTML = room.players.length
    ? room.players.map(player => `<div class="tag t-info">${esc(player.name)}</div>`).join(" ")
    : "Waiting for participants.";

  const unlocked = new Set(room.stageUnlocks.global);
  document.querySelector("#stage-controls").innerHTML = room.event.stages.map(stage =>
    `<div class="tag ${unlocked.has(stage.id) ? "t-success" : "t-info"}">${esc(stage.name)} · ${esc(stage.id)} · ${unlocked.has(stage.id) ? "unlocked" : "locked"}${room.archived || unlocked.has(stage.id) ? "" : ` <button type="button" data-unlock-stage="${esc(stage.id)}">Unlock</button>`}</div>`
  ).join(" ");
  document.querySelectorAll("[data-unlock-stage]").forEach(button => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await api("/api/room", {
          action: "unlock",
          pin: room.pin,
          hostToken: hostSession.hostToken,
          stage: button.dataset.unlockStage
        });
        await refreshRoom();
      } catch (error) {
        message.textContent = error.message;
        button.disabled = false;
      }
    });
  });

  const scores = room.scores || [];
  const stages = room.event.stages;
  document.querySelector("#leaderboard").innerHTML = room.players.length
    ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>Team</th>${stages.map(stage => `<th>${esc(stage.name)}</th>`).join("")}${room.archived ? "" : "<th>Total</th>"}</tr></thead><tbody>${room.players.map(player => {
      const byStage = new Map(scores.filter(score => score.player === player.name).map(score => {
        const value = room.archived ? score.score ?? score.points : score.points ?? score.score;
        return [score.stage, Number(value) || 0];
      }));
      const values = stages.map(stage => byStage.get(stage.id));
      const cells = values.map(value => `<td>${room.archived && value === undefined ? "—" : (value ?? 0).toFixed(2)}</td>`);
      if (!room.archived) cells.push(`<td>${values.reduce((sum, value) => sum + (value ?? 0), 0).toFixed(2)}</td>`);
      return `<tr><td>${esc(player.name)}</td>${cells.join("")}</tr>`;
    }).join("")}</tbody></table></div>`
    : "Scores will appear when teams join and submit.";
  document.querySelector("#activity-log").innerHTML = room.activity.length
    ? room.activity.slice(0, 100).map(item => `<div class="tag t-info">${esc(new Date(item.createdAt).toLocaleString())} · ${esc(item.player || "Host")} · ${esc(item.event)}</div>`).join("<br>")
    : "No activity recorded.";

  startButton.disabled = room.archived || room.status !== "lobby";
  closeButton.disabled = room.archived;
  eventSelect.disabled = false;
}

async function refreshRoom() {
  if (!hostSession) return;
  const result = await api("/api/room", {
    action: "get",
    pin: hostSession.pin,
    hostToken: hostSession.hostToken
  });
  renderRoom(result.room);
}

async function loadEvents() {
  const result = await api("/api/events", null, "GET");
  eventSelect.innerHTML = result.events.map(event =>
    `<option value="${esc(event.id)}">${esc(event.name)} · ${esc(event.version)}</option>`
  ).join("");
  createButton.disabled = !result.events.length;
  if (!result.events.length) message.textContent = "No event definitions are registered.";
}

createButton.addEventListener("click", async () => {
  createButton.disabled = true;
  try {
    if (hostSession && !currentRoom?.archived && !window.confirm("Create another room? The current room will remain open.")) return;
    const result = await api("/api/room", { action: "create", eventId: eventSelect.value });
    hostSession = { pin: result.room.pin, hostToken: result.hostToken };
    sessionStorage.setItem(storageKey, JSON.stringify(hostSession));
    renderRoom(result.room);
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(() => refreshRoom().catch(error => { message.textContent = error.message; }), 5000);
  } catch (error) {
    message.textContent = error.message;
  } finally {
    createButton.disabled = !eventSelect.options.length;
  }
});

startButton.addEventListener("click", async () => {
  startButton.disabled = true;
  try {
    const result = await api("/api/room", {
      action: "start",
      pin: hostSession.pin,
      hostToken: hostSession.hostToken
    });
    renderRoom(result.room);
  } catch (error) {
    message.textContent = error.message;
    startButton.disabled = false;
  }
});

closeButton.addEventListener("click", async () => {
  closeButton.disabled = true;
  try {
    await api("/api/room", {
      action: "close",
      pin: hostSession.pin,
      hostToken: hostSession.hostToken
    });
    if (refreshTimer) clearInterval(refreshTimer);
    sessionStorage.removeItem(storageKey);
    hostSession = null;
    currentRoom = null;
    roomPin.textContent = "Host dashboard";
    message.textContent = "Room closed.";
    document.querySelector("#players").textContent = "No active room.";
    document.querySelector("#stage-controls").textContent = "No active room.";
    document.querySelector("#leaderboard").textContent = "No scores recorded.";
    document.querySelector("#activity-log").textContent = "No activity recorded.";
    startButton.disabled = true;
    eventSelect.disabled = false;
    closeButton.disabled = true;
  } catch (error) {
    message.textContent = error.message;
    closeButton.disabled = false;
  }
});

loadEvents()
  .then(() => hostSession ? refreshRoom() : null)
  .then(() => {
    if (hostSession && !currentRoom?.archived) refreshTimer = setInterval(() => refreshRoom().catch(error => { message.textContent = error.message; }), 5000);
  })
  .catch(error => { message.textContent = error.message; });
