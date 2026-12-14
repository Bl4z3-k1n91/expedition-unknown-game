const form = document.querySelector("#join-form");
const message = document.querySelector("#message");

form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = form.querySelector("button");
  const values = Object.fromEntries(new FormData(form));
  button.disabled = true;
  message.textContent = "Joining room…";
  try {
    const response = await fetch("/api/room", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "join",
        pin: values.room.replace(/\s/g, ""),
        player: values.player.trim()
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not join this room.");
    sessionStorage.setItem("competition-session", JSON.stringify({
      room: result.room.pin,
      player: values.player.trim()
    }));
    window.location.assign("/template.html");
  } catch (error) {
    message.textContent = error.message;
    button.disabled = false;
  }
});
