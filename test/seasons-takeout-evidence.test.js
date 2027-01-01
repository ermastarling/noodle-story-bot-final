import test from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";

import {
  computeActiveSeason,
  getSeasonOccurrence,
  isRecipeCookAvailableForCurrentSeasonEvent,
  resolveEffectiveSeason,
  resolveSeasonOccurrence
} from "../src/game/seasons.js";

test("season labels repeat, so an occurrence identifies one specific run of a label", () => {
  const firstSpring = Date.UTC(2026, 0, 1);
  const laterSpring = Date.UTC(2026, 3, 23);
  const rolling = { SEASON_MODE: "rolling_days", SEASON_DURATION_DAYS: 28, SEASON_START_ANCHOR: "2026-01-01" };
  assert.equal(computeActiveSeason(rolling, firstSpring), "spring");
  assert.equal(computeActiveSeason(rolling, laterSpring), "spring");
  assert.deepEqual(getSeasonOccurrence(rolling, firstSpring), {
    season: "spring", start: Date.UTC(2026, 0, 1), end: Date.UTC(2026, 0, 29), id: "rolling:spring:2026-01-01"
  });
  assert.deepEqual(getSeasonOccurrence(rolling, laterSpring), {
    season: "spring", start: Date.UTC(2026, 3, 23), end: Date.UTC(2026, 4, 21), id: "rolling:spring:2026-04-23"
  });
  assert.equal(getSeasonOccurrence(rolling, Date.UTC(2025, 11, 31)).id, "rolling:winter:2025-12-04");
  assert.equal(getSeasonOccurrence({ ...rolling, SEASON_DURATION_DAYS: 0 }, firstSpring), null);
  assert.equal(getSeasonOccurrence({ ...rolling, SEASON_START_ANCHOR: "soon" }, firstSpring), null);
  assert.equal(getSeasonOccurrence({ SEASON_MODE: "lunar" }, firstSpring), null);

  const differentAnchor = { ...rolling, SEASON_START_ANCHOR: "2025-12-04" };
  assert.equal(computeActiveSeason(differentAnchor, firstSpring), "summer");
  assert.equal(resolveEffectiveSeason(rolling, { season: "winter" }, firstSpring), "winter");
  assert.equal(resolveEffectiveSeason(rolling, null, firstSpring), "spring");
});

test("fixed-date seasons, the catalog default, have calendar occurrences", () => {
  const catalog = JSON.parse(fs.readFileSync(new URL("../content/settings.catalog.json", import.meta.url), "utf8"));
  const mode = catalog.find((entry) => entry.key === "SEASON_MODE");
  assert.equal(mode.default, "fixed_dates");

  const fixed = { SEASON_MODE: "fixed_dates" };
  const winter = { season: "winter", start: Date.UTC(2026, 11, 1), end: Date.UTC(2027, 2, 1), id: "fixed:winter:2026-12-01" };
  assert.deepEqual(getSeasonOccurrence(fixed, Date.UTC(2026, 11, 30, 12)), winter);
  assert.deepEqual(getSeasonOccurrence(fixed, Date.UTC(2026, 11, 1)), winter);
  assert.deepEqual(getSeasonOccurrence(fixed, Date.UTC(2027, 1, 28, 23, 59, 59, 999)), winter);
  assert.equal(getSeasonOccurrence(fixed, Date.UTC(2026, 0, 15)).id, "fixed:winter:2025-12-01");
  assert.equal(getSeasonOccurrence(fixed, Date.UTC(2026, 10, 30, 23, 59, 59, 999)).id, "fixed:autumn:2026-09-01");
  assert.equal(getSeasonOccurrence(fixed, Date.UTC(2027, 2, 1)).id, "fixed:spring:2027-03-01");
  assert.equal(getSeasonOccurrence(fixed, Date.UTC(2026, 5, 1)).id, "fixed:summer:2026-06-01");
  for (let month = 0; month < 12; month += 1) {
    const at = Date.UTC(2026, month, 15);
    const occurrence = getSeasonOccurrence(fixed, at);
    assert.equal(occurrence.season, computeActiveSeason(fixed, at));
    assert.ok(occurrence.start <= at && at < occurrence.end);
  }

  // An event that relabels the season leaves the label without occurrence evidence.
  assert.deepEqual(resolveSeasonOccurrence(fixed, { season: "Winter" }, Date.UTC(2026, 11, 30)), winter);
  assert.deepEqual(resolveSeasonOccurrence(fixed, null, Date.UTC(2026, 11, 30)), winter);
  assert.equal(resolveSeasonOccurrence(fixed, { season: "autumn" }, Date.UTC(2026, 11, 1, 0, 2)), null);
});

test("cook availability applies both seasonal and event restrictions", () => {
  const recipe = { tier: "seasonal", season: "summer", is_event_recipe: true, event_id: "festival" };
  assert.equal(isRecipeCookAvailableForCurrentSeasonEvent(recipe, { season: "winter", active_event_id: "festival" }), false);
  assert.equal(isRecipeCookAvailableForCurrentSeasonEvent(recipe, { season: "summer", active_event_id: null }), true);
  assert.equal(isRecipeCookAvailableForCurrentSeasonEvent({ ...recipe, tier: "rare" }, { season: "winter", active_event_id: "festival" }), true);
  assert.equal(isRecipeCookAvailableForCurrentSeasonEvent({ ...recipe, tier: "rare" }, { season: "winter", active_event_id: null }), false);
});
