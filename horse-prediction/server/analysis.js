import { parseRaceTimeToSeconds } from "./time.js";
import { displayOf } from "./unavailable.js";

export function individualTimings(runners, race) {
  const rows = [];
  for (const runner of runners) {
    for (const run of runner.previousRuns || []) {
      if (!run.time) continue;
      rows.push({
        horse: runner.name,
        number: runner.number,
        date: run.date || run.dateRaw,
        course: run.course,
        distance: run.distance,
        className: run.className,
        actualTime: run.time,
        previousWeight: run.weight,
        currentWeight: displayOf(runner.netWeight),
        position: run.position,
        margin: run.margin,
        priority: timingPriority(run, race),
        source: run.source,
      });
    }
  }
  const comparable = rows.filter((r) => r.priority <= 2);
  const fastest = {};
  for (const row of comparable) {
    const key = `${row.course}|${row.distance}|${row.className}`;
    const sec = parseRaceTimeToSeconds(row.actualTime);
    if (sec === null) continue;
    if (!fastest[key] || sec < fastest[key]) fastest[key] = sec;
  }
  return rows
    .map((row) => {
      const key = `${row.course}|${row.distance}|${row.className}`;
      const sec = parseRaceTimeToSeconds(row.actualTime);
      return {
        ...row,
        fastestVerified: Boolean(sec !== null && fastest[key] === sec && row.priority <= 2),
      };
    })
    .sort((a, b) => a.priority - b.priority || String(a.actualTime).localeCompare(String(b.actualTime)));
}

function timingPriority(run, race) {
  const sameCourse = race?.meetingCourse && String(run.course).toUpperCase().includes(String(race.meetingCourse).slice(0, 3).toUpperCase());
  const sameDist = normalizeDist(run.distance) === normalizeDist(race?.distance);
  const sameClass = race?.className && run.className && String(run.className).toLowerCase() === String(race.className).toLowerCase();
  if (sameCourse && sameDist && sameClass) return 1;
  if (sameCourse && sameDist) return 2;
  if (sameDist) return 3;
  return 4;
}

function normalizeDist(value) {
  const m = String(value || "").match(/(\d+)/);
  return m ? m[1] : String(value || "");
}

export function headToHead(runners, filters = {}) {
  const meetings = [];
  for (let i = 0; i < runners.length; i += 1) {
    for (let j = i + 1; j < runners.length; j += 1) {
      const a = runners[i];
      const b = runners[j];
      for (const runA of a.previousRuns || []) {
        const runB = (b.previousRuns || []).find((r) => r.date === runA.date && r.course === runA.course && String(r.raceNo) === String(runA.raceNo));
        if (!runB) continue;
        if (!passesFilter(runA, filters)) continue;
        meetings.push({
          date: runA.date,
          course: runA.course,
          distance: runA.distance,
          className: runA.className,
          horses: [
            horseH2h(a, runA),
            horseH2h(b, runB),
          ],
          beat: Number(runA.position) && Number(runB.position)
            ? (Number(runA.position) < Number(runB.position) ? a.name : b.name)
            : null,
        });
      }
    }
  }
  const unique = [];
  const seen = new Set();
  for (const m of meetings) {
    const key = `${m.date}|${m.course}|${m.horses.map((h) => h.name).sort().join("-")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(m);
  }
  return unique;
}

function horseH2h(runner, run) {
  const prev = Number(run.weight);
  const curr = runner.netWeight?.available ? Number(runner.netWeight.value) : null;
  return {
    name: runner.name,
    number: runner.number,
    position: run.position,
    time: run.time,
    margin: run.margin,
    previousWeight: run.weight,
    currentWeight: curr,
    weightChange: curr !== null && !Number.isNaN(prev) ? Number((curr - prev).toFixed(1)) : null,
    jockey: run.jockey,
    draw: run.draw,
  };
}

function passesFilter(run, filters) {
  if (filters.sameCourseDistance && filters.course && filters.distance) {
    if (normalizeDist(run.distance) !== normalizeDist(filters.distance)) return false;
  }
  if (filters.sameClass && filters.className && run.className !== filters.className) return false;
  if (filters.days && run.date) {
    const age = (Date.now() - Date.parse(run.date)) / 86400000;
    if (age > filters.days) return false;
  }
  return true;
}

export function collateral(runners, earlierResults = []) {
  const pairs = [];
  for (let i = 0; i < runners.length; i += 1) {
    for (let j = i + 1; j < runners.length; j += 1) {
      const a = runners[i];
      const b = runners[j];
      const met = (a.previousRuns || []).some((runA) => (b.previousRuns || []).some((runB) => runA.date === runB.date && runA.course === runB.course && String(runA.raceNo) === String(runB.raceNo)));
      if (met) continue;
      const oppA = new Set((a.previousRuns || []).map((r) => r.winnerOrRunnerUp).filter(Boolean));
      const shared = (b.previousRuns || []).map((r) => r.winnerOrRunnerUp).filter((name) => oppA.has(name));
      pairs.push({
        horses: [a.name, b.name],
        sharedOpponents: [...new Set(shared)],
        note: shared.length ? "Common opponents retrieved from published previous-run winner/runner-up names." : "No common opponent retrieved.",
      });
    }
  }
  return {
    pairs,
    sameDay: earlierResults,
    caution: "An earlier jockey or trainer win today is not proof another horse will win.",
  };
}

export function classNotes(runners, country) {
  return runners.map((runner) => {
    const runs = runner.previousRuns || [];
    const classes = [...new Set(runs.map((r) => r.className).filter(Boolean))];
    return {
      number: runner.number,
      name: runner.name,
      countrySystem: country,
      currentRating: displayOf(runner.officialRating),
      previousRating: displayOf(runner.previousRating),
      ratingChange: displayOf(runner.ratingChange),
      recentClasses: classes,
      note: "Class labels stay inside this country's official system.",
    };
  });
}

export function weightNotes(runners) {
  return runners.map((runner) => {
    const last = (runner.previousRuns || [])[0];
    const curr = runner.netWeight?.available ? Number(runner.netWeight.value) : null;
    const prev = last?.weight ? Number(last.weight) : null;
    return {
      number: runner.number,
      name: runner.name,
      todayNet: displayOf(runner.netWeight),
      previousCompetitive: last?.weight || "Data unavailable",
      change: curr !== null && prev !== null && !Number.isNaN(prev) ? Number((curr - prev).toFixed(1)) : "Data unavailable",
      allowance: displayOf(runner.jockeyAllowance),
    };
  });
}

export function compareHorses(runners, numbers) {
  const selected = runners.filter((r) => numbers.includes(Number(r.number)));
  return selected.map((runner) => ({
    number: runner.number,
    name: runner.name,
    rating: displayOf(runner.officialRating),
    netWeight: displayOf(runner.netWeight),
    draw: displayOf(runner.draw),
    jockey: displayOf(runner.jockey),
    trainer: displayOf(runner.trainer),
    lastFive: displayOf(runner.lastFive),
    timings: (runner.previousRuns || []).filter((r) => r.time).slice(0, 5),
    trackwork: (runner.trackwork || []).slice(0, 3),
    veterinary: displayOf(runner.veterinary),
  }));
}
