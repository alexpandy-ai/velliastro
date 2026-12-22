import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  cacheDeletePrefix,
  getSnapshot,
  getWeights,
  listOutcomes,
  saveOutcome,
  saveSnapshotIfAbsent,
  setWeights,
} from "./db.js";
import { todayIst } from "./time.js";
import { listIndiaMeetings, getIndiaMeeting, getIndiaRace, indiaSourceCatalogue } from "./adapters/india.js";
import { listAustraliaMeetings, getAustraliaMeeting, getAustraliaRace, australiaSourceCatalogue } from "./adapters/australia.js";
import {
  listUkMeetings,
  getUkMeeting,
  getUkRace,
  listSaMeetings,
  getSaMeeting,
  getSaRace,
  ukSourceCatalogue,
  saSourceCatalogue,
} from "./adapters/keyed.js";
import { scoreRunners, buildSelections } from "./scoring.js";
import {
  individualTimings,
  headToHead,
  collateral,
  classNotes,
  weightNotes,
  compareHorses,
} from "./analysis.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

const COUNTRIES = {
  IN: { id: "IN", name: "India", tz: "Asia/Kolkata" },
  AU: { id: "AU", name: "Australia", tz: "Australia/Brisbane" },
  ZA: { id: "ZA", name: "South Africa", tz: "Africa/Johannesburg" },
  UK: { id: "UK", name: "United Kingdom", tz: "Europe/London" },
};

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, todayIst: todayIst() });
});

app.get("/api/meta", (_req, res) => {
  res.json({
    today: todayIst(),
    countries: Object.values(COUNTRIES),
    weights: getWeights(),
    sources: {
      IN: indiaSourceCatalogue(),
      AU: australiaSourceCatalogue(),
      ZA: saSourceCatalogue(),
      UK: ukSourceCatalogue(),
    },
    disclaimer: "Analytical estimates only. Not guaranteed results. Not betting advice.",
  });
});

app.get("/api/meetings", async (req, res) => {
  try {
    const country = String(req.query.country || "").toUpperCase();
    const date = String(req.query.date || todayIst());
    if (!COUNTRIES[country]) return res.status(400).json({ error: "Unknown country" });
    const data = await listMeetings(country, date);
    res.json({ country, date, ...data });
  } catch (error) {
    res.status(502).json({ error: "Data unavailable", detail: error.message, meetings: [] });
  }
});

app.get("/api/meetings/:meetingId", async (req, res) => {
  try {
    const country = String(req.query.country || "").toUpperCase();
    const data = await getMeeting(country, req.params.meetingId, req.query.date);
    res.json(data);
  } catch (error) {
    res.status(502).json({ error: "Data unavailable", detail: error.message });
  }
});

app.get("/api/races/:meetingId/:raceNumber", async (req, res) => {
  try {
    const country = String(req.query.country || "").toUpperCase();
    const refresh = req.query.refresh === "1";
    if (refresh) cacheDeletePrefix(country === "IN" ? "in:" : country === "AU" ? "rq:" : "");
    const payload = await buildRaceAnalysis(country, req.params.meetingId, req.params.raceNumber, req.query.date);
    res.json(payload);
  } catch (error) {
    res.status(502).json({ error: "Data unavailable", detail: error.message });
  }
});

app.post("/api/compare", async (req, res) => {
  try {
    const { country, meetingId, raceNumber, numbers, date } = req.body || {};
    const payload = await buildRaceAnalysis(country, meetingId, raceNumber, date);
    res.json({ horses: compareHorses(payload.runners || [], (numbers || []).map(Number)) });
  } catch (error) {
    res.status(502).json({ error: "Data unavailable", detail: error.message });
  }
});

app.get("/api/weights", (_req, res) => res.json(getWeights()));
app.post("/api/weights", (req, res) => res.json(setWeights(req.body || {})));

app.get("/api/accuracy", (req, res) => {
  const rows = listOutcomes({
    country: req.query.country,
    course: req.query.course,
    distance: req.query.distance,
    className: req.query.className,
  });
  const summary = summarizeAccuracy(rows);
  res.json({ rows, summary });
});

app.get("/api/sources", (_req, res) => {
  res.json({
    IN: indiaSourceCatalogue(),
    AU: australiaSourceCatalogue(),
    ZA: saSourceCatalogue(),
    UK: ukSourceCatalogue(),
  });
});

