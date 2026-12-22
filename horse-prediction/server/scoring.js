import { DEFAULT_WEIGHTS } from "./db.js";
import { parseRaceTimeToSeconds } from "./time.js";

const FACTORS = [
  ["courseDistance", "Actual course and distance performance"],
  ["headToHeadCollateral", "Head-to-head and collateral"],
  ["trackwork", "Trackwork"],
  ["classRating", "Class and rating"],
  ["netWeight", "Net weight"],
  ["recentForm", "Recent form"],
  ["jockey", "Jockey"],
  ["trainer", "Trainer"],
  ["drawPace", "Draw and pace"],
  ["pedigree", "Pedigree"],
];

export function scoreRunners(runners, weights = DEFAULT_WEIGHTS) {
  const scored = runners.map((runner) => scoreOne(runner, runners, weights));
  const ranked = [...scored].sort((a, b) => {
    const aOk = a.total !== null && a.coverage >= 40;
    const bOk = b.total !== null && b.coverage >= 40;
    if (!aOk && !bOk) return a.number - b.number;
    if (!aOk) return 1;
    if (!bOk) return -1;
    return b.total - a.total;
  });
  return { factors: FACTORS, runners: scored, ranked };
}

function scoreOne(runner, field, weights) {
  const parts = {};
  parts.courseDistance = courseDistanceScore(runner);
  parts.headToHeadCollateral = h2hScore(runner, field);
  parts.trackwork = trackworkScore(runner);
  parts.classRating = classScore(runner);
  parts.netWeight = weightScore(runner, field);
  parts.recentForm = formScore(runner);
  parts.jockey = personScore(runner.jockeyStats);
  parts.trainer = personScore(runner.trainerStats);
  parts.drawPace = drawScore(runner, field);
  parts.pedigree = pedigreeScore(runner);

  let weighted = 0;
  let usedWeight = 0;
  let availableFactors = 0;
  for (const [key] of FACTORS) {
    const part = parts[key];
    if (part.score === null) continue;
    availableFactors += 1;
    weighted += part.score * (weights[key] || 0);
    usedWeight += weights[key] || 0;
  }
  const coverage = Math.round((availableFactors / FACTORS.length) * 100);
  const rawTotal = usedWeight ? Number((weighted / usedWeight).toFixed(1)) : null;
  const total = coverage >= 40 ? rawTotal : null;
  const confidence = coverage >= 70 && usedWeight >= 60 ? "moderate" : coverage >= 40 ? "limited" : "low";
  return {
    number: runner.number,
    name: runner.name,
    parts,
    total,
    coverage,
    confidence,
    usedWeight,
    note: total === null
      ? "Coverage is too thin for a combined score. Missing data is omitted, not penalised."
      : "Score uses only factors with retrieved evidence. Missing data is omitted, not penalised. This is not a calibrated win probability.",
  };
}

function courseDistanceScore(runner) {
  const runs = runner.previousRuns || [];
  if (!runs.length) return empty("No previous runs retrieved");
  const withTime = runs.filter((r) => r.time);
  if (!withTime.length) return empty("Previous runs have no individual times");
  const wins = runs.filter((r) => Number(r.position) === 1).length;
  const places = runs.filter((r) => Number(r.position) > 0 && Number(r.position) <= 3).length;
  const score = Math.min(100, 35 + wins * 18 + places * 8);
  return { score, evidence: `${runs.length} retrieved runs, ${withTime.length} with official times`, tone: wins ? "good" : places ? "ok" : "bad" };
}

function h2hScore(runner, field) {
  const mine = runner.previousRuns || [];
  if (!mine.length) return empty("No previous meetings retrieved");
  let meetings = 0;
  let beats = 0;
  for (const other of field) {
    if (other.number === runner.number) continue;
    for (const run of mine) {
      const opp = (other.previousRuns || []).find((r) => r.date === run.date && r.course === run.course && String(r.raceNo) === String(run.raceNo));
      if (!opp) continue;
      meetings += 1;
      if (Number(run.position) && Number(opp.position) && Number(run.position) < Number(opp.position)) beats += 1;
    }
  }
  if (!meetings) return { score: 40, evidence: "No shared previous races among today's field in retrieved form", tone: "ok" };
  const score = Math.round((beats / meetings) * 100);
  return { score, evidence: `${beats} better finishes from ${meetings} shared retrieved runs`, tone: score >= 55 ? "good" : score >= 40 ? "ok" : "bad" };
}

function trackworkScore(runner) {
  const works = runner.trackwork || [];
  if (!works.length) return empty("No trackwork retrieved");
  const recent = works.slice(0, 4);
  const competitive = recent.filter((w) => w.gatePractice || /fit|handy|improving/i.test(w.detail || "")).length;
  return {
    score: Math.min(100, 40 + competitive * 12),
    evidence: `${works.length} retrieved workouts; workout speed is not proof of race-day form`,
    tone: competitive ? "good" : "ok",
  };
}

function classScore(runner) {
  const rating = runner.officialRating?.available ? Number(runner.officialRating.value) : null;
  if (rating === null || Number.isNaN(rating)) return empty("Official rating unavailable");
  return { score: Math.max(5, Math.min(100, rating)), evidence: `Published rating ${rating} in this country's system`, tone: "ok" };
}

function weightScore(runner, field) {
  const net = runner.netWeight?.available ? Number(runner.netWeight.value) : null;
  if (net === null || Number.isNaN(net)) return empty("Net weight unavailable");
  const nets = field.map((r) => (r.netWeight?.available ? Number(r.netWeight.value) : null)).filter((n) => n !== null);
  if (!nets.length) return empty("No comparable weights");
  const min = Math.min(...nets);
  const max = Math.max(...nets);
  const score = max === min ? 50 : Math.round(((max - net) / (max - min)) * 100);
  return { score, evidence: `Net weight ${net} compared only with today's retrieved field`, tone: score >= 60 ? "good" : score <= 35 ? "bad" : "ok" };
}

