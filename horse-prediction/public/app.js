const state = {
  country: "IN",
  date: "",
  meetingId: null,
  raceNumber: null,
  analysis: null,
  compare: new Set(),
  tab: "Selections",
};

const TABS = [
  "Selections",
  "Racecard",
  "Individual Timings",
  "Head-to-Head",
  "Trackwork",
  "Class & Weight",
  "Jockey & Trainer",
  "Collateral Form",
  "Pedigree",
  "Results",
];

const $ = (id) => document.getElementById(id);

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || data.error || "Data unavailable");
  return data;
}

function show(id, on) {
  $(id).classList.toggle("hidden", !on);
}

function na(value) {
  if (value === null || value === undefined || value === "") return "Data unavailable";
  if (typeof value === "object") {
    if (value.available === false) return "Data unavailable";
    if (value.display) return value.display;
    if (value.value !== undefined && value.value !== null && value.value !== "") return String(value.value);
    return "Data unavailable";
  }
  return String(value);
}

function toneClass(value) {
  const text = na(value);
  if (text === "Data unavailable") return "na";
  return "";
}

async function boot() {
  const meta = await api("/api/meta");
  state.date = meta.today;
  $("dateInput").value = state.date;
  $("countryChips").innerHTML = meta.countries.map((c) =>
    `<button class="chip ${c.id === state.country ? "active" : ""}" data-country="${c.id}">${c.name}</button>`
  ).join("");
  $("countryChips").onclick = (e) => {
    const btn = e.target.closest("[data-country]");
    if (!btn) return;
    state.country = btn.dataset.country;
    [...$("countryChips").children].forEach((el) => el.classList.toggle("active", el.dataset.country === state.country));
    loadMeetings();
  };
  $("dateInput").onchange = () => {
    state.date = $("dateInput").value;
    loadMeetings();
  };
  $("refreshBtn").onclick = () => {
    if (state.raceNumber) loadRace(true);
    else if (state.meetingId) openMeeting(state.meetingId);
    else loadMeetings();
  };
  $("backHome").onclick = () => {
    state.meetingId = null;
    show("meetingPanel", false);
    show("racePanel", false);
    show("home", true);
  };
  $("backMeeting").onclick = () => {
    state.raceNumber = null;
    show("racePanel", false);
    show("meetingPanel", true);
  };
  $("compareAll").onclick = () => {
    (state.analysis?.runners || []).forEach((r) => state.compare.add(r.number));
    renderRace();
  };
  $("clearCompare").onclick = () => {
    state.compare.clear();
    renderRace();
  };
  renderWeights(meta.weights);
  await loadMeetings();
}

async function loadMeetings() {
  $("statusLine").textContent = "Loading meetings…";
  $("meetingList").innerHTML = "";
  try {
    const data = await api(`/api/meetings?country=${state.country}&date=${state.date}`);
    $("sourceBox").innerHTML = (data.sources || []).map((s) =>
      `<div class="source"><strong>${s.name}</strong> — ${s.status}: ${s.detail || ""}</div>`
    ).join("");
    if (!data.meetings?.length) {
      $("statusLine").textContent = "Data unavailable for this country and date.";
      $("meetingList").innerHTML = `<div class="card na">Data unavailable</div>`;
      return;
    }
    $("statusLine").textContent = `${data.meetings.length} meeting(s). Last updated ${data.lastUpdated || "Data unavailable"}.`;
    $("meetingList").innerHTML = data.meetings.map((m) => `
      <article class="card" data-meeting="${m.id}">
        <h3>${m.course || "Data unavailable"}</h3>
        <p>${m.date} · ${m.raceCount || m.status || "Races"} </p>
        <p class="muted">${m.club || ""} ${m.barrierTrial ? "· Barrier trial" : ""}</p>
        <p class="muted">${m.coverageNote || m.classSystem || ""}</p>
      </article>
    `).join("");
    $("meetingList").onclick = (e) => {
      const card = e.target.closest("[data-meeting]");
      if (card) openMeeting(card.dataset.meeting);
    };
  } catch (error) {
    $("statusLine").textContent = "Data unavailable";
    $("meetingList").innerHTML = `<div class="card na">${error.message}</div>`;
  }
}

