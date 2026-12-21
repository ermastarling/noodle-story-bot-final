import test from "node:test";
import assert from "node:assert/strict";
import { loadContentBundle } from "../src/content/index.js";
import { rollPlayerMarketStock } from "../src/game/market.js";
import { dayKeyUTC } from "../src/util/time.js";

test("Daily market stock preserves depletion and fills missing items deterministically", () => {
  const options = { userId: "synthetic-stock", serverId: "synthetic-guild", content: loadContentBundle() };
  const fresh = rollPlayerMarketStock({ ...options, playerState: {} });
  const player = {
    market_stock_day: dayKeyUTC(),
    market_stock: { broth_soy: 0, noodles_wheat: 7 }
  };
  rollPlayerMarketStock({ ...options, playerState: player });
  assert.equal(player.market_stock.broth_soy, 0);
  assert.equal(player.market_stock.noodles_wheat, 7);
  for (const [id, quantity] of Object.entries(fresh.market_stock)) {
    if (id !== "broth_soy" && id !== "noodles_wheat") assert.equal(player.market_stock[id], quantity);
  }
  const previous = structuredClone(player.market_stock);
  rollPlayerMarketStock({ ...options, playerState: player });
  assert.deepEqual(player.market_stock, previous);

  player.market_stock_day = "1900-01-01";
  rollPlayerMarketStock({ ...options, playerState: player });
  assert.deepEqual(player.market_stock, fresh.market_stock);

  player.market_stock_day = null;
  player.market_stock = null;
  rollPlayerMarketStock({ ...options, playerState: player });
  assert.deepEqual(player.market_stock, fresh.market_stock);
});

test("Invalid existing same-day market stock is rejected", () => {
  const options = { userId: "synthetic-stock", serverId: "synthetic-guild", content: loadContentBundle() };
  for (const stock of [[], { broth_soy: -1 }, { broth_soy: 1.5 }, { broth_soy: "5" }]) {
    assert.throws(() => rollPlayerMarketStock({
      ...options,
      playerState: { market_stock_day: dayKeyUTC(), market_stock: stock }
    }), /Invalid daily market stock/);
  }
});
