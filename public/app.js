const form = document.querySelector("#join-form");
const message = document.querySelector("#message");

form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = form.querySelector("button");
  const values = Object.fromEntries(new FormData(form));
  button.disabled = true;
  message.textContent = "Joining room…";
  try {
    const pin = values.room.trim();
    const player = values.player.trim();
    const saved = JSON.parse(sessionStorage.getItem("competition-session") || "null");
    const resume = saved?.room === pin && saved.player === player && saved.teamToken;
    const response = await fetch("/api/room", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: resume ? "reconnect" : "join",
        pin,
        player,
        teamToken: resume || undefined
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not join this room.");
    sessionStorage.setItem("competition-session", JSON.stringify({
      room: result.room.pin,
      player,
      teamToken: result.teamToken || resume
    }));
    window.location.assign("/template.html");
  } catch (error) {
    message.textContent = error.message;
    button.disabled = false;
  }
});