async function openMeeting(meetingId) {
  state.meetingId = meetingId;
  show("home", false);
  show("racePanel", false);
  show("meetingPanel", true);
  $("meetingHead").innerHTML = "<p>Loading meeting…</p>";
  const data = await api(`/api/meetings/${encodeURIComponent(meetingId)}?country=${state.country}&date=${state.date}`);
  const m = data.meeting;
  if (!m) {
    $("meetingHead").innerHTML = "<p class='na'>Data unavailable</p>";
    return;
  }
  $("meetingHead").innerHTML = `
    <h2>${m.course}</h2>
    <p>${m.date} · ${m.club || ""} · ${m.trackCondition || m.status || ""}</p>
    <p class="muted">${m.classSystem || ""}</p>
    <p class="muted">Source: ${m.source || "Data unavailable"} · ${m.lastUpdated || ""}</p>
  `;
  $("raceChips").innerHTML = (data.races || []).map((r) =>
    `<button class="chip" data-race="${r.raceNumber}">R${r.raceNumber} ${r.localTime || ""}</button>`
  ).join("") || `<span class="na">Data unavailable</span>`;
  $("raceChips").onclick = (e) => {
    const btn = e.target.closest("[data-race]");
    if (btn) loadRace(false, Number(btn.dataset.race));
  };
}

async function loadRace(refresh, raceNumber) {
  if (raceNumber) state.raceNumber = raceNumber;
  show("meetingPanel", false);
  show("racePanel", true);
  $("raceHead").innerHTML = "<p>Loading race analysis…</p>";
  $("tabBody").innerHTML = "";
  const q = refresh ? "&refresh=1" : "";
  state.analysis = await api(`/api/races/${encodeURIComponent(state.meetingId)}/${state.raceNumber}?country=${state.country}&date=${state.date}${q}`);
  renderRace();
}

function renderRace() {
  const a = state.analysis;
  if (!a?.race) {
    $("raceHead").innerHTML = "<p class='na'>Data unavailable</p>";
    return;
  }
  const r = a.race;
  const m = a.meeting || {};
  $("raceHead").innerHTML = `
    <h2>${m.course || ""} · Race ${r.raceNumber}</h2>
    <p>${r.raceName || "Data unavailable"} · ${r.distance || "Data unavailable"} · ${r.className || "Data unavailable"}</p>
    <p>Local ${r.localTime || "Data unavailable"} · IST ${r.istTime || "Data unavailable"} · Going ${na(r.trackCondition)} · Surface ${na(r.surface)}</p>
    <p>Runners ${r.runnersCount ?? "Data unavailable"} · Status ${r.status || "Data unavailable"} · Withdrawn ${na(r.withdrawn)}</p>
    <p class="muted">${a.disclaimer}</p>
  `;
  const s = a.selections || {};
  $("selectionStrip").innerHTML = [
    ["First", s.first],
    ["Second", s.second],
    ["Third", s.third],
    ["Alternative", s.alternative],
    ["Outsider", s.outsider],
  ].map(([label, pick]) => `<div class="pick"><div class="muted">${label}</div><strong>${pick ? `${pick.number} ${pick.name}` : "Data unavailable"}</strong></div>`).join("");
  $("horseChips").innerHTML = (a.runners || []).map((h) =>
    `<button class="chip ${state.compare.has(h.number) ? "active" : ""}" data-horse="${h.number}">${h.number}</button>`
  ).join("");
  $("horseChips").onclick = (e) => {
    const btn = e.target.closest("[data-horse]");
    if (!btn) return;
    const n = Number(btn.dataset.horse);
    if (state.compare.has(n)) state.compare.delete(n);
    else state.compare.add(n);
    renderRace();
  };
  renderCompare();
  $("tabs").innerHTML = TABS.map((tab) => `<button class="chip ${state.tab === tab ? "active" : ""}" data-tab="${tab}">${tab}</button>`).join("");
  $("tabs").onclick = (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    state.tab = btn.dataset.tab;
    renderRace();
  };
  $("tabBody").innerHTML = renderTab();
}

function renderCompare() {
  const nums = [...state.compare];
  if (nums.length < 2) {
    $("compareBox").innerHTML = "";
    return;
  }
  const horses = (state.analysis.runners || []).filter((r) => nums.includes(r.number));
  $("compareBox").innerHTML = `<h3>Comparison</h3>` + table(
    ["No", "Horse", "Rating", "Net wt", "Draw", "Jockey", "Trainer", "Last five", "Best retrieved time"],
    horses.map((h) => [
      h.number,
      h.name,
      na(h.officialRating),
      na(h.netWeight),
      na(h.draw),
      na(h.jockey),
      na(h.trainer),
      na(h.lastFive),
      (h.previousRuns || []).find((r) => r.time)?.time || "Data unavailable",
    ])
  );
}

