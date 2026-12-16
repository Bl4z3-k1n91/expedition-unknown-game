const eventSelect = document.querySelector("#event-select");
const roomPin = document.querySelector("#room-pin");
const message = document.querySelector("#host-message");
const createButton = document.querySelector("#new-room");
const startButton = document.querySelector("#start-room");
const closeButton = document.querySelector("#close-room");
const ragtronControls = document.querySelector("#ragtron-controls");
const ragtronFinish = document.querySelector("#ragtron-finish");
const ragtronTwo = document.querySelector("#ragtron-round-two");
const ragtronTwoFinish = document.querySelector("#ragtron-r2-finish");
const storageKey = "competition-host-session";

let hostSession = JSON.parse(sessionStorage.getItem(storageKey) || "null");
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

async function refreshRagtron(pin, action = "board") {
  const status = document.querySelector("#ragtron-status");
  try {
    const result = await api("/api/ragtron", { action, room: pin, hostToken: hostSession.hostToken });
    if (currentRoom?.pin !== pin) return;
    const labels = { waiting: "Waiting to start", open: "Accepting submissions", closing: "Grading accepted submissions", published: "Scores published" };
    status.textContent = result.ready
      ? `${labels[result.status]} · ${result.submissions} submissions from ${result.teams} teams`
      : "Prepare the starter on the organizer machine with python -m ragtron.prepare.";
    startButton.disabled = !result.ready || result.status !== "waiting";
    closeButton.disabled = result.status === "open" || result.status === "closing";
    ragtronFinish.disabled = result.status !== "open";
    if (!ragtronTwo.hidden && result.status === "published") await refreshRagtronTwo(pin);
  } catch (error) {
    if (currentRoom?.pin === pin) {
      status.textContent = error.message;
      ragtronFinish.disabled = currentRoom.status !== "started";
    }
  }
}

async function refreshRagtronTwo(pin, action = "board") {
  const message = document.querySelector("#ragtron-r2-status");
  try {
    const board = await api("/api/ragtron", { action, round: "r2", room: pin, hostToken: hostSession.hostToken });
    if (currentRoom?.pin !== pin) return;
    const labels = { waiting: "Unlock Round 2 in Stage Control", open: "Accepting submissions", closing: "Grading submissions", published: "Scores published" };
    const status = board.status === "open" && !board.gradingConfigured ? "Practice open · configure the grading container for submissions" : labels[board.status];
    message.textContent = `${status} · ${board.submissions} submissions`;
    ragtronTwoFinish.disabled = board.status !== "open";
    closeButton.disabled = board.status === "open" || board.status === "closing";
  } catch (error) {
    if (currentRoom?.pin === pin) message.textContent = error.message;
  }
}

ragtronTwoFinish.addEventListener("click", async () => {
  if (!currentRoom || !window.confirm("Close Round 2 and publish scores after grading?")) return;
  ragtronTwoFinish.disabled = true;
  await refreshRagtronTwo(currentRoom.pin, "finish");
  await refreshRoom().catch(error => { message.textContent = error.message; });
});

ragtronFinish.addEventListener("click", async () => {
  if (!currentRoom || !window.confirm("Close Round 1 submissions and publish scores once grading finishes?")) return;
  ragtronFinish.disabled = true;
  await refreshRagtron(currentRoom.pin, "finish");
  await refreshRoom().catch(error => { message.textContent = error.message; });
});

function renderRoom(room) {
  currentRoom = room;
  roomPin.textContent = `Room ${room.pin}`;
  message.textContent = `${room.event.name} · ${room.status} · ${room.event.version}`;
  document.querySelector("#player-count").textContent = room.players.length;
  document.querySelector("#players").innerHTML = room.players.length
    ? room.players.map(player => `<div class="tag t-info">${esc(player.name)}</div>`).join(" ")
    : "Waiting for participants.";

  const unlocked = new Set(room.stageUnlocks.global);
  document.querySelector("#stage-controls").innerHTML = room.event.stages.map(stage =>
    `<div class="tag ${unlocked.has(stage.id) ? "t-success" : "t-info"}">${esc(stage.name)} · ${esc(stage.id)} · ${unlocked.has(stage.id) ? "unlocked" : "locked"}${unlocked.has(stage.id) ? "" : ` <button type="button" data-unlock-stage="${esc(stage.id)}">Unlock</button>`}</div>`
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
    ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>Team</th>${stages.map(stage => `<th>${esc(stage.name)}</th>`).join("")}<th>Total</th></tr></thead><tbody>${room.players.map(player => {
      const byStage = new Map(scores.filter(score => score.player === player.name).map(score => [score.stage, Number(score.points ?? score.score) || 0]));
      const values = stages.map(stage => byStage.get(stage.id) || 0);
      return `<tr><td>${esc(player.name)}</td>${values.map(value => `<td>${value.toFixed(2)}</td>`).join("")}<td>${values.reduce((sum, value) => sum + value, 0).toFixed(2)}</td></tr>`;
    }).join("")}</tbody></table></div>`
    : "Scores will appear when teams join and submit.";
  document.querySelector("#activity-log").innerHTML = room.activity.length
    ? room.activity.slice(0, 100).map(item => `<div class="tag t-info">${esc(new Date(item.createdAt).toLocaleString())} · ${esc(item.player || "Host")} · ${esc(item.event)}</div>`).join("<br>")
    : "No activity recorded.";

  const isRagtron = room.eventId === "ragtron";
  startButton.disabled = isRagtron || room.status !== "lobby";
  closeButton.disabled = isRagtron;
  eventSelect.disabled = false;
  ragtronControls.hidden = !isRagtron;
  ragtronControls.style.display = isRagtron ? "" : "none";
  if (isRagtron) {
    document.querySelector("#ragtron-projector").href = `/ragtron.html?room=${encodeURIComponent(room.pin)}`;
    ragtronTwo.hidden = !room.event.stages.some(stage => stage.id === "r2");
    if (!ragtronTwo.hidden) {
      document.querySelector("#ragtron-r2-projector").href = `/ragtron.html?room=${encodeURIComponent(room.pin)}&round=r2`;
    }
    void refreshRagtron(room.pin);
  }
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
    if (hostSession && !window.confirm("Create another room? The current room will remain open.")) return;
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
    ragtronControls.hidden = true;
    ragtronControls.style.display = "none";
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
    if (hostSession) refreshTimer = setInterval(() => refreshRoom().catch(error => { message.textContent = error.message; }), 5000);
  })
  .catch(error => { message.textContent = error.message; });
