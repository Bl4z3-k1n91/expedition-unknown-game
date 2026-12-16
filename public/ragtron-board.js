const parameters = new URLSearchParams(location.search);
const room = parameters.get("room");
const round = parameters.get("round") === "r2" ? "r2" : "r1";
if (round === "r2") {
  document.querySelector("#round-title").textContent = "Find the Sabotage";
  document.querySelector("#metric").textContent = "Checks passed";
}
const status = document.querySelector("#round-status");
const body = document.querySelector("#leaderboard");
const results = document.querySelector("#results");
const labels = {
  waiting: "Waiting for the host to start",
  open: "Round open",
  closing: "Submissions closed. Grading in progress",
  published: "Official results"
};

async function refresh() {
  try {
    const response = await fetch("/api/ragtron", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "board", room, round })
    });
    const board = await response.json();
    if (!response.ok) throw new Error(board.error);
    status.textContent = `${labels[board.status]} · ${board.submissions} submissions from ${board.teams} teams`;
    results.hidden = board.status !== "published";
    body.replaceChildren(...board.leaderboard.map((entry, index) => {
      const row = document.createElement("tr");
      const result = round === "r2" ? `${entry.checksPassed}/8` : `${entry.hits}/${entry.total}`;
      for (const value of [index + 1, entry.team, result, `${entry.points.toFixed(2)} / ${board.maxPoints}`]) {
        row.insertCell().textContent = value;
      }
      return row;
    }));
  } catch (error) {
    status.textContent = error.message;
  } finally {
    setTimeout(refresh, 3000);
  }
}

if (/^\d{6}$/.test(room || "")) {
  document.querySelector("#room").textContent = `Room ${room}`;
  void refresh();
} else {
  status.textContent = "Open the projector link from a RAGtron host room.";
}