function renderTab() {
  const a = state.analysis;
  switch (state.tab) {
    case "Selections":
      return selectionsTab(a);
    case "Racecard":
      return racecardTab(a);
    case "Individual Timings":
      return timingsTab(a);
    case "Head-to-Head":
      return h2hTab(a);
    case "Trackwork":
      return trackTab(a);
    case "Class & Weight":
      return classTab(a);
    case "Jockey & Trainer":
      return peopleTab(a);
    case "Collateral Form":
      return collateralTab(a);
    case "Pedigree":
      return pedigreeTab(a);
    case "Results":
      return resultsTab(a);
    default: {
      const _never = state.tab;
      return `<p>${_never}</p>`;
    }
  }
}

function selectionsTab(a) {
  const s = a.selections || {};
  const expert = a.expertSelections || {};
  return `
    <p>${s.label || ""} Confidence: ${s.confidence || "Data unavailable"}.</p>
    <p>Strongest verified timing: ${s.strongestVerifiedTiming ? `${s.strongestVerifiedTiming.name} ${s.strongestVerifiedTiming.time}` : "Data unavailable"}</p>
    <p>Best trackwork: ${s.bestTrackwork || "Data unavailable"} · Best handicap advantage: ${s.bestHandicapAdvantage ? s.bestHandicapAdvantage.name : "Data unavailable"}</p>
    <p>Strongest jockey stats: ${s.strongestJockeyStats ? s.strongestJockeyStats.jockey : "Data unavailable"}</p>
    <h3>Evidence</h3>
    <ul>${(s.explanations || []).map((e) => `<li>${e.text}</li>`).join("") || "<li>Data unavailable</li>"}</ul>
    <h3>Scores, coverage and confidence</h3>
    ${table(
      ["No", "Horse", "Score", "Coverage", "Confidence"],
      (a.scoring?.ranked || []).map((r) => [r.number, r.name, r.total ?? "Data unavailable", `${r.coverage}%`, r.confidence])
    )}
    <h3>Expert selections (separate)</h3>
    <p>${expert.available ? `${expert.race?.picks || ""} ${expert.daysBest ? `Day's best: ${expert.daysBest}` : ""}` : (expert.reason || "Data unavailable")}</p>
    <p class="muted">${expert.note || "Expert selections are never copied into the app ranking."}</p>
  `;
}

function racecardTab(a) {
  return table(
    ["No", "Horse", "Age/Sex", "Rtg", "Prev", "Δ", "Wt", "Al", "Net", "Draw", "Jockey", "Trainer", "Owner", "Sire", "Dam", "Last 5", "Days", "Eq", "Odds"],
    (a.runners || []).map((h) => [
      h.number, h.name, `${na(h.age)} ${na(h.sex)}`, na(h.officialRating), na(h.previousRating), na(h.ratingChange),
      na(h.allottedWeight), na(h.jockeyAllowance), na(h.netWeight), na(h.draw), na(h.jockey), na(h.trainer),
      na(h.owner), na(h.sire), na(h.dam), na(h.lastFive), na(h.daysSinceLastRun), na(h.equipment), na(h.odds),
    ])
  );
}

function timingsTab(a) {
  const rows = a.timings || [];
  if (!rows.length) return `<p class="na">Data unavailable</p><p class="muted">Individual finishing times appear only when a source published that horse's own time.</p>`;
  return `<p class="muted">Priority: same course, distance and class first. Fastest verified times in comparable groups are outlined. Winner's time is never copied onto another horse.</p>` +
    table(
      ["Horse", "Date", "Course", "Distance", "Class", "Actual Time", "Prev Wt", "Curr Wt", "Pos", "Margin"],
      rows.map((r) => [r.horse, r.date, r.course, r.distance, r.className, r.actualTime, r.previousWeight, r.currentWeight, r.position, r.margin || "Data unavailable"]),
      rows.map((r) => r.fastestVerified)
    );
}

function h2hTab(a) {
  const rows = a.headToHead || [];
  if (!rows.length) return `<p class="na">Data unavailable</p><p>No retrieved previous race contains two or more of today's runners.</p>`;
  return rows.map((m) => `
    <div class="card">
      <strong>${m.date} · ${m.course} · ${m.distance} · ${m.className}</strong>
      <p>${m.beat ? `${m.beat} finished ahead` : "Relative finish Data unavailable"}</p>
      ${table(["No", "Horse", "Pos", "Time", "Margin", "Prev wt", "Curr wt", "Wt Δ", "Jockey", "Draw"],
        m.horses.map((h) => [h.number, h.name, h.position, h.time || "Data unavailable", h.margin || "Data unavailable", h.previousWeight, h.currentWeight ?? "Data unavailable", h.weightChange ?? "Data unavailable", h.jockey, h.draw]))}
    </div>
  `).join("");
}

