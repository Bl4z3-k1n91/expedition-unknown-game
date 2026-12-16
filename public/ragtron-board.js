const room = new URLSearchParams(location.search).get("room");
const round = new URLSearchParams(location.search).get("round") || "r1";
const status = document.querySelector("#round-status");
const body = document.querySelector("#leaderboard");
const results = document.querySelector("#results");
const labels = {
  waiting: "Waiting for the host to start",
  open: "Round open",
  closing: "Submissions closed. Grading in progress",
  published: "Official results"
};
if (round === "r3") {
  document.querySelector("h1").textContent = "Hallucination Court";
  document.querySelector("thead tr").replaceChildren(...["Rank", "Team", "F1", "Precision", "Recall", "Round points"].map(text => {
    const cell = document.createElement("th"); cell.scope = "col"; cell.textContent = text; return cell;
  }));
}

async function refresh() {
  try {
    const response = await fetch("/api/ragtron", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: round === "r3" ? "r3Board" : "board", room })
    });
    const board = await response.json();
    if (!response.ok) throw new Error(board.error);
    const total = Object.values(board.jobs || {}).reduce((sum, value) => sum + value, 0);
    status.textContent = `${labels[board.status] || board.status} · ${round === "r3" ? total + " grading jobs" : board.submissions + " submissions from " + board.teams + " teams"}`;
    results.hidden = board.status !== "published";
    body.replaceChildren(...board.leaderboard.map((entry, index) => {
      const row = document.createElement("tr");
      const values = round === "r3" ? [index + 1, entry.team, Number(entry.f1).toFixed(3), Number(entry.precision).toFixed(3), Number(entry.recall).toFixed(3), `${entry.points.toFixed(2)} / ${board.maxPoints}`] : [index + 1, entry.team, `${entry.hits}/${entry.total}`, `${entry.points.toFixed(2)} / ${board.maxPoints}`];
      for (const value of values) {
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
