const IST = "Asia/Kolkata";

export function todayInZone(timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function todayIst() {
  return todayInZone(IST);
}

export function formatIst(date) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function parseClock(timeText) {
  if (!timeText) return null;
  const m = String(timeText).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const ap = m[3] ? m[3].toUpperCase() : null;
  if (ap === "PM" && hour < 12) hour += 12;
  if (ap === "AM" && hour === 12) hour = 0;
  return { hour, minute };
}

export function zonedLocalToIst(dateStr, timeText, timeZone) {
  const clock = parseClock(timeText);
  if (!dateStr || !clock) return null;
  const guess = new Date(`${dateStr}T${String(clock.hour).padStart(2, "0")}:${String(clock.minute).padStart(2, "0")}:00`);
  const utcGuess = zonedTimeToUtc(dateStr, clock.hour, clock.minute, timeZone);
  if (!utcGuess) return null;
  return {
    local: timeText,
    ist: formatIst(utcGuess),
    isoUtc: utcGuess.toISOString(),
    unusedGuess: guess.toISOString(),
  };
}

function zonedTimeToUtc(dateStr, hour, minute, timeZone) {
  const isoLocal = `${dateStr}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`;
  const utc = new Date(`${isoLocal}Z`);
  const asZone = new Date(utc.toLocaleString("en-US", { timeZone }));
  const asUtc = new Date(utc.toLocaleString("en-US", { timeZone: "UTC" }));
  const offset = asZone.getTime() - asUtc.getTime();
  return new Date(utc.getTime() - offset);
}

export function daysBetween(fromDate, toDate) {
  if (!fromDate || !toDate) return null;
  const a = Date.parse(fromDate);
  const b = Date.parse(toDate);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

export function parseFlexibleDate(text) {
  if (!text) return null;
  const s = String(text).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return s;
  m = s.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})$/);
  if (m) {
    const months = {
      jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
      jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
    };
    const mon = months[m[2].slice(0, 3).toLowerCase()];
    if (!mon) return null;
    return `${m[3]}-${mon}-${String(m[1]).padStart(2, "0")}`;
  }
  return null;
}

export function parseRaceTimeToSeconds(text) {
  if (!text) return null;
  const s = String(text).trim();
  let m = s.match(/^(\d+):(\d{2})(?:\.(\d+))?$/);
  if (m) {
    const frac = m[3] ? Number(`0.${m[3]}`) : 0;
    return Number(m[1]) * 60 + Number(m[2]) + frac;
  }
  m = s.match(/^(\d+)\.(\d+)$/);
  if (m) return Number(s);
  return null;
}
