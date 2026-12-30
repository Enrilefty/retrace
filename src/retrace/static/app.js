"use strict";
const $ = (id) => document.getElementById(id);
const escapeHTML = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const state = {
  zoom: 1,
  fit: false,
  graphWidth: 460,
  graphHeight: 268,
  runs: [],
  runLimit: 100,
  selected: new URLSearchParams(location.hash.slice(1)).get("run"),
  task: new URLSearchParams(location.hash.slice(1)).get("task"),
  detail: null,
  filter: "all",
  events: [],
  cursor: 0,
  busy: false,
  // Advances whenever the journal is reset, so late responses are discarded.
  generation: 0,
  eventRenderKey: "",
};
const badge = (status) =>
  `<span class="badge ${escapeHTML(status)}">${escapeHTML(status)}</span>`;
const duration = (seconds) => {
  if (seconds < 1) return `${Math.round(Math.max(0, seconds) * 1000)} ms`;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days) return `${days}d ${hours}h`;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m ${total % 60}s`;
};
const clock = (seconds) =>
  new Date(seconds * 1000).toLocaleTimeString([], { hour12: false });
const fullTime = (seconds) => new Date(seconds * 1000).toLocaleString();
// A bare clock time is ambiguous once history spans more than one day.
const when = (seconds) =>
  new Date(seconds * 1000).toDateString() === new Date().toDateString()
    ? clock(seconds)
    : `${new Date(seconds * 1000).toLocaleDateString([], { month: "short", day: "numeric" })} ${clock(seconds)}`;
// Polling redraws every second. Leave unchanged content alone so it does not
// clear a text selection or drop focus while someone is reading or copying.
const rendered = new WeakMap();
function setHTML(element, html) {
  if (rendered.get(element) === html) return;
  element.innerHTML = html;
  rendered.set(element, html);
}
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}
const VIEWS = ["graph", "timeline", "epochs", "data"];
const effective = (run) =>
  run.status === "running" && run.lease_until < Date.now() / 1000
    ? "interrupted"
    : run.status;
const needsAttention = (run) =>
  ["failed", "paused", "interrupted", "waiting"].includes(effective(run));
async function api(path) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}
function renderRuns() {
  $("load-runs").hidden =
    state.runs.length < state.runLimit || state.runLimit >= 1000;
  $("reset-runs").hidden = state.runLimit === 100;
  $("history-summary").textContent =
    state.runLimit >= 1000 && state.runs.length >= 1000
      ? "Latest 1,000 runs loaded. Use retrace runs --before for older history."
      : `${state.runs.length} recent runs loaded · search and filters apply to this list`;
  const focusedRun = document.activeElement?.dataset.run;
  $("run-count").textContent = state.runs.length;
  $("stat-total").textContent = state.runs.length;
  $("stat-success").textContent = state.runs.filter(
    (r) => r.status === "succeeded",
  ).length;
  $("stat-running").textContent = state.runs.filter(
    (r) => effective(r) === "running",
  ).length;
  $("stat-attention").textContent = state.runs.filter(needsAttention).length;
  const query = $("search").value.toLowerCase();
  const runs = state.runs.filter(
    (r) =>
      `${r.name} ${r.id}`.toLowerCase().includes(query) &&
      (state.filter === "all" ||
        (state.filter === "attention"
          ? needsAttention(r)
          : r.status === state.filter)),
  );
  setHTML(
    $("run-list"),
    runs.length
      ? runs
          .map(
            (r) =>
              `<button class="run-card ${r.id === state.selected ? "selected" : ""}" data-run="${escapeHTML(r.id)}" aria-pressed="${r.id === state.selected}"><span class="name">${escapeHTML(r.name)}</span><span class="id">${escapeHTML(r.id.slice(0, 20))}</span><span class="row">${badge(effective(r))}<time title="${escapeHTML(fullTime(r.created_at))}">${escapeHTML(when(r.created_at))}</time></span></button>`,
          )
          .join("")
      : '<p class="no-results">No matching runs.<br>Try another search or run <code>retrace demo</code>.</p>',
  );
  if (focusedRun) {
    [...document.querySelectorAll("[data-run]")]
      .find((node) => node.dataset.run === focusedRun)
      ?.focus({ preventScroll: true });
  }
}
// Shown inside a 128px node: how long the latest attempt took, then how many.
const attemptNote = (attempt, count) =>
  (attempt?.finished_at
    ? ` · ${duration(attempt.finished_at - attempt.started_at)}`
    : "") + (count > 1 ? ` · ${count}×` : "");
function renderGraph(detail) {
  const focusedTask = document.activeElement?.dataset.task;
  const definitions = detail.run.manifest.tasks;
  const latest = new Map(
    detail.attempts.map((attempt) => [attempt.task_name, attempt]),
  );
  const levels = new Map();
  const byName = new Map(definitions.map((t) => [t.name, t]));
  function level(name) {
    if (!levels.has(name))
      levels.set(name, Math.max(-1, ...byName.get(name).needs.map(level)) + 1);
    return levels.get(name);
  }
  definitions.forEach((t) => level(t.name));
  const columns = [];
  definitions.forEach((t) => {
    const n = levels.get(t.name);
    (columns[n] ||= []).push(t);
  });
  const maxRows = Math.max(...columns.map((c) => c.length));
  const height = Math.max(268, maxRows * 84 + 56);
  const width = Math.max(460, columns.length * 155 + 35);
  const positions = new Map();
  columns.forEach((column, i) =>
    column.forEach((t, j) =>
      positions.set(t.name, {
        x: 22 + i * 155,
        y: height / 2 - column.length * 42 + j * 84 + 12,
      }),
    ),
  );
  let paths = "";
  definitions.forEach((t) =>
    t.needs.forEach((dep) => {
      const from = positions.get(dep),
        to = positions.get(t.name);
      const x1 = from.x + 128,
        y1 = from.y + 30,
        x2 = to.x,
        y2 = to.y + 30;
      paths += `<path class="edge" d="M${x1} ${y1} C${x1 + 16} ${y1},${x2 - 16} ${y2},${x2} ${y2}"/>`;
    }),
  );
  state.graphWidth = width;
  state.graphHeight = height;
  applyZoom();
  $("graph").style.width = `${width}px`;
  $("graph").style.height = `${height}px`;
  setHTML(
    $("graph"),
    `<svg width="${width}" height="${height}" aria-hidden="true">${paths}</svg>` +
      definitions
        .map((t) => {
          const p = positions.get(t.name),
            s = detail.tasks[t.name];
          const icon =
            s.status === "succeeded"
              ? "✓"
              : s.status === "failed"
                ? "!"
                : s.status === "cancelled"
                  ? "×"
                  : s.status === "running"
                    ? "◌"
                    : s.status === "waiting"
                      ? "◇"
                      : "·";
          return `<button class="node ${escapeHTML(s.status)} ${t.name === state.task ? "selected" : ""}" data-task="${escapeHTML(t.name)}" aria-label="${escapeHTML(t.name)}: ${escapeHTML(s.status)}, ${s.attempts} attempt${s.attempts === 1 ? "" : "s"}" style="left:${p.x}px;top:${p.y}px"><span class="node-name">${escapeHTML(t.name)}<span class="check">${icon}</span></span><span class="node-state">${escapeHTML(s.status)}${attemptNote(latest.get(t.name), s.attempts)}</span></button>`;
        })
        .join(""),
  );
  if (focusedTask) {
    [...document.querySelectorAll("[data-task]")]
      .find((node) => node.dataset.task === focusedTask)
      ?.focus({ preventScroll: true });
  }
}
function renderTimeline(detail) {
  const attempts = detail.attempts;
  if (!attempts.length) {
    setHTML($("timeline-view"), '<p class="muted">No attempts yet.</p>');
    return;
  }
  const start = Math.min(...attempts.map((a) => a.started_at));
  const end = Math.max(
    ...attempts.map((a) => a.finished_at || Date.now() / 1000),
  );
  const span = Math.max(0.001, end - start);
  setHTML(
    $("timeline-view"),
    '<div class="small-label">WALL-CLOCK ATTEMPTS · FAILED AND INTERRUPTED WORK REMAINS VISIBLE</div>' +
      attempts
        .map(
          (a) =>
            `<div class="attempt"><span>${escapeHTML(a.task_name)} <small>#${a.number}</small></span><div class="attempt-track" title="${escapeHTML(a.status)}"><div class="attempt-bar ${escapeHTML(a.status)}" style="left:${(100 * (a.started_at - start)) / span}%;width:${(100 * ((a.finished_at || end) - a.started_at)) / span}%"></div></div><small>${duration((a.finished_at || end) - a.started_at)}<br>${escapeHTML(a.status)}</small></div>`,
        )
        .join(""),
  );
}
function renderEpochs(detail) {
  const claims = new Map(
    state.events
      .filter((event) => event.kind === "run.claimed")
      .map((event) => [event.payload.epoch, event]),
  );
  const epochs = [
    ...new Set([
      ...claims.keys(),
      ...detail.attempts.map((attempt) => attempt.epoch),
      ...(detail.run.status === "running" ? [detail.run.epoch] : []),
    ]),
  ]
    .filter((epoch) => Number.isInteger(epoch) && epoch > 0)
    .sort((a, b) => a - b);
  if (!epochs.length) {
    setHTML(
      $("epochs-view"),
      '<p class="muted">No worker has claimed this run yet.</p>',
    );
    return;
  }
  const cards = epochs.map((epoch, index) => {
    const attempts = detail.attempts.filter(
      (attempt) => attempt.epoch === epoch,
    );
    const claim = claims.get(epoch);
    let status = "completed";
    if (epoch === detail.run.epoch && detail.run.status === "running")
      status = effective(detail.run) === "running" ? "active" : "expired";
    else if (
      epoch === detail.run.epoch &&
      ["paused", "cancelled"].includes(detail.run.status)
    )
      status = detail.run.status;
    else if (attempts.some((attempt) => attempt.status === "interrupted"))
      status = "interrupted";
    else if (attempts.some((attempt) => attempt.status === "failed"))
      status = "failed";
    const origin = claim?.at ?? attempts[0]?.started_at;
    const recovered =
      Number.isSafeInteger(claim?.payload.recovered) &&
      claim.payload.recovered > 0
        ? claim.payload.recovered
        : 0;
    const meter = attempts.length
      ? attempts
          .map(
            (attempt) =>
              `<span class="epoch-segment ${escapeHTML(attempt.status)}" title="${escapeHTML(attempt.task_name)}: ${escapeHTML(attempt.status)}"></span>`,
          )
          .join("")
      : '<span class="epoch-segment empty"></span>';
    const card = `<div class="epoch-card ${status}" role="listitem"><div class="epoch-card-head"><span>EPOCH ${String(epoch).padStart(2, "0")}</span><span class="epoch-state">${status}</span></div><strong>${attempts.length} attempt${attempts.length === 1 ? "" : "s"}</strong><div class="epoch-meter" aria-label="${attempts.length} task attempts">${meter}</div><small>${origin ? `Claimed ${clock(origin)}` : "Claim time outside recent journal"} · ${recovered ? `${recovered} recovered` : "new claim"}</small></div>`;
    return index === 0
      ? card
      : `<span class="epoch-arrow" aria-hidden="true">→</span>${card}`;
  });
  setHTML(
    $("epochs-view"),
    '<div class="epoch-intro"><strong>Ownership handoffs</strong><p>Each claim advances the fencing epoch. Earlier workers cannot commit after a new owner takes over.</p></div>' +
      `<div class="epoch-flow" role="list" aria-label="Worker ownership epochs">${cards.join("")}</div>` +
      '<p class="epoch-note">Attempt colors: green committed · amber failed · coral interrupted · blue running. Claim times may be absent when the live journal has retained only recent events.</p>',
  );
}
// Run IDs are caller-chosen text. Only offer ones that every shell reads as a
// single plain argument, so a stored ID can never change a pasted command.
const plainArgument = (value) => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(value);
function nextStep(detail) {
  const run = detail.run;
  const id = plainArgument(run.id) ? run.id : "RUN_ID";
  const tasks = Object.values(detail.tasks);
  const failed = tasks.filter((task) => task.status === "failed");
  const retry = {
    text: "Preview which steps would run again, then retry. Completed checkpoints are kept.",
    commands: [
      `retrace retry MODULE:ATTRIBUTE ${id} --dry-run`,
      `retrace retry MODULE:ATTRIBUTE ${id}`,
    ],
  };
  const status = effective(run);
  if (status === "failed")
    return {
      title: `${failed.length} failed step${failed.length === 1 ? "" : "s"}: fix the cause, then retry`,
      parts: [retry],
    };
  if (status === "waiting") {
    const received = new Set(detail.signals.map((signal) => signal.name));
    const names = [
      ...new Set(
        run.manifest.tasks
          .filter((task) => detail.tasks[task.name].status === "waiting")
          .map((task) => task.wait_for)
          .filter((name) => name && !received.has(name)),
      ),
    ];
    return {
      title: `Waiting for ${names.length === 1 ? "a signal" : `${names.length} signals`}: ${names.join(", ")}`,
      parts: [
        {
          text: "Write the decision as JSON in payload.json. A signal is delivered once and cannot be changed. A worker then continues the run, or use retrace resume.",
          commands: names.map(
            (name) =>
              `retrace signal ${id} ${name} --payload-file payload.json`,
          ),
        },
        ...(failed.length ? [retry] : []),
      ],
    };
  }
  if (status === "paused" || status === "interrupted")
    return {
      title:
        status === "paused"
          ? "Paused before finishing"
          : "The worker stopped responding and its lease expired",
      parts: [
        {
          text: "A running worker for this workflow picks it up automatically. To continue it yourself:",
          commands: [`retrace resume MODULE:ATTRIBUTE ${id}`],
        },
      ],
    };
  if (status === "pending" && run.ready_at > Date.now() / 1000)
    return {
      title: `Scheduled for ${fullTime(run.ready_at)}`,
      parts: [
        {
          text: "A running worker starts it after that time.",
          commands: ["retrace worker MODULE:ATTRIBUTE"],
        },
      ],
    };
  if (status === "pending")
    return {
      title: "Queued: waiting for a worker",
      parts: [
        {
          text: "Start a worker if none is running for this workflow.",
          commands: ["retrace worker MODULE:ATTRIBUTE"],
        },
      ],
    };
  return null;
}
function renderNextStep(detail) {
  const step = nextStep(detail);
  $("next-step").hidden = !step;
  if (!step) return;
  const commands = step.parts.flatMap((part) => part.commands);
  const notes = [
    commands.some((command) => command.includes("MODULE:ATTRIBUTE")) &&
      "Replace MODULE:ATTRIBUTE with your workflow, such as examples.pipeline:workflow.",
    commands.some((command) => command.includes("RUN_ID")) &&
      "Replace RUN_ID with this run's ID, quoted for your shell.",
    "If this database is not ./retrace.db, add --db PATH right after retrace.",
  ].filter(Boolean);
  setHTML(
    $("next-step"),
    `<h3>${escapeHTML(step.title)}</h3>` +
      step.parts
        .map(
          (part) =>
            `<p>${escapeHTML(part.text)}</p>` +
            part.commands
              .map(
                (command) =>
                  `<div class="command"><code>${escapeHTML(command)}</code><button type="button" class="icon-button" data-copy="${escapeHTML(command)}" aria-label="Copy command: ${escapeHTML(command)}">Copy</button></div>`,
              )
              .join(""),
        )
        .join("") +
      `<p>${escapeHTML(notes.join(" "))}</p>`,
  );
}
function renderData(detail) {
  const received = new Map(
    detail.signals.map((signal) => [signal.name, signal]),
  );
  const expected = detail.run.manifest.tasks
    .map((task) => task.wait_for)
    .filter(Boolean);
  const names = [...new Set([...expected, ...received.keys()])].sort();
  setHTML(
    $("data-view"),
    `<section><h3>Run input</h3><pre id="run-input">${escapeHTML(JSON.stringify(detail.run.input, null, 2))}</pre></section>` +
      `<section><h3>Signals</h3>${
        names
          .map((name) => {
            const signal = received.get(name);
            return `<div class="signal-row"><strong>${escapeHTML(name)}</strong><span class="muted">${signal ? `Received ${escapeHTML(fullTime(signal.received_at))}` : "Not received"}</span>${signal ? `<pre>${escapeHTML(JSON.stringify(signal.payload, null, 2))}</pre>` : ""}</div>`;
          })
          .join("") ||
        '<p class="muted">This workflow does not wait for any signals.</p>'
      }</section>`,
  );
}
async function copyText(button, text) {
  const label = (button.dataset.label ||= button.textContent.trim());
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Copy failed";
  }
  setTimeout(() => (button.textContent = label), 1500);
}
function renderTask() {
  if (!state.detail) return;
  const task = state.detail.tasks[state.task];
  if (!task) return;
  $("task-title").textContent = task.name;
  $("task-badge").textContent = task.status;
  $("task-badge").className = `badge ${task.status}`;
  const lifetimeFailures = state.detail.attempts.filter(
    (a) => a.task_name === task.name && a.status === "failed",
  ).length;
  $("task-meta").textContent =
    `${task.attempts} attempt${task.attempts === 1 ? "" : "s"} · ${lifetimeFailures} lifetime failure${lifetimeFailures === 1 ? "" : "s"} · ${task.failures} in current budget`;
  $("copy-output").disabled = !task.error && task.status !== "succeeded";
  setText(
    $("task-output"),
    task.error ||
      (task.status === "succeeded"
        ? JSON.stringify(task.output, null, 2)
        : task.status === "waiting"
          ? `Waiting for signal: ${state.detail.run.manifest.tasks.find((item) => item.name === task.name)?.wait_for || "unknown"}`
          : "No committed output yet."),
  );
}
function renderDetail() {
  const detail = state.detail;
  if (!detail) return;
  const run = detail.run;
  $("empty").hidden = true;
  $("run-detail").hidden = false;
  $("run-id").textContent = `RUN / ${run.id}`;
  $("workflow-name").textContent = run.name;
  $("download-report").href = `/api/runs/${encodeURIComponent(run.id)}/report`;
  $("download-report").download =
    `retrace-${run.id.replace(/[^a-zA-Z0-9_-]/g, "_")}.report.json`;
  $("download-trace").href = `/api/runs/${encodeURIComponent(run.id)}/trace`;
  $("download-trace").download =
    `retrace-${run.id.replace(/[^a-zA-Z0-9_-]/g, "_")}.trace.json`;
  $("run-status").textContent = effective(run);
  $("run-status").className = `badge ${effective(run)}`;
  document.title = `${effective(run)} · ${run.name} — Retrace`;
  $("run-version").textContent = `Definition v${run.version}`;
  $("run-duration").title = `Created ${fullTime(run.created_at)}`;
  $("run-duration").textContent = duration(
    (run.status === "running" ? Date.now() / 1000 : run.updated_at) -
      run.created_at,
  );
  $("run-epoch").textContent = `Worker epoch ${run.epoch}`;
  const tasks = Object.values(detail.tasks);
  $("checkpoint-count").textContent =
    `${tasks.filter((t) => t.status === "succeeded").length}/${tasks.length} checkpoints`;
  if (!state.task || !detail.tasks[state.task])
    state.task = tasks.find((t) => t.failures > 0)?.name || tasks[0]?.name;
  writeLocation(true);
  renderGraph(detail);
  renderTimeline(detail);
  renderEpochs(detail);
  renderNextStep(detail);
  renderData(detail);
  renderTask();
}
function syncOptions(id, choices) {
  const element = $(id);
  const signature = JSON.stringify(choices);
  if (element.dataset.choices === signature) return;
  const value = element.value;
  element.innerHTML = choices
    .map(
      ([key, label]) =>
        `<option value="${escapeHTML(key)}">${escapeHTML(label)}</option>`,
    )
    .join("");
  element.value = choices.some(([key]) => key === value) ? value : "";
  element.dataset.choices = signature;
}
function filteredEvents() {
  const task = $("event-task").value;
  const kind = $("event-kind").value;
  const query = $("event-query").value.toLowerCase();
  return state.events.filter(
    (event) =>
      (!task ||
        (task === "__run__"
          ? event.task_name === null
          : event.task_name === task)) &&
      (!kind || event.kind === kind) &&
      (!query ||
        `${event.kind} ${event.task_name || ""} ${JSON.stringify(event.payload)}`
          .toLowerCase()
          .includes(query)),
  );
}
function renderEvents() {
  syncOptions("event-task", [
    ["", "All tasks"],
    ["__run__", "Run events"],
    ...Object.keys(state.detail?.tasks || {})
      .sort()
      .map((name) => [name, name]),
  ]);
  const kinds = new Set(state.events.map((event) => event.kind));
  if ($("event-kind").value) kinds.add($("event-kind").value);
  syncOptions("event-kind", [
    ["", "All kinds"],
    ...[...kinds].sort().map((kind) => [kind, kind]),
  ]);
  const filtered = filteredEvents();
  const list = $("event-list");
  const oldTop = list.scrollTop,
    oldHeight = list.scrollHeight;
  const key = JSON.stringify([
    state.selected,
    $("event-task").value,
    $("event-kind").value,
    $("event-query").value,
  ]);
  const open = new Set(
    [...list.querySelectorAll("details[open]")].map((el) => el.dataset.event),
  );
  $("event-count").textContent =
    `${filtered.length} / ${state.events.length} shown`;
  $("export-events").disabled = filtered.length === 0;
  setHTML(
    list,
    filtered
      .slice()
      .reverse()
      .map((e) => {
        const payload = Object.fromEntries(
          Object.entries(e.payload).filter(([, value]) => value !== null),
        );
        const details = Object.keys(payload).length
          ? `<details data-event="${e.id}" ${open.has(String(e.id)) ? "open" : ""}><summary>Payload</summary><pre>${escapeHTML(JSON.stringify(payload, null, 2))}</pre></details>`
          : "";
        return `<div class="event" data-event-id="${e.id}"><time title="${escapeHTML(fullTime(e.at))}">${clock(e.at)}</time><div><strong>${escapeHTML(e.kind)}</strong><small>${escapeHTML(e.task_name || "run")}${e.payload.error ? ` · ${escapeHTML(e.payload.error)}` : ""}</small>${details}</div></div>`;
      })
      .join("") || '<p class="no-results">No events match these filters.</p>',
  );
  list.scrollTop =
    key === state.eventRenderKey && oldTop > 4
      ? Math.max(0, oldTop + list.scrollHeight - oldHeight)
      : 0;
  state.eventRenderKey = key;
  $("event-retention").textContent =
    state.events.length >= 1000
      ? "Showing the latest 1,000 retained events. Use retrace events for the full journal."
      : "Export includes shown events in chronological order.";
}
function clearEventFilters() {
  $("event-task").value = "";
  $("event-kind").value = "";
  $("event-query").value = "";
}
async function refresh() {
  if (state.busy) return;
  state.busy = true;
  const requestedLimit = state.runLimit;
  try {
    state.runs = (await api(`/api/runs?limit=${requestedLimit}`)).runs;
    if (!state.selected && state.runs.length) state.selected = state.runs[0].id;
    renderRuns();
    if (state.selected) {
      const selected = state.selected;
      const generation = state.generation;
      const [detail, journal] = await Promise.all([
        api(`/api/runs/${encodeURIComponent(selected)}`),
        api(
          `/api/runs/${encodeURIComponent(selected)}/events?after=${state.cursor}`,
        ),
      ]);
      if (generation !== state.generation) return;
      state.detail = detail;
      state.cursor = journal.cursor;
      state.events = [...state.events, ...journal.events].slice(-1000);
      renderDetail();
      renderEvents();
    }
    setHTML(
      $("connection"),
      '<span class="dot"></span>Live · polling every second',
    );
    $("connection").className = "connection";
  } catch (error) {
    setHTML(
      $("connection"),
      error.status === 404
        ? "Run not found · select another run"
        : "Connection lost · retrying",
    );
    $("connection").className = "connection offline";
  } finally {
    state.busy = false;
    if (requestedLimit !== state.runLimit) {
      refresh();
    } else {
      $("load-runs").disabled = false;
      $("reset-runs").disabled = false;
    }
  }
}
$("load-runs").addEventListener("click", () => {
  $("load-runs").disabled = true;
  $("reset-runs").disabled = true;
  state.runLimit = Math.min(1000, state.runLimit + 100);
  refresh();
});
$("reset-runs").addEventListener("click", () => {
  $("load-runs").disabled = true;
  $("reset-runs").disabled = true;
  state.runLimit = 100;
  refresh();
});
$("search").addEventListener("input", renderRuns);
$("refresh").addEventListener("click", refresh);
document.querySelectorAll("[data-filter]").forEach((button) =>
  button.addEventListener("click", () => {
    state.filter = button.dataset.filter;
    document
      .querySelectorAll("[data-filter]")
      .forEach((b) => b.classList.toggle("selected", b === button));
    renderRuns();
  }),
);
$("run-list").addEventListener("click", (event) => {
  const card = event.target.closest("[data-run]");
  if (card) selectRun(card.dataset.run);
});
function selectRun(id) {
  if (id === state.selected) return;
  state.selected = id;
  state.task = null;
  writeLocation();
  state.generation++;
  state.events = [];
  state.cursor = 0;
  state.detail = null;
  clearEventFilters();
  $("run-detail").hidden = true;
  renderRuns();
  refresh();
}
document.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing)
    return;
  if (event.target.closest("input, select, textarea")) {
    if (event.key === "Escape") event.target.blur();
    return;
  }
  if (event.key === "/") {
    event.preventDefault();
    $("search").focus();
  } else if (event.key === "j" || event.key === "k") {
    const cards = [...$("run-list").querySelectorAll("[data-run]")];
    if (!cards.length) return;
    const current = cards.findIndex(
      (card) => card.dataset.run === state.selected,
    );
    const next =
      current < 0
        ? 0
        : Math.max(
            0,
            Math.min(cards.length - 1, current + (event.key === "j" ? 1 : -1)),
          );
    const id = cards[next].dataset.run;
    selectRun(id);
    [...$("run-list").querySelectorAll("[data-run]")]
      .find((card) => card.dataset.run === id)
      ?.scrollIntoView({ block: "nearest" });
  }
});
$("next-step").addEventListener("click", (event) => {
  const button = event.target.closest("[data-copy]");
  if (button) copyText(button, button.dataset.copy);
});
$("copy-output").addEventListener("click", () =>
  copyText($("copy-output"), $("task-output").textContent),
);
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const currentTheme = () =>
  document.documentElement.dataset.theme ||
  (systemDark.matches ? "dark" : "light");
