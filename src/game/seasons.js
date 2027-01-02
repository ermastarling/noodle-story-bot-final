import { dayKeyUTC, parseYYYYMMDD } from "../util/time.js";

function normalizeSeason(value) {
  return String(value ?? "").trim().toLowerCase() || null;
}

export function computeActiveSeason(settings, nowUtcMs = Date.now()) {
  const mode = settings.SEASON_MODE ?? "rolling_days";
  if (mode === "fixed_dates") {
    const m = new Date(nowUtcMs).getUTCMonth() + 1;
    if (m>=3 && m<=5) return "spring";
    if (m>=6 && m<=8) return "summer";
    if (m>=9 && m<=11) return "autumn";
    return "winter";
  }
  const duration = Number(settings.SEASON_DURATION_DAYS ?? 28);
  const anchor = String(settings.SEASON_START_ANCHOR ?? "2026-01-01");
  const anchorMs = parseYYYYMMDD(anchor);
  const daysElapsed = Math.floor((nowUtcMs - anchorMs) / (24*3600*1000));
  const idx = ((Math.floor(daysElapsed / duration) % 4) + 4) % 4;
  return ["spring","summer","autumn","winter"][idx];
}

export function resolveEffectiveSeason(settings, activeEvent, nowUtcMs = Date.now()) {
  return normalizeSeason(activeEvent?.season) || normalizeSeason(computeActiveSeason(settings, nowUtcMs));
}

const DAY_MS = 24 * 3600 * 1000;

// The season label repeats; an occurrence is one specific run of it: { season, start, end, id }
// with start inclusive and end exclusive (UTC ms). Returns null when the settings cannot
// establish one.
export function getSeasonOccurrence(settings, nowUtcMs = Date.now()) {
  if (!Number.isFinite(nowUtcMs)) return null;
  const mode = settings?.SEASON_MODE ?? "rolling_days";
  if (mode === "fixed_dates") {
    const date = new Date(nowUtcMs);
    const month = date.getUTCMonth();
    // Seasons start in March, June, September and December; January and February belong to
    // the winter that started the previous December.
    const startMonth = month < 2 ? -1 : month - ((month - 2) % 3);
    const start = Date.UTC(date.getUTCFullYear(), startMonth, 1);
    const end = Date.UTC(date.getUTCFullYear(), startMonth + 3, 1);
    const season = computeActiveSeason(settings, nowUtcMs);
    return { season, start, end, id: `fixed:${season}:${dayKeyUTC(start)}` };
  }
  if (mode !== "rolling_days") return null;
  const duration = Number(settings?.SEASON_DURATION_DAYS ?? 28);
  const anchorMs = parseYYYYMMDD(String(settings?.SEASON_START_ANCHOR ?? "2026-01-01"));
  if (!Number.isInteger(duration) || duration <= 0 || !Number.isFinite(anchorMs)) return null;
  const index = Math.floor(Math.floor((nowUtcMs - anchorMs) / DAY_MS) / duration);
  const start = anchorMs + index * duration * DAY_MS;
  const season = computeActiveSeason(settings, nowUtcMs);
  return { season, start, end: start + duration * DAY_MS, id: `rolling:${season}:${dayKeyUTC(start)}` };
}

// Occurrence behind the effective season label. An active event may relabel the season; when
// its label differs from the configured one the label has no occurrence evidence, so null.
export function resolveSeasonOccurrence(settings, activeEvent, nowUtcMs = Date.now()) {
  const occurrence = getSeasonOccurrence(settings, nowUtcMs);
  if (!occurrence) return null;
  const eventSeason = normalizeSeason(activeEvent?.season);
  if (eventSeason && eventSeason !== occurrence.season) return null;
  return occurrence;
}

export function isRecipeCookAvailableForCurrentSeasonEvent(recipe, server) {
  if (!recipe || typeof recipe !== "object") return false;
  const activeSeason = normalizeSeason(server?.season);
  const recipeSeason = normalizeSeason(recipe.season);
  const activeEventId = String(server?.active_event_id ?? "").trim() || null;
  const recipeEventId = String(recipe.event_id ?? "").trim() || null;
  const seasonMatches = Boolean(activeSeason && recipeSeason && recipeSeason === activeSeason);
  const eventMatches = Boolean(activeEventId && recipeEventId && recipeEventId === activeEventId);
  if (recipe.is_event_recipe && !eventMatches && !seasonMatches) return false;
  if (recipe.tier === "seasonal" && !seasonMatches) return false;
  return true;
}
