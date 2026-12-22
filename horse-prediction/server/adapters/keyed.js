import { fetchJson } from "../http.js";
import { missing } from "../unavailable.js";

function racingApiAuthHeader() {
  const user = process.env.RACING_API_USERNAME;
  const pass = process.env.RACING_API_PASSWORD;
  if (!user || !pass) return null;
  return `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
}

export async function listUkMeetings(date) {
  const auth = racingApiAuthHeader();
  if (!auth) {
    return unavailableCountry("UK", date, [
      { name: "Racing Post", status: "unavailable", detail: "Commercial API / site terms do not permit unlicensed automated reuse. No Racing Post credentials configured." },
      { name: "Sporting Life", status: "unavailable", detail: "Terms expressly prohibit screen scraping and data capture." },
      { name: "At The Races", status: "unavailable", detail: "No public authorized API; site terms restrict reuse." },
      { name: "British Horseracing Authority", status: "unavailable", detail: "Automated extraction for a product is not licensed." },
      { name: "The Racing API", status: "unavailable", detail: "Adapter wired. Set RACING_API_USERNAME and RACING_API_PASSWORD on the backend." },
    ]);
  }
  try {
    const day = date === todayGb() ? "today" : null;
    const url = day
      ? `https://api.theracingapi.com/v1/racecards/free?day=${day}&region_codes=gb`
      : `https://api.theracingapi.com/v1/racecards/pro?date=${date}&region_codes=gb`;
    const res = await fetchJson(url, {
      minIntervalMs: 1100,
      headers: { Authorization: auth },
      source: "The Racing API",
    });
    const cards = res.json.racecards || [];
    const meetingsMap = new Map();
    for (const card of cards) {
      const course = card.course || card.course_name;
      const id = `uk-${date}-${slug(course)}`;
      if (!meetingsMap.has(id)) {
        meetingsMap.set(id, {
          id,
          country: "UK",
          date,
          course,
          raceCount: 0,
          classSystem: "United Kingdom — BHA class / pattern (not comparable to India, Australia, or South Africa)",
          source: "The Racing API",
          lastUpdated: res.fetchedAt,
        });
      }
      meetingsMap.get(id).raceCount += 1;
    }
    return {
      meetings: [...meetingsMap.values()],
      sources: [{ name: "The Racing API", status: "ok", detail: "Authenticated backend request succeeded." }],
      lastUpdated: res.fetchedAt,
      raw: cards,
    };
  } catch (error) {
    return unavailableCountry("UK", date, [
      { name: "The Racing API", status: "unavailable", detail: error.message },
    ]);
  }
}

export async function getUkMeeting(meetingId, dateHint) {
  const listed = await listUkMeetings(dateHint || meetingId.split("-")[1]);
  const meeting = (listed.meetings || []).find((m) => m.id === meetingId) || null;
  const cards = (listed.raw || []).filter((card) => `uk-${listed.meetings?.[0]?.date || dateHint}-${slug(card.course || card.course_name)}` === meetingId);
  const races = cards.map((card, idx) => ({
    id: `${meetingId}-r${card.race_number || idx + 1}`,
    meetingId,
    country: "UK",
    raceNumber: Number(card.race_number || idx + 1),
    raceName: card.race_name,
    localTime: card.off_time || card.race_time,
    distance: card.distance,
    className: card.race_class || card.class,
    source: "The Racing API",
  }));
  return { meeting, races, lastUpdated: listed.lastUpdated };
}

export async function getUkRace(meetingId, raceNumber, dateHint) {
  const packed = await getUkMeeting(meetingId, dateHint);
  const race = packed.races.find((r) => Number(r.raceNumber) === Number(raceNumber));
  return {
    meeting: packed.meeting,
    race: race || null,
    runners: [],
    results: { available: false, reason: "Data unavailable" },
    expertSelections: { available: false, reason: "Data unavailable" },
    lastUpdated: packed.lastUpdated,
  };
}

export async function listSaMeetings(date) {
  const url = process.env.SA_RACING_API_URL;
  const key = process.env.SA_RACING_API_KEY;
  if (!url || !key) {
    return unavailableCountry("ZA", date, [
      { name: "Sporting Post", status: "unavailable", detail: "Cloudflare challenge / no authorized public API." },
      { name: "Gold Circle", status: "unavailable", detail: "Racing endpoints require issued login tokens. Access controls were not bypassed." },
      { name: "4Racing", status: "unavailable", detail: "Terms forbid scripts, bots and scrapers." },
      { name: "NHRA official results", status: "unavailable", detail: "Reproduction requires written permission from the NHA." },
      { name: "Licensed SA API", status: "unavailable", detail: "Adapter wired. Set SA_RACING_API_URL and SA_RACING_API_KEY on the backend." },
    ]);
  }
  try {
    const res = await fetchJson(`${url.replace(/\/$/, "")}/meetings?date=${date}`, {
      minIntervalMs: 800,
      headers: { Authorization: `Bearer ${key}` },
      source: "SA licensed API",
    });
    const meetings = (res.json.meetings || []).map((m) => ({
      id: `za-${m.id || slug(m.course)}-${date}`,
      country: "ZA",
      date,
      course: m.course || m.track,
      raceCount: m.raceCount || m.races,
      classSystem: "South Africa — Merit Rated / Graded system (not comparable to India, Australia, or UK)",
      source: "SA licensed API",
      lastUpdated: res.fetchedAt,
    }));
    return { meetings, sources: [{ name: "SA licensed API", status: "ok" }], lastUpdated: res.fetchedAt };
  } catch (error) {
    return unavailableCountry("ZA", date, [{ name: "SA licensed API", status: "unavailable", detail: error.message }]);
  }
}

export async function getSaMeeting() {
  return { meeting: null, races: [], error: "Data unavailable" };
}

export async function getSaRace() {
  return {
    meeting: null,
    race: null,
    runners: [],
    results: { available: false, reason: "Data unavailable" },
    expertSelections: { available: false, reason: "Data unavailable" },
  };
}

function unavailableCountry(country, date, sources) {
  return {
    meetings: [],
    sources,
    lastUpdated: new Date().toISOString(),
    unavailable: true,
    message: "Data unavailable",
    country,
    date,
    placeholder: missing("No authorized live feed returned meetings"),
  };
}

function slug(value) {
  return String(value || "course").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function todayGb() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
}

export function ukSourceCatalogue() {
  return [
    { name: "The Racing API", authorized: true, live: Boolean(process.env.RACING_API_USERNAME) },
    { name: "Racing Post", authorized: false, reason: "No licensed credentials; automated reuse not permitted." },
    { name: "Sporting Life", authorized: false, reason: "Screen scraping expressly prohibited." },
    { name: "At The Races", authorized: false, reason: "No authorized public feed configured." },
    { name: "BHA", authorized: false, reason: "No licensed automated access." },
  ];
}

export function saSourceCatalogue() {
  return [
    { name: "Licensed SA API", authorized: true, live: Boolean(process.env.SA_RACING_API_KEY) },
    { name: "Sporting Post", authorized: false, reason: "No authorized automated access." },
    { name: "Gold Circle", authorized: false, reason: "Login-gated API; tokens not issued." },
    { name: "4Racing", authorized: false, reason: "Terms forbid automated extraction." },
    { name: "NHRA", authorized: false, reason: "Written permission required to reproduce results." },
  ];
}
