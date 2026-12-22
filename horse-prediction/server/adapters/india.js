import * as cheerio from "cheerio";
import { cacheGet, cacheSet, saveHistoricalRun, saveMeeting, saveRace } from "../db.js";
import { fetchText } from "../http.js";
import { missing, present } from "../unavailable.js";
import { daysBetween, parseFlexibleDate, zonedLocalToIst } from "../time.js";

const SOURCE = "IndiaRace.com";
const BASE = "https://www.indiarace.com";
const CRAWL_MS = 3100;

export const INDIA_VENUES = [
  { id: 1, name: "Kolkata", code: "KOL" },
  { id: 2, name: "Mumbai", code: "MUM" },
  { id: 3, name: "Bangalore", code: "BAN" },
  { id: 8, name: "Mysore", code: "MYS" },
  { id: 10, name: "Pune", code: "PUN" },
  { id: 11, name: "Hyderabad", code: "HYD" },
];

async function getHtml(url, ttlMs) {
  const key = `in:${url}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const res = await fetchText(url, { minIntervalMs: CRAWL_MS, source: SOURCE });
  const payload = {
    ok: res.ok && res.text && res.text.length > 2000 && !/404 Page Not Found/i.test(res.text),
    html: res.text,
    fetchedAt: res.fetchedAt,
    url: res.url,
    status: res.status,
  };
  cacheSet(key, payload, payload.ok ? ttlMs : 60_000, SOURCE);
  return payload;
}

function text($el) {
  return $el.text().replace(/\s+/g, " ").trim();
}

function raceCardUrl(venueId, date) {
  return `${BASE}/Home/racingCenterEvent?venueId=${venueId}&event_date=${date}&race_type=RACECARD`;
}
function resultsUrl(venueId, date) {
  return `${BASE}/Home/racingCenterEvent?venueId=${venueId}&event_date=${date}&race_type=RESULTS`;
}
function selectionsUrl(venueId, date) {
  return `${BASE}/Home/racingCenterEvent?venueId=${venueId}&event_date=${date}&race_type=SELECTIONS`;
}

function pageLooksLikeMeeting(html, kind) {
  if (!html) return false;
  if (kind === "card") return /Race Card/i.test(html) && /Horse\/Pedigree/i.test(html);
  if (kind === "results") return /RESULTS/i.test(html) && /Horse\/Pedigree/i.test(html);
  return false;
}

export async function listIndiaMeetings(date) {
  const meetings = [];
  const sources = [
    {
      name: SOURCE,
      status: "ok",
      detail: "Public racecards and results fetched with robots.txt crawl-delay respected.",
      url: BASE,
    },
    {
      name: "Telegraph India",
      status: "unavailable",
      detail: "Access denied for automated retrieval.",
    },
    {
      name: "RacingPulse",
      status: "unavailable",
      detail: "Terms prohibit reproduction of site information.",
    },
  ];

  for (const venue of INDIA_VENUES) {
    const card = await getHtml(raceCardUrl(venue.id, date), 10 * 60_000);
    const results = pageLooksLikeMeeting(card.html, "card")
      ? { ok: false }
      : await getHtml(resultsUrl(venue.id, date), 10 * 60_000);
    const hasCard = pageLooksLikeMeeting(card.html, "card");
    const hasResults = pageLooksLikeMeeting(results.html, "results");
    if (!hasCard && !hasResults) continue;
    const html = hasCard ? card.html : results.html;
    const $ = cheerio.load(html);
    const heading = text($("body")).match(/(Race Card|RESULTS)\s*-\s*([A-Z ]+)\s*-\s*([0-9]{1,2}\s+[A-Za-z]{3}\s+[0-9]{4})/i);
    const raceCount = (html.match(/Horse\/Pedigree/g) || []).length;
    const meeting = {
      id: `in-${venue.id}-${date}`,
      country: "IN",
      date,
      course: venue.name,
      venueId: venue.id,
      club: venue.name,
      raceCount: null,
      hasRacecard: hasCard,
      hasResults: hasResults,
      status: hasResults && !hasCard ? "Results published" : hasResults ? "Racecard and results available" : "Racecard published",
      classSystem: "India — race club class / rating bands (not comparable to Australia, UK, or South Africa)",
      source: SOURCE,
      sourceUrl: hasCard ? card.url : results.url,
      lastUpdated: hasCard ? card.fetchedAt : results.fetchedAt,
      heading: heading ? heading[0] : null,
      tablesHint: raceCount,
    };
    saveMeeting(meeting);
    meetings.push(meeting);
  }

  return {
    meetings,
    sources,
    lastUpdated: new Date().toISOString(),
  };
}

function parseRaceHeader(headerText) {
  const cleaned = headerText.replace(/\s+/g, " ").trim();
  const num = cleaned.match(/^(\d+)\s*\((\d+)\)\s*(.*)$/);
  const raceNumber = num ? Number(num[1]) : null;
  const rest = num ? num[3] : cleaned;
  const dist = rest.match(/(\d+)\s*M\b/i);
  const time = rest.match(/(\d{1,2}:\d{2}\s*[AP]M)/i);
  const classMatch = rest.match(/(Class\s*\d+|Maiden(?:\s*\/[^0-9]*)?|Rated\s*[0-9 to-]+)/i);
  const ratingBand = rest.match(/Rated\s+[0-9 ,./A-Za-z-]+?(?=\s+\d+\s*M\b|$)/i);
  const raceName = rest
    .replace(/\d+\s*M\b.*$/i, "")
    .replace(/\d{1,2}:\d{2}\s*[AP]M/i, "")
    .replace(/Class\s*\d+.*$/i, "")
    .replace(/Maiden.*$/i, "")
    .trim();
  return {
    raceNumber,
    clubRaceNo: num ? Number(num[2]) : null,
    raceName: raceName || rest,
    distance: dist ? `${dist[1]}m` : null,
    localTime: time ? time[1].replace(/\s+/g, " ") : null,
    className: classMatch ? classMatch[1].trim() : null,
    ratingEligibility: ratingBand ? ratingBand[0].trim() : (classMatch ? classMatch[0].trim() : null),
  };
}

function parseDesc(desc) {
  const m = String(desc || "").match(/(\d+)\s*y\s+([a-z]+)\s+([a-z]+)/i);
  if (!m) return { age: desc || null, sex: null, colour: null };
  return { age: `${m[1]}y`, colour: m[2], sex: m[3] };
}

function parseRatingCell($, td) {
  const sup = text($(td).find("sup small"));
  const full = text($(td));
  const current = full.replace(sup, "").trim() || full;
  return {
    previous: sup || null,
    current: current || null,
  };
}

export async function getIndiaMeeting(meetingId) {
  const match = String(meetingId).match(/^in-(\d+)-(\d{4}-\d{2}-\d{2})$/);
  if (!match) return { meeting: null, races: [] };
  const venueId = Number(match[1]);
  const date = match[2];
  const venue = INDIA_VENUES.find((v) => v.id === venueId);
  const card = await getHtml(raceCardUrl(venueId, date), 10 * 60_000);
  const results = await getHtml(resultsUrl(venueId, date), 5 * 60_000);
  const html = pageLooksLikeMeeting(card.html, "card") ? card.html : results.html;
  if (!html) return { meeting: null, races: [] };
  const $ = cheerio.load(html);
  const races = [];
  $("table.race_card_tab, table.statistics_table").each((_, table) => {
    const $table = $(table);
    const header = $table.prevAll().filter((__, el) => /The |Plate|Handicap|Trophy|Cup|Million|Stakes/i.test($(el).text())).first();
    let headerText = "";
    const wrap = $table.closest("div");
    const prev = wrap.prev();
    headerText = text(prev).slice(0, 240);
    if (!/\d+\s*\(\d+\)/.test(headerText)) {
      headerText = text($table.parent().prev()).slice(0, 240);
    }
    const parsed = parseRaceHeader(headerText);
    if (!parsed.raceNumber) return;
    if (races.some((r) => r.raceNumber === parsed.raceNumber)) return;
    const times = zonedLocalToIst(date, parsed.localTime, "Asia/Kolkata");
    const runnersCount = $table.find("tbody tr").length;
    const race = {
      id: `in-${venueId}-${date}-r${parsed.raceNumber}`,
      meetingId,
      country: "IN",
      raceNumber: parsed.raceNumber,
      clubRaceNo: parsed.clubRaceNo,
      raceName: parsed.raceName,
      localTime: parsed.localTime,
      istTime: times ? times.ist : parsed.localTime,
      distance: parsed.distance,
      className: parsed.className,
      ratingEligibility: parsed.ratingEligibility,
      trackCondition: missing("Track condition not printed on this IndiaRace card", SOURCE),
      surface: present("Turf", SOURCE),
      runnersCount,
      status: pageLooksLikeMeeting(results.html, "results") ? "Results published" : "Racecard",
      source: SOURCE,
      lastUpdated: card.fetchedAt || results.fetchedAt,
    };
    saveRace(race);
    races.push(race);
  });

  if (!races.length) {
    const body = text($("body"));
    const chunks = body.split(/(?=\d+\s*\(\d+\)\s*The )/g);
    for (const chunk of chunks) {
      const parsed = parseRaceHeader(chunk.slice(0, 220));
      if (!parsed.raceNumber) continue;
      const times = zonedLocalToIst(date, parsed.localTime, "Asia/Kolkata");
      races.push({
        id: `in-${venueId}-${date}-r${parsed.raceNumber}`,
        meetingId,
        country: "IN",
        raceNumber: parsed.raceNumber,
        raceName: parsed.raceName,
        localTime: parsed.localTime,
        istTime: times ? times.ist : parsed.localTime,
        distance: parsed.distance,
        className: parsed.className,
        ratingEligibility: parsed.ratingEligibility,
        surface: "Turf",
        status: pageLooksLikeMeeting(results.html, "results") ? "Results published" : "Racecard",
        source: SOURCE,
      });
    }
  }

  const meeting = {
    id: meetingId,
    country: "IN",
    date,
    course: venue ? venue.name : `Venue ${venueId}`,
    venueId,
    classSystem: "India — race club class / rating bands",
    source: SOURCE,
    sourceUrl: card.url || results.url,
    lastUpdated: card.fetchedAt || results.fetchedAt,
    hasResults: pageLooksLikeMeeting(results.html, "results"),
  };
  saveMeeting(meeting);
  races.sort((a, b) => a.raceNumber - b.raceNumber);
  return { meeting, races, lastUpdated: meeting.lastUpdated };
}

function parseCardRunners($, table, date) {
  const runners = [];
  $(table).find("tbody tr").each((_, tr) => {
    const tds = $(tr).find("td");
    if (tds.length < 8) return;
    const numText = text($(tds[0]));
    const number = Number((numText.match(/^(\d+)/) || [])[1]);
    const draw = Number((numText.match(/\((\d+)\)/) || [])[1]) || null;
    const horseA = $(tds[2]).find("h5 a").first();
    const name = text(horseA) || text($(tds[2]).find("h5"));
    if (!name || !number) return;
    const horseHref = horseA.attr("href") || "";
    const horseId = (horseHref.match(/horseStatistics\/(\d+)/) || [])[1] || null;
    const sire = text($(tds[2]).find("h6 a").eq(0));
    const dam = text($(tds[2]).find("h6 a").eq(1));
    const lastFive = text($(tds[2]).find(".last-five-runs-lable"));
    const desc = parseDesc(text($(tds[3])));
    const rating = parseRatingCell($, tds[tds.length - 1]);
    const wt = text($(tds[7]));
    const allowance = text($(tds[8]));
    const shoe = text($(tds[9]));
    const eq = text($(tds[10]));
    const jockey = text($(tds[6]));
    const trainer = text($(tds[5]));
    const owner = text($(tds[4]));
    const allotted = wt ? Number(wt) : null;
    const allowNum = allowance && allowance !== "-" ? Number(String(allowance).replace(/[^\d.-]/g, "")) : 0;
    const claim = Number.isNaN(allowNum) ? 0 : Math.abs(allowNum);
    const net = allotted !== null && !Number.isNaN(allotted)
      ? Number((allotted - claim).toFixed(1))
      : null;
    runners.push({
      number,
      horseId,
      name,
      age: present(desc.age, SOURCE),
      sex: present(desc.sex, SOURCE),
      colour: desc.colour,
      officialRating: present(rating.current, SOURCE),
      previousRating: present(rating.previous, SOURCE),
      ratingChange: rating.previous && rating.current && !Number.isNaN(Number(rating.current) - Number(rating.previous))
        ? present(Number(rating.current) - Number(rating.previous), SOURCE)
        : missing("Rating change not published", SOURCE),
      allottedWeight: present(wt, SOURCE),
      jockeyAllowance: present(allowance || "0", SOURCE),
      overweight: missing("Overweight not listed on this racecard", SOURCE),
      netWeight: net !== null
        ? present(net, SOURCE, { method: "IndiaRace published weight minus listed allowance; overweight not published" })
        : missing("Net weight could not be calculated", SOURCE),
      draw: present(draw, SOURCE),
      jockey: present(jockey, SOURCE),
      trainer: present(trainer, SOURCE),
      owner: present(owner, SOURCE),
      sire: present(sire, SOURCE),
      dam: present(dam, SOURCE),
      lastFive: present(lastFive, SOURCE),
      shoeing: shoe,
      equipment: present(eq, SOURCE),
      whip: missing("Whip restrictions not published on this card", SOURCE),
      veterinary: missing("Veterinary reports not on the racecard table", SOURCE),
      odds: missing("Current odds not published on this racecard", SOURCE),
      previousRuns: [],
      trackwork: [],
      source: SOURCE,
      raceDate: date,
    });
  });
  return runners;
}

function parsePreviousRuns($) {
  const byHorse = {};
  $("h3").each((_, h3) => {
    const name = text($(h3)).replace(/^\d+\.\s*/, "");
    if (!name) return;
    const block = $(h3).closest("div").parent();
    const runs = [];
    block.find("table").each((__, table) => {
      const headers = $(table).find("th").map((___, th) => text($(th))).get();
      if (!headers.includes("Timing") && !headers.includes("Venue")) return;
      $(table).find("tbody tr").each((___, tr) => {
        const tds = $(tr).find("td");
        if (tds.length < 10) return;
        const cells = tds.map((____, td) => text($(td))).get();
        const date = parseFlexibleDate(cells[1]);
        const posCell = tds.eq(9);
        const posClone = posCell.clone();
        posClone.find("sup").remove();
        const fieldSize = text(posClone) || null;
        const position = text(posCell.find("sup")) || null;
        const time = cells.find((c) => /^\d+:\d{2}(?:\.\d+)?$/.test(c)) || null;
        runs.push({
          course: cells[0],
          date,
          dateRaw: cells[1],
          raceNo: cells[2],
          distance: cells[3],
          className: cells[4],
          jockey: cells[5],
          draw: cells[6],
          weight: cells[7],
          equipment: cells[8],
          fieldSize,
          positionRaw: position,
          position: position ? Number(position) : null,
          winnerOrRunnerUp: cells[10],
          margin: cells[12] || cells[11] || null,
          time,
          rating: cells.find((c, idx) => idx > 12 && /^\d+$/.test(c)) || null,
          odds: cells[cells.length - 1],
          source: SOURCE,
        });
      });
    });
    if (runs.length) byHorse[name.toUpperCase()] = runs;
  });
  return byHorse;
}

function parseTrackwork($) {
  const byHorse = {};
  $("h3").each((_, h3) => {
    const name = text($(h3)).replace(/^\d+\.\s*/, "");
    if (!name) return;
    const block = $(h3).parent().nextAll(".collapseAll").first();
    const works = [];
    block.find("tbody tr").each((__, tr) => {
      const tds = $(tr).find("td");
      if (tds.length < 5) return;
      const date = parseFlexibleDate(text($(tds[0])));
      const detail = text($(tds[2]));
      const commentBits = detail;
      const distance = text($(tds[4]));
      const surface = text($(tds[5]));
      const times = {};
      const t1200 = commentBits.match(/1200[-/ ](\d+(?:\.\d+)?)/i);
      const t800 = commentBits.match(/800\/(\d+(?:\.\d+)?)/i);
      const t600 = commentBits.match(/600\/(\d+(?:\.\d+)?)/i);
      const t400 = commentBits.match(/400\/(\d+(?:\.\d+)?)/i);
      if (t1200) times["1200"] = t1200[1];
      if (t800) times["800"] = t800[1];
      if (t600) times["600"] = t600[1];
      if (t400) times["400"] = t400[1];
      works.push({
        date,
        dateRaw: text($(tds[0])),
        course: text($(tds[1])),
        detail: commentBits,
        daysNote: text($(tds[3])),
        distance,
        surface,
        times,
        gatePractice: /gate practice/i.test(`${distance} ${surface} ${commentBits}`),
        mockRace: /mock/i.test(commentBits),
        source: SOURCE,
      });
    });
    if (works.length) byHorse[name.toUpperCase()] = works;
  });
  return byHorse;
}

function parseResults($) {
  const races = [];
  $("table").each((_, table) => {
    const headers = $(table).find("th").map((__, th) => text($(th))).get();
    if (!headers.includes("Time") || !headers.includes("Pl")) return;
    const rows = [];
    $(table).find("tbody tr").each((__, tr) => {
      const tds = $(tr).find("td");
      if (tds.length < 10) return;
      const name = text($(tds[2]).find("h5")) || text($(tds[2]));
      rows.push({
        position: text($(tds[0])),
        number: text($(tds[1])),
        name,
        trainer: text($(tds[4])),
        jockey: text($(tds[5])),
        weight: text($(tds[6])),
        allowance: text($(tds[7])),
        draw: text($(tds[8])),
        margin: text($(tds[10])),
        odds: text($(tds[13])),
        time: text($(tds[14])),
        source: SOURCE,
      });
    });
    if (rows.length) races.push(rows);
  });
  return races;
}

function parseSelections($) {
  const rows = [];
  $("table tbody tr").each((_, tr) => {
    const cells = $(tr).find("td").map((__, td) => text($(td))).get();
    if (cells.length >= 3) {
      rows.push({ race: cells[1] || cells[0], picks: cells[2] || cells[1], jockeys: cells[3] || null });
    }
  });
  const body = text($("body"));
  const daysBest = (body.match(/Day's Best\s*:\s*([A-Z0-9 .'-]+)/i) || [])[1] || null;
  return { rows, daysBest };
}

function parsePersonStats($, nameHeader) {
  const stats = {};
  $("table tbody tr").each((_, tr) => {
    const cells = $(tr).find("td").map((__, td) => text($(td))).get();
    if (cells.length < 6) return;
    const name = cells[0];
    const first = Number(cells[1]);
    const second = Number(cells[2]);
    const third = Number(cells[3]);
    const total = Number(cells[5] || cells[4]);
    if (!name || Number.isNaN(total)) return;
    const wins = first;
    stats[name.toUpperCase()] = {
      name,
      rides: total,
      wins,
      seconds: second,
      thirds: third,
      winPercent: total ? Number(((wins / total) * 100).toFixed(1)) : null,
      topThreePercent: total ? Number((((wins + second + third) / total) * 100).toFixed(1)) : null,
      period: text($("body")).match(/As of [^J]+/)?.[0] || "Published season table",
      sampleSize: total,
      source: SOURCE,
    };
  });
  return stats;
}

export async function getIndiaRace(meetingId, raceNumber) {
  const packed = await getIndiaMeeting(meetingId);
  const race = packed.races.find((r) => Number(r.raceNumber) === Number(raceNumber));
  const match = String(meetingId).match(/^in-(\d+)-(\d{4}-\d{2}-\d{2})$/);
  if (!match || !race) return { meeting: packed.meeting, race: null, runners: [] };
  const venueId = Number(match[1]);
  const date = match[2];
  const card = await getHtml(raceCardUrl(venueId, date), 10 * 60_000);
  const resultsPage = await getHtml(resultsUrl(venueId, date), 5 * 60_000);
  const $card = cheerio.load(card.html || "");
  const tables = $card("table.race_card_tab").toArray();
  const table = tables[Number(raceNumber) - 1] || tables[0];
  let runners = table ? parseCardRunners($card, table, date) : [];

  const raceLink = $card(`a[href*="previousRunsWithTrack"]`).eq(Number(raceNumber) - 1).attr("href");
  const trackLink = $card(`a[href*="trackworkHistoryByRace"]`).eq(Number(raceNumber) - 1).attr("href");
  if (raceLink) {
    const prev = await getHtml(raceLink, 30 * 60_000);
    if (prev.ok) {
      const byHorse = parsePreviousRuns(cheerio.load(prev.html));
      runners = runners.map((runner) => {
        const runs = byHorse[runner.name.toUpperCase()] || [];
        const last = runs[0];
        return {
          ...runner,
          previousRuns: runs,
          daysSinceLastRun: last?.date ? present(daysBetween(last.date, date), SOURCE) : missing("No previous run date published", SOURCE),
        };
      });
      for (const runner of runners) {
        for (const run of runner.previousRuns) {
          saveHistoricalRun({
            id: `in-${runner.name}-${run.date}-${run.course}-${run.raceNo}`,
            country: "IN",
            horseName: runner.name,
            date: run.date,
            course: run.course,
            distance: run.distance,
            className: run.className,
            source: SOURCE,
            ...run,
          });
        }
      }
    }
  }
  if (trackLink) {
    const tw = await getHtml(trackLink, 30 * 60_000);
    if (tw.ok) {
      const byHorse = parseTrackwork(cheerio.load(tw.html));
      runners = runners.map((runner) => ({
        ...runner,
        trackwork: byHorse[runner.name.toUpperCase()] || [],
      }));
    }
  }

  const selPage = await getHtml(selectionsUrl(venueId, date), 15 * 60_000);
  const expert = selPage.ok ? parseSelections(cheerio.load(selPage.html)) : { rows: [], daysBest: null };
  const expertForRace = expert.rows.find((row) => String(row.race).includes(String(race.raceName).slice(0, 18)))
    || expert.rows[Number(raceNumber) - 1]
    || null;

  const jockPage = await getHtml(`${BASE}/Home/jockeyStatistics/${venueId}`, 30 * 60_000);
  const trainPage = await getHtml(`${BASE}/Home/trainerStatistics/${venueId}`, 30 * 60_000);
  const jockeyStats = jockPage.ok ? parsePersonStats(cheerio.load(jockPage.html), "Jockey") : {};
  const trainerStats = trainPage.ok ? parsePersonStats(cheerio.load(trainPage.html), "Trainer") : {};

  runners = runners.map((runner) => ({
    ...runner,
    jockeyStats: jockeyStats[String(runner.jockey.value || "").toUpperCase()] || null,
    trainerStats: trainerStats[String(runner.trainer.value || "").toUpperCase()] || null,
  }));

  let results = { available: false, reason: "Official result not published yet", rows: [] };
  if (pageLooksLikeMeeting(resultsPage.html, "results")) {
    const parsed = parseResults(cheerio.load(resultsPage.html));
    const rows = parsed[Number(raceNumber) - 1] || [];
    results = {
      available: rows.length > 0,
      rows,
      source: SOURCE,
      sourceUrl: resultsPage.url,
      lastUpdated: resultsPage.fetchedAt,
    };
  }

  race.runnersCount = runners.length;
  race.withdrawn = missing("Withdrawn list not separately published on the retrieved card", SOURCE);
  race.trackCondition = missing("Going not printed on the retrieved IndiaRace page", SOURCE);

  return {
    meeting: packed.meeting,
    race,
    runners,
    results,
    expertSelections: {
      available: Boolean(expertForRace || expert.daysBest),
      source: SOURCE,
      race: expertForRace,
      daysBest: expert.daysBest,
      note: "Expert selections are shown separately and are not copied into the app ranking.",
    },
    lastUpdated: new Date().toISOString(),
  };
}

export function indiaSourceCatalogue() {
  return [
    { name: SOURCE, authorized: true, live: true, note: "robots.txt allows crawl with delay; public racecards, results, previous runs, trackwork and selections." },
    { name: "Official race club sites", authorized: true, live: false, note: "Used only as named official sources; IndiaRace already republishes club cards and results." },
    { name: "Telegraph India", authorized: false, reason: "Automated access denied." },
    { name: "RacingPulse", authorized: false, reason: "Terms prohibit reproduction." },
  ];
}
