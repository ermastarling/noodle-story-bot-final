import test from "node:test";
import assert from "node:assert/strict";
import { isRecipeCookAvailableForCurrentSeasonEvent } from "../src/game/seasons.js";

test("Cook availability: event recipe is allowed when season matches", () => {
  const recipe = {
    recipe_id: "harvest_festival_hearth_stock",
    is_event_recipe: true,
    event_id: "harvest_festival",
    season: "autumn"
  };

  const allowed = isRecipeCookAvailableForCurrentSeasonEvent(recipe, {
    season: "autumn",
    active_event_id: null
  });

  assert.equal(allowed, true);
});

test("Cook availability: event recipe is blocked when season mismatch and event mismatch", () => {
  const recipe = {
    recipe_id: "harvest_festival_hearth_stock",
    is_event_recipe: true,
    event_id: "harvest_festival",
    season: "autumn"
  };

  const allowed = isRecipeCookAvailableForCurrentSeasonEvent(recipe, {
    season: "summer",
    active_event_id: "summer_solstice"
  });

  assert.equal(allowed, false);
});