function formScore(runner) {
  const last = runner.lastFive?.available ? String(runner.lastFive.value) : "";
  if (!last) return empty("Last five unavailable");
  const nums = last.split(/[^0-9]+/).map(Number).filter((n) => n > 0);
  if (!nums.length) return empty("Last five could not be parsed");
  const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
  const score = Math.max(5, Math.min(100, Math.round(100 - (avg - 1) * 8)));
  return { score, evidence: `Last five as published: ${last}`, tone: avg <= 4 ? "good" : avg >= 8 ? "bad" : "ok" };
}

function personScore(stats) {
  if (!stats || stats.winPercent === null || stats.winPercent === undefined) return empty("Season stats unavailable");
  return {
    score: Math.max(5, Math.min(100, Math.round(stats.winPercent * 2.2))),
    evidence: `${stats.wins} wins from ${stats.rides} rides, period ${stats.period}, sample ${stats.sampleSize}`,
    tone: stats.winPercent >= 15 ? "good" : stats.winPercent >= 8 ? "ok" : "bad",
  };
}

function drawScore(runner, field) {
  if (!runner.draw?.available) return empty("Draw unavailable");
  const draw = Number(runner.draw.value);
  const size = field.length;
  if (!draw || !size) return empty("Draw or field size unavailable");
  return {
    score: 50,
    evidence: `Draw ${draw} of ${size}. Inside is not assumed best; course bias needs earlier results.`,
    tone: "ok",
  };
}

function pedigreeScore(runner) {
  if (!runner.sire?.available && !runner.dam?.available) return empty("Pedigree unavailable");
  return {
    score: 50,
    evidence: "Sire and dam retrieved. Actual race form outweighs pedigree theory, so pedigree is not used to invent a ranking edge.",
    tone: "ok",
  };
}

function empty(reason) {
  return { score: null, evidence: reason, tone: "na" };
}

export function buildSelections(scored, runners, race = null) {
  const ranked = scored.ranked.filter((r) => r.total !== null && r.coverage >= 40);
  const byNumber = Object.fromEntries(runners.map((r) => [r.number, r]));
  const pick = (i) => ranked[i] ? { number: ranked[i].number, name: ranked[i].name, score: ranked[i].total, coverage: ranked[i].coverage } : null;
  const fastest = fastestTiming(runners, race);
  const bestWork = runners.find((r) => (r.trackwork || []).length)?.name || null;
  const lightest = [...runners]
    .filter((r) => r.netWeight?.available)
    .sort((a, b) => Number(a.netWeight.value) - Number(b.netWeight.value))[0];
  const bestJockey = [...runners]
    .filter((r) => r.jockeyStats)
    .sort((a, b) => (b.jockeyStats.winPercent || 0) - (a.jockeyStats.winPercent || 0))[0];
  return {
    label: "Analytical estimates, not guaranteed results and not betting advice.",
    first: pick(0),
    second: pick(1),
    third: pick(2),
    alternative: pick(3),
    outsider: ranked.length ? pick(ranked.length - 1) : null,
    strongestVerifiedTiming: fastest,
    bestTrackwork: bestWork,
    bestHandicapAdvantage: lightest ? { number: lightest.number, name: lightest.name, netWeight: lightest.netWeight.value } : null,
    strongestHeadToHead: ranked[0] || null,
    strongestJockeyStats: bestJockey ? { number: bestJockey.number, name: bestJockey.name, jockey: bestJockey.jockey.display, stats: bestJockey.jockeyStats } : null,
    mainConcerns: concerns(runners),
    confidence: ranked[0]?.confidence || "low",
    winRanking: ranked.slice(0, 5),
    topTwoRanking: ranked.slice(0, 5),
    topThreeRanking: ranked.slice(0, 6),
    explanations: ranked.slice(0, 3).map((row) => ({
      number: row.number,
      name: row.name,
      text: explain(row, byNumber[row.number]),
    })),
  };
}

function fastestTiming(runners, race) {
  const target = String(race?.distance || "").match(/(\d+)/)?.[1] || null;
  let best = null;
  for (const runner of runners) {
    for (const run of runner.previousRuns || []) {
      if (!run.time) continue;
      const dist = String(run.distance || "").match(/(\d+)/)?.[1] || null;
      if (target && dist && dist !== target) continue;
      const sec = parseRaceTimeToSeconds(run.time);
      if (sec === null) continue;
      if (!best || sec < best.seconds) {
        best = {
          seconds: sec,
          number: runner.number,
          name: runner.name,
          time: run.time,
          date: run.date,
          course: run.course,
          distance: run.distance,
          className: run.className,
          note: "Official published time for that horse at the same distance when available. Times are not treated as comparable across unlike courses or conditions.",
        };
      }
    }
  }
  return best;
}

function concerns(runners) {
  const notes = [];
  for (const runner of runners) {
    if (runner.veterinary?.available) notes.push(`${runner.name}: veterinary note retrieved`);
    if (!runner.previousRuns?.length) notes.push(`${runner.name}: previous runs unavailable`);
  }
  return notes.slice(0, 8);
}

function explain(row, runner) {
  const bits = [];
  if (runner?.lastFive?.available) bits.push(`last five ${runner.lastFive.value}`);
  if (runner?.officialRating?.available) bits.push(`rating ${runner.officialRating.value}`);
  if (runner?.jockey?.available) bits.push(`jockey ${runner.jockey.value}`);
  bits.push(`coverage ${row.coverage}%`);
  return `${row.name}: ${bits.join("; ")}. Analytical estimate only.`;
}
