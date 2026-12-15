export function mountArchiveRound(request, session) {
  const element = id => document.getElementById(id);
  const status = element("archive-status");
  const timer = element("archive-clock");
  const form = element("archive-form");
  const choices = element("archive-choices");
  const candidates = element("archive-candidates");
  const submit = element("archive-submit");
  const count = element("archive-selection");
  const storageKey = `clearway-archive:${session.room}:${session.player}`;
  const savedFiles = new Set(JSON.parse(sessionStorage.getItem(storageKey) || "[]"));
  let round;
  let busy = false;
  let deadline = 0;
  let nextPoll = 0;

  function chosenFiles() {
    return [...candidates.querySelectorAll("input:checked")].map(input => input.value);
  }

  function updateForm() {
    const selected = chosenFiles().length;
    const limit = round?.selectionCount ?? 3;
    choices.disabled = busy;
    submit.disabled = busy || round?.status !== "open" || selected !== limit;
    for (const input of candidates.querySelectorAll("input")) input.disabled = !input.checked && selected >= limit;
    count.textContent = `${selected} of ${limit} selected`;
  }

  function render(result) {
    const previousStatus = round?.status;
    round = result;
    form.hidden = result.status !== "open";
    if (result.status === "waiting") {
      status.textContent = "Waiting for the host to start the round. The timer begins for everyone at the same time.";
      return;
    }
    if (result.status === "open") {
      deadline = performance.now() + Math.max(0, result.deadline - result.serverTime);
      status.textContent = "Rebuild the final incident archive using the recovery notes.";
      if (previousStatus !== "open") {
        candidates.replaceChildren(...result.candidates.map(filename => {
          const label = document.createElement("label");
          const input = document.createElement("input");
          input.type = "checkbox";
          input.value = filename;
          input.checked = savedFiles.has(filename);
          const name = document.createElement("span");
          name.textContent = filename;
          label.append(input, name);
          return label;
        }));
      }
      return;
    }
    clearInterval(poll);
    sessionStorage.removeItem(storageKey);
    timer.textContent = "Round closed";
    status.textContent = result.status === "completed"
      ? `Archive verified. Score: ${result.score}/100.`
      : "Time expired. Archive Reconstruction closed with a score of 0/100.";
  }

  async function synchronize(action = "get") {
    if (busy) return;
    busy = true;
    updateForm();
    try {
      render(await request("/api/clearway-archive", {
        action, room: session.room, player: session.player, teamToken: session.teamToken,
        files: action === "submit" ? chosenFiles() : undefined
      }));
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      nextPoll = performance.now() + 2000;
      updateForm();
    }
  }

  form.addEventListener("change", () => {
    sessionStorage.setItem(storageKey, JSON.stringify(chosenFiles()));
    updateForm();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!submit.disabled) void synchronize("submit");
  });

  const poll = setInterval(() => {
    const now = performance.now();
    if (round?.status === "open") {
      const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
      timer.textContent = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
      if (remaining === 0 && now >= nextPoll) void synchronize();
    } else if (now >= nextPoll) {
      void synchronize();
    }
  }, 250);
  element("archive-panel").hidden = false;
  void synchronize();
}