async function listMeetings(country, date) {
  if (country === "IN") return listIndiaMeetings(date);
  if (country === "AU") return listAustraliaMeetings(date);
  if (country === "UK") return listUkMeetings(date);
  if (country === "ZA") return listSaMeetings(date);
  return { meetings: [], sources: [] };
}

async function getMeeting(country, meetingId, date) {
  if (country === "IN") return getIndiaMeeting(meetingId);
  if (country === "AU") return getAustraliaMeeting(meetingId);
  if (country === "UK") return getUkMeeting(meetingId, date);
  if (country === "ZA") return getSaMeeting(meetingId);
  return { meeting: null, races: [] };
}

async function buildRaceAnalysis(country, meetingId, raceNumber, date) {
  let packed;
  if (country === "IN") packed = await getIndiaRace(meetingId, raceNumber);
  else if (country === "AU") packed = await getAustraliaRace(meetingId, raceNumber);
  else if (country === "UK") packed = await getUkRace(meetingId, raceNumber, date);
  else packed = await getSaRace(meetingId, raceNumber);

  const runners = packed.runners || [];
  const race = packed.race;
  if (race && packed.meeting) race.meetingCourse = packed.meeting.course;
  const weights = getWeights();
  const scored = scoreRunners(runners, weights);
  const selections = buildSelections(scored, runners, race);
  const analysis = {
    country,
    meeting: packed.meeting,
    race,
    runners,
    results: packed.results,
    expertSelections: packed.expertSelections,
    timings: individualTimings(runners, race),
    headToHead: headToHead(runners, { course: packed.meeting?.course, distance: race?.distance, className: race?.className }),
    collateral: collateral(runners, packed.results?.available ? packed.results.rows : []),
    classNotes: classNotes(runners, country),
    weightNotes: weightNotes(runners),
    scoring: scored,
    selections,
    weights,
    lastUpdated: packed.lastUpdated,
    disclaimer: "Analytical estimates only. Not guaranteed results. Not betting advice. Missing records are shown as Data unavailable.",
  };

  if (race?.id && runners.length && !(packed.results && packed.results.available)) {
    analysis.snapshot = saveSnapshotIfAbsent(race.id, country, {
      selections,
      scoring: scored.ranked,
      capturedFor: race.id,
    });
  } else if (race?.id) {
    analysis.snapshot = getSnapshot(race.id);
  }

  if (race?.id && packed.results?.available) {
    const outcome = evaluateOutcome(analysis);
    saveOutcome(outcome);
    analysis.accuracy = outcome;
  }

  return analysis;
}

function evaluateOutcome(analysis) {
  const snapshot = analysis.snapshot?.analysis;
  const predicted = snapshot?.selections?.first?.name || analysis.selections?.first?.name || null;
  const winner = analysis.results.rows.find((r) => String(r.position) === "1") || analysis.results.rows[0];
  const top2 = analysis.results.rows.filter((r) => ["1", "2"].includes(String(r.position))).map((r) => r.name);
  const top3 = analysis.results.rows.filter((r) => ["1", "2", "3"].includes(String(r.position))).map((r) => r.name);
  const ranked = (snapshot?.scoring || analysis.scoring.ranked || []).map((r) => r.name);
  return {
    raceId: analysis.race.id,
    country: analysis.country,
    course: analysis.meeting?.course,
    distance: analysis.race?.distance,
    className: analysis.race?.className,
    originalPrediction: snapshot || null,
    predictedWinner: predicted,
    actualWinner: winner?.name || null,
    topOneHit: Boolean(predicted && winner && predicted === winner.name),
    topTwoHit: Boolean(ranked[0] && top2.includes(ranked[0])),
    topThreeHit: Boolean(ranked[0] && top3.includes(ranked[0])),
    results: analysis.results.rows,
    note: "Original pre-race snapshot is stored separately and is not rewritten after the result.",
  };
}

function summarizeAccuracy(rows) {
  const n = rows.length;
  if (!n) return { sample: 0, topOne: null, topTwo: null, topThree: null };
  return {
    sample: n,
    topOne: rows.filter((r) => r.topOneHit).length / n,
    topTwo: rows.filter((r) => r.topTwoHit).length / n,
    topThree: rows.filter((r) => r.topThreeHit).length / n,
  };
}

const port = Number(process.env.PORT || 8787);
app.listen(port, "0.0.0.0", () => {
  console.log(`HorsePrediction listening on http://127.0.0.1:${port}`);
});
