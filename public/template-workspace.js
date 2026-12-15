const session = JSON.parse(sessionStorage.getItem("competition-session") || "null");
if (!session?.room || !session?.player || !session?.teamToken) window.location.replace("/");

const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
async function request(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
}

let eventDefinition;
let datasetId;
let datasetVersion;

function showRagtronHandoff() {
  const panel = document.querySelector("#ragtron-handoff");
  const command = document.querySelector("#ragtron-resume-command");
  const tokenField = document.querySelector("#ragtron-team-token");
  const message = document.querySelector("#ragtron-copy-status");
  document.querySelector("#browser-workspace").style.display = "none";
  command.textContent = `python arena.py login --server "${window.location.origin}" --room ${session.room} --team ${session.player} --resume`;
  panel.hidden = false;

  document.querySelector("#ragtron-copy-token").addEventListener("click", async () => {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard access unavailable");
      await navigator.clipboard.writeText(session.teamToken);
      tokenField.value = "";
      tokenField.hidden = true;
      message.textContent = "Token copied. Paste it when the CLI prompts for it.";
    } catch {
      tokenField.value = session.teamToken;
      tokenField.hidden = false;
      tokenField.focus();
      tokenField.select();
      message.textContent = "Copy the selected token and paste it when the CLI prompts for it.";
    }
  });
}

function renderStages(stages, unlocks) {
  document.querySelector("#stage-list").innerHTML = stages.map(stage => {
    const unlocked = unlocks.includes(stage.id);
    const dependencies = stage.dependencies.length ? `Requires: ${stage.dependencies.join(", ")}` : "Initial stage";
    return `<div class="tag ${unlocked ? "t-success" : "t-info"}">${esc(stage.name)} · ${esc(stage.id)} · ${esc(dependencies)} · ${unlocked ? "available" : "locked"}</div>`;
  }).join(" ");
}

async function boot() {
  if (!session?.room || !session?.player || !session?.teamToken) return;
  const roomResult = await request("/api/room", {
    action: "reconnect",
    pin: session.room,
    player: session.player,
    teamToken: session.teamToken
  });
  const room = roomResult.room;
  eventDefinition = room.event;
  if (!eventDefinition) throw new Error("The event definition is unavailable for this room.");
  document.querySelector("#event-name").textContent = eventDefinition.name;
  document.querySelector("#event-description").textContent = `${eventDefinition.description || ""} · Version ${eventDefinition.version} · Room ${room.pin}`;
  if (room.eventId === "ragtron") {
    showRagtronHandoff();
    return;
  }
  const personal = room.stageUnlocks.players[session.player];
  renderStages(eventDefinition.stages, [...room.stageUnlocks.global, ...(Array.isArray(personal) ? personal : [])]);
  const stageOptions = eventDefinition.stages.map(stage =>
    `<option value="${esc(stage.id)}">${esc(stage.name)}</option>`
  ).join("");
  document.querySelector("#submission-stage").innerHTML = stageOptions;
  document.querySelector("#artifact-stage").innerHTML = stageOptions;

  if (!eventDefinition.datasetId) {
    document.querySelector("#dataset-panel").hidden = true;
    return;
  }
  const datasetResult = await request("/api/dataset", {
    stage: "manifest",
    datasetId: eventDefinition.datasetId,
    version: room.datasetVersion || eventDefinition.datasetVersion || undefined
  });
  const dataset = datasetResult.dataset;
  datasetId = dataset.id;
  datasetVersion = dataset.version;
  document.querySelector("#dataset-manifest").textContent = JSON.stringify(dataset, null, 2);
  document.querySelector("#dataset-files").innerHTML = dataset.publicFiles.map(file =>
    `<button class="btn btn--ghost" type="button" data-dataset-file="${esc(file.name)}">Download ${esc(file.name)} · ${esc(file.sizeBytes)} bytes</button>`
  ).join(" ");
}

document.querySelector("#dataset-files").addEventListener("click", async event => {
  const button = event.target.closest("[data-dataset-file]");
  if (!button) return;
  const status = document.querySelector("#dataset-status");
  button.disabled = true;
  status.textContent = `Downloading ${button.dataset.datasetFile}…`;
  try {
    const result = await request("/api/dataset", {
      stage: "download",
      datasetId,
      version: datasetVersion,
      fileName: button.dataset.datasetFile
    });
    if (await sha256(result.content) !== result.sha256) throw new Error("Downloaded dataset integrity check failed.");
    const blob = new Blob([result.content], { type: result.fileName.endsWith(".json") ? "application/json" : "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = result.fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = `Downloaded ${result.fileName} · SHA-256 ${result.sha256}`;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#issue-notebook").addEventListener("click", async () => {
  const output = document.querySelector("#notebook-result");
  try {
    const parameters = JSON.parse(document.querySelector("#notebook-parameters").value || "{}");
    if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) {
      throw new Error("Notebook parameters must be a JSON object.");
    }
    const result = await request("/api/notebooks", {
      eventId: eventDefinition.id,
      roomId: session.room,
      teamId: session.player,
      teamToken: session.teamToken,
      stageId: document.querySelector("#submission-stage").value,
      datasetVersion,
      parameters
    });
    const blob = new Blob([result.notebook], { type: "application/x-ipynb+json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${eventDefinition.id}-notebook.ipynb`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    output.textContent = `Notebook downloaded. Signed manifest:\n${result.manifest}`;
  } catch (error) {
    output.textContent = error.message;
  }
});

document.querySelector("#submit-artifact").addEventListener("click", async () => {
  const output = document.querySelector("#submission-result");
  try {
    const file = {
      name: document.querySelector("#artifact-name").value,
      bytes: Number(document.querySelector("#artifact-size").value),
      mimeType: document.querySelector("#artifact-mime").value
    };
    const result = await request("/api/submissions", {
      room: session.room,
      player: session.player,
      teamToken: session.teamToken,
      stage: document.querySelector("#artifact-stage").value,
      files: [file]
    });
    output.textContent = JSON.stringify(result, null, 2);
  } catch (error) {
    output.textContent = error.message;
  }
});

boot().catch(error => {
  document.querySelector("#event-name").textContent = "Workspace unavailable";
  document.querySelector("#event-description").textContent = error.message;
});
