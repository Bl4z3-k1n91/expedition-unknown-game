const form = document.querySelector("#join-form");
const message = document.querySelector("#message");
const ragtronGuidance = document.querySelector("#ragtron-guidance");

async function requestRoom(body) {
  const response = await fetch("/api/room", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not connect to this room.");
  return result;
}

form.addEventListener("input", () => { ragtronGuidance.hidden = true; });

form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = form.querySelector("button");
  const values = Object.fromEntries(new FormData(form));
  button.disabled = true;
  ragtronGuidance.hidden = true;
  message.textContent = "Checking room…";
  try {
    const pin = values.room.trim();
    const player = values.player.trim();
    const saved = JSON.parse(sessionStorage.getItem("competition-session") || "null");
    const { room } = await requestRoom({ action: "get", pin });
    if (room.eventId === "ragtron") {
      document.querySelector("#ragtron-login-command").textContent =
        `python arena.py login --server "${window.location.origin}" --room ${room.pin} --team ${player || "YOUR_TEAM"}`;
      document.querySelector("#ragtron-resume-link").hidden = !(saved?.room === room.pin && saved.teamToken);
      ragtronGuidance.hidden = false;
      message.textContent = "This room uses the ARENA CLI.";
      return;
    }
    if (!player) {
      message.textContent = "Enter a team name to join this room.";
      form.elements.player.focus();
      return;
    }
    message.textContent = "Joining room…";
    const resume = saved?.room === pin && saved.player === player && saved.teamToken;
    const result = await requestRoom({
      action: resume ? "reconnect" : "join",
      pin,
      player,
      teamToken: resume || undefined
    });
    sessionStorage.setItem("competition-session", JSON.stringify({
      room: result.room.pin,
      player,
      teamToken: result.teamToken || resume
    }));
    window.location.assign("/template.html");
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
