import { cacheGet, cacheSet, saveHistoricalRun, saveMeeting, saveRace } from "../db.js";
import { fetchText } from "../http.js";
import { present, missing } from "../unavailable.js";
import { xmlAttr, xmlBlocks, xmlText } from "../xml.js";
import { zonedLocalToIst } from "../time.js";

const SOURCE = "Racing Queensland Open Data";
const BASE = "https://www.racingqueensland.com.au/opendatawebservices/meetings.asmx";
const SOURCE_URL = "https://www.racingqueensland.com.au/opendatawebservices";

async function rq(fn, params, ttlMs) {
  const qs = new URLSearchParams(params).toString();
  const url = `${BASE}/${fn}?${qs}`;
  const key = `rq:${fn}:${qs}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const res = await fetchText(url, { minIntervalMs: 400, source: SOURCE });
  if (!res.ok || res.text.includes("InvalidOperationException") || res.text.includes("<Error>")) {
    const payload = { ok: false, xml: res.text, fetchedAt: res.fetchedAt, url };
    cacheSet(key, payload, 60_000, SOURCE);
    return payload;
  }
  const payload = { ok: true, xml: res.text, fetchedAt: res.fetchedAt, url };
  cacheSet(key, payload, ttlMs, SOURCE);
  return payload;
}

function meetingFromXml(inner, attrs, fetchedAt) {
  const id = xmlAttr(attrs, "Id");
  const date = xmlText(inner, "MeetingDate");
  const course = xmlText(inner, "TrackName");
  const barrier = String(xmlText(inner, "IsBarrierTrial") || "").toLowerCase() === "true";
  return {
    id: `au-qld-${id}`,
    sourceMeetingId: id,
    country: "AU",
    date,
    course,
    club: xmlText(inner, "ClubName"),
    meetingName: xmlText(inner, "MeetingName"),
    racingStatus: xmlText(inner, "RacingStatus"),
    raceCount: Number(xmlText(inner, "NumberOfRaces") || 0) || null,
    barrierTrial: barrier,
    meetingStatus: xmlText(inner, "MeetingStatus"),
    trackCondition: xmlText(inner, "Rating"),
    weather: xmlText(inner, "Weather"),
    rail: xmlText(inner, "RailPosition"),
    penetrometer: xmlText(inner, "Penotrometer"),
    comments: xmlText(inner, "TrackComments"),
    surface: present("Turf (Queensland thoroughbred meetings)", SOURCE),
    classSystem: "Australia — Queensland benchmark / class conditions (not comparable to India, UK, or South Africa)",
    source: SOURCE,
    sourceUrl: SOURCE_URL,
    lastUpdated: fetchedAt,
    coverageNote: "Queensland official open data. Other Australian states are not retrieved because Racing Australia, Racing.com and Punters forbid automated reuse.",
  };
}

export async function listAustraliaMeetings(date) {
  const res = await rq("GetMeetingsForDate", { meetingDate: date }, 10 * 60_000);
  if (!res.ok) {
    return {
      meetings: [],
      sources: [sourceStatus(false, "Racing Queensland open data did not return meetings")],
      lastUpdated: res.fetchedAt,
    };
  }
  const meetings = xmlBlocks(res.xml, "Meeting").map((block) => {
    const meeting = meetingFromXml(block.inner, block.attrs, res.fetchedAt);
    saveMeeting(meeting);
    return meeting;
  });
  return {
    meetings,
    sources: [
      sourceStatus(true, "Queensland meetings retrieved from the public open-data service"),
      {
        name: "Racing Australia / Racing.com / Punters",
        status: "unavailable",
        detail: "Automated access is not permitted by those publishers. Interstate meetings show Data unavailable.",
      },
    ],
    lastUpdated: res.fetchedAt,
  };
}

export async function getAustraliaMeeting(meetingId) {
  const sourceId = String(meetingId).replace(/^au-qld-/, "");
  const detail = await rq("GetMeetingDetails", { meetingId: sourceId }, 5 * 60_000);
  const racesRes = await rq("GetRacesForMeeting", { meetingId: sourceId }, 5 * 60_000);
  if (!detail.ok) {
    return { meeting: null, races: [], error: "Data unavailable" };
  }
  const block = xmlBlocks(detail.xml, "Meeting")[0];
  const meeting = meetingFromXml(block.inner, block.attrs, detail.fetchedAt);
  saveMeeting(meeting);
  const races = [];
  if (racesRes.ok) {
    for (const raceBlock of xmlBlocks(racesRes.xml, "Race")) {
      const raceId = xmlAttr(raceBlock.attrs, "Id");
      const raceNumber = Number(xmlText(raceBlock.inner, "RaceNumber"));
      if (!raceNumber) continue;
      const localTime = xmlText(raceBlock.inner, "RaceTime");
      const times = zonedLocalToIst(meeting.date, localTime, "Australia/Brisbane");
      const race = {
        id: `au-qld-race-${raceId}`,
        sourceRaceId: raceId,
        meetingId: meeting.id,
        country: "AU",
        raceNumber,
        raceName: xmlText(raceBlock.inner, "RaceName"),
        localTime,
        istTime: times ? times.ist : null,
        distance: xmlText(raceBlock.inner, "Distance"),
        className: xmlText(raceBlock.inner, "Class"),
        ratingEligibility: [xmlText(raceBlock.inner, "Class"), xmlText(raceBlock.inner, "WeightCondition")].filter(Boolean).join(" · ") || null,
        trackCondition: xmlText(raceBlock.inner, "TrackRating") || meeting.trackCondition,
        surface: "Turf",
        prize: xmlText(raceBlock.inner, "PrizeTotal"),
        ageCondition: xmlText(raceBlock.inner, "AgeCondition"),
        sexCondition: xmlText(raceBlock.inner, "SexCondition"),
        apprenticeClaim: xmlText(raceBlock.inner, "ApprenticeClaim"),
        status: meeting.meetingStatus === "RES" ? "Result status from meeting feed; official finishing order not in this open-data set" : "Declared / programmed",
        source: SOURCE,
        sourceUrl: racesRes.url,
        lastUpdated: racesRes.fetchedAt,
      };
      saveRace(race);
      races.push(race);
    }
  }
  return { meeting, races, lastUpdated: detail.fetchedAt };
}

export async function getAustraliaRace(meetingId, raceNumber) {
  const packed = await getAustraliaMeeting(meetingId);
  const race = packed.races.find((r) => Number(r.raceNumber) === Number(raceNumber));
  if (!race) return { meeting: packed.meeting, race: null, runners: [] };
  const horsesRes = await rq("GetHorsesForRace", { raceId: race.sourceRaceId }, 5 * 60_000);
  const runners = [];
  if (horsesRes.ok) {
    let cloth = 0;
    for (const horse of xmlBlocks(horsesRes.xml, "Horse")) {
      cloth += 1;
      const jockeyBlock = xmlBlocks(horse.inner, "Jockey")[0];
      const trainerBlock = xmlBlocks(horse.inner, "Trainer")[0];
      const name = xmlText(horse.inner, "HorseName");
      const weight = xmlText(horse.inner, "Weight");
      const runner = {
        number: cloth,
        officialNumber: missing("Cloth number not published by Racing Queensland open data; list order is shown only", SOURCE),
        horseId: xmlAttr(horse.attrs, "Id"),
        name,
        age: missing("Age not published by Racing Queensland open data", SOURCE),
        sex: missing("Sex not published by Racing Queensland open data", SOURCE),
        officialRating: missing("Official rating not published by Racing Queensland open data", SOURCE),
        previousRating: missing("Previous rating not published", SOURCE),
        ratingChange: missing("Rating change not published", SOURCE),
        allottedWeight: present(weight, SOURCE),
        jockeyAllowance: missing("Jockey allowance not published", SOURCE),
        overweight: missing("Overweight not published", SOURCE),
        netWeight: present(weight, SOURCE, { note: "Published riding weight from Racing Queensland open data" }),
        draw: missing("Draw not published by Racing Queensland open data", SOURCE),
        jockey: present(jockeyBlock ? xmlText(jockeyBlock.inner, "FullName") : null, SOURCE),
        trainer: present(trainerBlock ? xmlText(trainerBlock.inner, "FullName") : null, SOURCE),
        owner: missing("Owner not published", SOURCE),
        sire: missing("Sire not published", SOURCE),
        dam: missing("Dam not published", SOURCE),
        lastFive: missing("Last five performances not published by this open-data service", SOURCE),
        daysSinceLastRun: missing("Days since last run not published", SOURCE),
        equipment: missing("Equipment not published by the meetings service; race-report service was not reachable", SOURCE),
        whip: missing("Whip restrictions not published", SOURCE),
        veterinary: missing("Veterinary reports not published", SOURCE),
        odds: missing("Odds not published by Racing Queensland open data", SOURCE),
        previousRuns: [],
        trackwork: [],
        source: SOURCE,
      };
      runners.push(runner);
      saveHistoricalRun({
        id: `au-qld-${race.sourceRaceId}-${runner.horseId}`,
        country: "AU",
        horseName: name,
        date: packed.meeting?.date,
        course: packed.meeting?.course,
        distance: race.distance,
        className: race.className,
        source: SOURCE,
      });
    }
  }
  race.runnersCount = runners.length;
  race.withdrawn = missing("Scratchings are not published by the meetings open-data methods used here", SOURCE);
  return {
    meeting: packed.meeting,
    race,
    runners,
    results: {
      available: false,
      reason: "Official finishing positions and individual times are not included in the Racing Queensland meetings open-data methods.",
    },
    expertSelections: {
      available: false,
      reason: "Authorized expert selection feeds for Australia were not available without a licensed API.",
    },
    lastUpdated: horsesRes.fetchedAt,
  };
}

function sourceStatus(ok, detail) {
  return {
    name: SOURCE,
    status: ok ? "ok" : "unavailable",
    detail,
    url: SOURCE_URL,
  };
}

export function australiaSourceCatalogue() {
  return [
    { name: SOURCE, authorized: true, live: true },
    { name: "Racing Australia", authorized: false, reason: "Website terms forbid automated access and robots.txt disallows crawlers." },
    { name: "Racing.com", authorized: false, reason: "Terms forbid automated scraping and data extraction." },
    { name: "Punters", authorized: false, reason: "Automated collection is prohibited without written permission." },
    { name: "The Racing API Australia add-on", authorized: true, live: false, reason: "Requires backend credentials that are not configured." },
  ];
}