function trackTab(a) {
  const blocks = (a.runners || []).map((h) => {
    if (!h.trackwork?.length) return `<p><strong>${h.number} ${h.name}</strong> — Data unavailable</p>`;
    return `<h3>${h.number} ${h.name}</h3>` + table(
      ["Date", "Detail", "Distance", "Surface", "800", "600", "Gate"],
      h.trackwork.slice(0, 8).map((w) => [w.dateRaw || w.date, w.detail, w.distance, w.surface, w.times?.["800"] || "Data unavailable", w.times?.["600"] || "Data unavailable", w.gatePractice ? "Yes" : "No"])
    );
  });
  return `<p class="muted">Workout speed is not proof of race-day form. Compare only comparable work.</p>${blocks.join("")}`;
}

function classTab(a) {
  return `<h3>Class</h3>${table(["No", "Horse", "Rating", "Prev", "Δ", "Recent classes"], (a.classNotes || []).map((r) => [r.number, r.name, r.currentRating, r.previousRating, r.ratingChange, (r.recentClasses || []).join(", ") || "Data unavailable"]))}`
    + `<h3>Weight</h3>${table(["No", "Horse", "Today net", "Previous", "Change", "Allowance"], (a.weightNotes || []).map((r) => [r.number, r.name, r.todayNet, r.previousCompetitive, r.change, r.allowance]))}`;
}

function peopleTab(a) {
  return table(
    ["No", "Horse", "Jockey", "J rides", "J win%", "J top3%", "Sample", "Trainer", "T rides", "T win%", "Period"],
    (a.runners || []).map((h) => [
      h.number, h.name, na(h.jockey),
      h.jockeyStats?.rides ?? "Data unavailable",
      h.jockeyStats?.winPercent ?? "Data unavailable",
      h.jockeyStats?.topThreePercent ?? "Data unavailable",
      h.jockeyStats?.sampleSize ?? "Data unavailable",
      na(h.trainer),
      h.trainerStats?.rides ?? "Data unavailable",
      h.trainerStats?.winPercent ?? "Data unavailable",
      h.jockeyStats?.period || h.trainerStats?.period || "Data unavailable",
    ])
  );
}

function collateralTab(a) {
  const c = a.collateral || {};
  return `<p class="muted">${c.caution || ""}</p>` + ((c.pairs || []).length
    ? table(["Horses", "Shared opponents", "Note"], c.pairs.map((p) => [p.horses.join(" / "), (p.sharedOpponents || []).join(", ") || "Data unavailable", p.note]))
    : `<p class="na">Data unavailable</p>`);
}

function pedigreeTab(a) {
  return `<p class="muted">Actual race form outweighs pedigree theory.</p>` + table(
    ["No", "Horse", "Sire", "Dam"],
    (a.runners || []).map((h) => [h.number, h.name, na(h.sire), na(h.dam)])
  );
}

function resultsTab(a) {
  if (!a.results?.available) return `<p class="na">Data unavailable</p><p>${a.results?.reason || ""}</p>`;
  const acc = a.accuracy;
  return table(
    ["Pos", "No", "Horse", "Time", "Margin", "Jockey", "Odds"],
    a.results.rows.map((r) => [r.position, r.number, r.name, r.time || "Data unavailable", r.margin || "Data unavailable", r.jockey, r.odds || "Data unavailable"])
  ) + (acc ? `<p>Predicted ${acc.predictedWinner || "Data unavailable"} · Actual ${acc.actualWinner || "Data unavailable"} · Top-one ${acc.topOneHit ? "hit" : "miss"}</p>` : "");
}

function table(headers, rows, flags) {
  return `<div class="table-wrap"><table><thead><tr>${headers.map((h, i) => `<th class="${i === 0 ? "sticky" : ""}">${h}</th>`).join("")}</tr></thead><tbody>${
    rows.map((row, ri) => `<tr class="${flags && flags[ri] ? "fast" : ""}">${row.map((cell, i) => `<td class="${i === 0 ? "sticky" : ""} ${toneClass(cell)}">${cell}</td>`).join("")}</tr>`).join("")
  }</tbody></table></div>`;
}

function renderWeights(weights) {
  $("weightForm").innerHTML = Object.entries(weights).map(([k, v]) =>
    `<label>${k}<input type="number" name="${k}" value="${v}" /></label>`
  ).join("") + `<button type="submit">Save weights</button>`;
  $("weightForm").onsubmit = async (e) => {
    e.preventDefault();
    const body = {};
    new FormData(e.target).forEach((v, k) => { body[k] = Number(v); });
    const saved = await api("/api/weights", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    renderWeights(saved);
    if (state.raceNumber) loadRace(false);
  };
}

boot().catch((error) => {
  $("statusLine").textContent = error.message;
});