function labelTheme() {
  $("theme-toggle").textContent =
    currentTheme() === "dark" ? "Light theme" : "Dark theme";
}
$("theme-toggle").addEventListener("click", () => {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("retrace-inspector-theme", next);
  } catch {
    // Storage can be disabled; the choice still applies to this page.
  }
  labelTheme();
});
systemDark.addEventListener("change", labelTheme);
labelTheme();
$("graph").addEventListener("click", (event) => {
  const node = event.target.closest("[data-task]");
  if (!node) return;
  state.task = node.dataset.task;
  writeLocation();
  document
    .querySelectorAll("[data-task]")
    .forEach((n) =>
      n.classList.toggle("selected", n.dataset.task === state.task),
    );
  renderTask();
});
$("filter-step").addEventListener("click", () => {
  clearEventFilters();
  $("event-task").value = state.task || "";
  renderEvents();
});
$("clear-events").addEventListener("click", () => {
  clearEventFilters();
  renderEvents();
});
["event-task", "event-kind"].forEach((id) =>
  $(id).addEventListener("change", renderEvents),
);
$("event-query").addEventListener("input", renderEvents);
$("export-events").addEventListener("click", () => {
  const events = filteredEvents();
  if (!events.length) return;
  const url = URL.createObjectURL(
    new Blob([events.map((e) => JSON.stringify(e)).join("\n") + "\n"], {
      type: "application/x-ndjson",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `retrace-${state.selected.replace(/[^a-zA-Z0-9_-]/g, "_")}-events.jsonl`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
document.querySelectorAll("[data-view]").forEach((button) =>
  button.addEventListener("click", () => {
    document
      .querySelectorAll("[data-view]")
      .forEach((b) => b.setAttribute("aria-selected", String(b === button)));
    for (const view of VIEWS)
      $(`${view}-view`).hidden = button.dataset.view !== view;
    writeLocation();
  }),
);
setInterval(refresh, 1000);

function applyZoom() {
  const viewport = document.querySelector(".graph-scroll");
  if (state.fit && viewport.clientWidth)
    state.zoom = Math.min(1, viewport.clientWidth / state.graphWidth);
  $("graph").style.transform = `scale(${state.zoom})`;
  $("graph-stage").style.width = `${state.graphWidth * state.zoom}px`;
  $("graph-stage").style.height = `${state.graphHeight * state.zoom}px`;
  $("zoom-level").textContent = `${Math.round(state.zoom * 100)}%`;
  $("zoom-out").disabled = state.zoom <= 0.25;
  $("zoom-in").disabled = state.zoom >= 2;
}
for (const [id, change] of [
  ["zoom-in", 0.25],
  ["zoom-out", -0.25],
]) {
  $(id).addEventListener("click", () => {
    state.fit = false;
    state.zoom = Math.max(0.25, Math.min(2, state.zoom + change));
    applyZoom();
  });
}
$("zoom-fit").addEventListener("click", () => {
  state.fit = true;
  applyZoom();
});
$("zoom-reset").addEventListener("click", () => {
  state.fit = false;
  state.zoom = 1;
  applyZoom();
});
new ResizeObserver(applyZoom).observe(document.querySelector(".graph-scroll"));

function writeLocation(replace = false) {
  if (!state.selected) return;
  const params = new URLSearchParams({ run: state.selected });
  if (state.task) params.set("task", state.task);
  const view = VIEWS.slice(1).find((name) => !$(`${name}-view`).hidden);
  if (view) params.set("view", view);
  const hash = `#${params}`;
  if (location.hash !== hash)
    history[replace ? "replaceState" : "pushState"](null, "", hash);
  $("permalink").href = hash;
}
function readLocation() {
  const params = new URLSearchParams(location.hash.slice(1));
  state.selected = params.get("run");
  state.task = params.get("task");
  state.detail = null;
  state.generation++;
  state.events = [];
  state.cursor = 0;
  clearEventFilters();
  $("run-detail").hidden = true;
  const view = VIEWS.includes(params.get("view"))
    ? params.get("view")
    : "graph";
  for (const name of VIEWS) $(`${name}-view`).hidden = view !== name;
  document
    .querySelectorAll("[data-view]")
    .forEach((button) =>
      button.setAttribute(
        "aria-selected",
        String(button.dataset.view === view),
      ),
    );
  refresh();
}
window.addEventListener("hashchange", readLocation);
readLocation();

let healthBusy = false;
async function refreshHealth() {
  if (healthBusy) return;
  healthBusy = true;
  const hours = $("health-window").value;
  try {
    const health = await api(`/api/health?hours=${hours}`);
    if (hours !== $("health-window").value) return;
    $("health-scope").textContent =
      `${health.sampled_runs} runs created in the last ${hours} hours · ${health.truncated ? `latest ${health.limit} of ${health.matched_runs} matching runs · ` : ""}updates every 10 seconds`;
    $("health-rows").innerHTML = health.workflows.length
      ? health.workflows
          .map((item) => {
            const failed = item.statuses.failed || 0;
            const rate =
              item.failure_rate === null
                ? "—"
                : `${(item.failure_rate * 100).toFixed(1)}%`;
            const latency =
              item.p95_completion_seconds === null
                ? "—"
                : duration(item.p95_completion_seconds);
            return `<tr><td>${escapeHTML(item.name)}<small>v${escapeHTML(item.version)} · ${item.runs} runs · ${item.recovered_runs} recovered after failure</small></td><td class="${failed ? "health-alert" : ""}">${failed} / ${item.completed_runs} (${rate})</td><td>${escapeHTML(latency)}</td><td>${item.failed_attempts}</td><td class="${item.expired_leases ? "health-alert" : ""}">${item.expired_leases}</td></tr>`;
          })
          .join("")
      : '<tr><td colspan="5">No runs created in this period.</td></tr>';
  } catch {
    $("health-scope").textContent = "Workflow health unavailable · retrying";
  } finally {
    healthBusy = false;
    if (hours !== $("health-window").value) refreshHealth();
  }
}
$("health-window").addEventListener("change", refreshHealth);
$("refresh").addEventListener("click", refreshHealth);
setInterval(refreshHealth, 10000);
refreshHealth();

let queueBusy = false;
async function refreshQueue() {
  if (queueBusy) return;
  queueBusy = true;
  try {
    const snapshot = await api("/api/queue");
    $("queue-scope").textContent =
      `${snapshot.queues.length} definitions · entire database · updated ${new Date().toLocaleTimeString()} · refreshes every 10 seconds`;
    $("queue-rows").innerHTML = snapshot.queues.length
      ? snapshot.queues
          .map((item) => {
            const queued = item.ready + item.delayed + item.paused;
            const activeFull =
              item.max_active !== null && item.active >= item.max_active;
            const queuedFull =
              item.max_queued !== null && queued >= item.max_queued;
            const age =
              item.oldest_ready_age_seconds === null
                ? "—"
                : duration(item.oldest_ready_age_seconds);
            return `<tr><td>${escapeHTML(item.name)}<small title="${escapeHTML(item.fingerprint)}">${escapeHTML(item.fingerprint.slice(0, 12))}</small></td><td>${item.ready}</td><td>${item.delayed}</td><td>${item.paused}</td><td>${item.waiting}</td><td class="${activeFull ? "health-alert" : ""}">${item.active} / ${item.max_active ?? "Unlimited"}${activeFull ? " · Full" : ""}</td><td class="${item.recoverable ? "health-alert" : ""}">${item.recoverable}</td><td class="${queuedFull ? "health-alert" : ""}">${queued} / ${item.max_queued ?? "Unlimited"}${queuedFull ? " · Full" : ""}</td><td>${escapeHTML(age)}</td></tr>`;
          })
          .join("")
      : '<tr><td colspan="9">No workflow definitions or queue policies yet.</td></tr>';
  } catch {
    $("queue-scope").textContent =
      "Queue overview unavailable · values may be stale · retrying";
  } finally {
    queueBusy = false;
  }
}
$("refresh").addEventListener("click", refreshQueue);
setInterval(refreshQueue, 10000);
refreshQueue();
