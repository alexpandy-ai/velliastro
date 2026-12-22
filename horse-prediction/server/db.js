import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(root, "..", "data");
fs.mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, "horse-prediction.db"));

db.exec(`
  CREATE TABLE IF NOT EXISTS cache (
    cache_key TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    source TEXT
  );

  CREATE TABLE IF NOT EXISTS meetings (
    id TEXT PRIMARY KEY,
    country TEXT NOT NULL,
    meeting_date TEXT NOT NULL,
    course TEXT,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS races (
    id TEXT PRIMARY KEY,
    meeting_id TEXT NOT NULL,
    country TEXT NOT NULL,
    race_number INTEGER,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS historical_runs (
    id TEXT PRIMARY KEY,
    country TEXT NOT NULL,
    horse_name TEXT NOT NULL,
    run_date TEXT,
    course TEXT,
    distance TEXT,
    class_name TEXT,
    payload TEXT NOT NULL,
    source TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pre_race_snapshots (
    race_id TEXT PRIMARY KEY,
    country TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    payload TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS race_outcomes (
    race_id TEXT PRIMARY KEY,
    country TEXT NOT NULL,
    course TEXT,
    distance TEXT,
    class_name TEXT,
    recorded_at TEXT NOT NULL,
    payload TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scoring_weights (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload TEXT NOT NULL
  );
`);

export function cacheGet(key) {
  const row = db.prepare("SELECT payload, expires_at FROM cache WHERE cache_key = ?").get(key);
  if (!row) return null;
  if (row.expires_at < new Date().toISOString()) return null;
  return JSON.parse(row.payload);
}

export function cacheSet(key, payload, ttlMs, source) {
  const now = new Date();
  const expires = new Date(now.getTime() + ttlMs).toISOString();
  db.prepare(`
    INSERT INTO cache (cache_key, payload, fetched_at, expires_at, source)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      payload = excluded.payload,
      fetched_at = excluded.fetched_at,
      expires_at = excluded.expires_at,
      source = excluded.source
  `).run(key, JSON.stringify(payload), now.toISOString(), expires, source || null);
}

export function cacheDeletePrefix(prefix) {
  db.prepare("DELETE FROM cache WHERE cache_key LIKE ?").run(`${prefix}%`);
}

export function saveMeeting(meeting) {
  db.prepare(`
    INSERT INTO meetings (id, country, meeting_date, course, payload, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      payload = excluded.payload,
      updated_at = excluded.updated_at,
      course = excluded.course
  `).run(
    meeting.id,
    meeting.country,
    meeting.date,
    meeting.course || null,
    JSON.stringify(meeting),
    new Date().toISOString(),
  );
}

export function saveRace(race) {
  db.prepare(`
    INSERT INTO races (id, meeting_id, country, race_number, payload, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      payload = excluded.payload,
      updated_at = excluded.updated_at
  `).run(
    race.id,
    race.meetingId,
    race.country,
    race.raceNumber || null,
    JSON.stringify(race),
    new Date().toISOString(),
  );
}

export function saveHistoricalRun(run) {
  db.prepare(`
    INSERT INTO historical_runs (id, country, horse_name, run_date, course, distance, class_name, payload, source, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      payload = excluded.payload,
      updated_at = excluded.updated_at
  `).run(
    run.id,
    run.country,
    run.horseName,
    run.date || null,
    run.course || null,
    run.distance || null,
    run.className || null,
    JSON.stringify(run),
    run.source || null,
    new Date().toISOString(),
  );
}

export function getSnapshot(raceId) {
  const row = db.prepare("SELECT payload, captured_at FROM pre_race_snapshots WHERE race_id = ?").get(raceId);
  if (!row) return null;
  return { capturedAt: row.captured_at, analysis: JSON.parse(row.payload) };
}

export function saveSnapshotIfAbsent(raceId, country, analysis) {
  const existing = getSnapshot(raceId);
  if (existing) return existing;
  const capturedAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO pre_race_snapshots (race_id, country, captured_at, payload)
    VALUES (?, ?, ?, ?)
  `).run(raceId, country, capturedAt, JSON.stringify(analysis));
  return { capturedAt, analysis };
}

export function saveOutcome(outcome) {
  db.prepare(`
    INSERT INTO race_outcomes (race_id, country, course, distance, class_name, recorded_at, payload)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(race_id) DO UPDATE SET
      payload = excluded.payload,
      recorded_at = excluded.recorded_at
  `).run(
    outcome.raceId,
    outcome.country,
    outcome.course || null,
    outcome.distance || null,
    outcome.className || null,
    new Date().toISOString(),
    JSON.stringify(outcome),
  );
}

export function listOutcomes(filters = {}) {
  let sql = "SELECT payload FROM race_outcomes WHERE 1=1";
  const args = [];
  if (filters.country) {
    sql += " AND country = ?";
    args.push(filters.country);
  }
  if (filters.course) {
    sql += " AND course = ?";
    args.push(filters.course);
  }
  if (filters.distance) {
    sql += " AND distance = ?";
    args.push(filters.distance);
  }
  if (filters.className) {
    sql += " AND class_name = ?";
    args.push(filters.className);
  }
  sql += " ORDER BY recorded_at DESC";
  return db.prepare(sql).all(...args).map((row) => JSON.parse(row.payload));
}

export const DEFAULT_WEIGHTS = {
  courseDistance: 25,
  headToHeadCollateral: 15,
  trackwork: 15,
  classRating: 10,
  netWeight: 10,
  recentForm: 10,
  jockey: 5,
  trainer: 4,
  drawPace: 4,
  pedigree: 2,
};

export function getWeights() {
  const row = db.prepare("SELECT payload FROM scoring_weights WHERE id = 1").get();
  if (!row) return { ...DEFAULT_WEIGHTS };
  return { ...DEFAULT_WEIGHTS, ...JSON.parse(row.payload) };
}

export function setWeights(weights) {
  const merged = { ...DEFAULT_WEIGHTS, ...weights };
  db.prepare(`
    INSERT INTO scoring_weights (id, payload) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET payload = excluded.payload
  `).run(JSON.stringify(merged));
  return merged;
}
