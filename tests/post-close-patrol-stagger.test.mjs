import test from "node:test";
import assert from "node:assert/strict";
import { POST_CLOSE_RECHECK_MS, POST_CLOSE_PATROL_WINDOW_MS, postClosePatrolSlotMs } from "../kline/backfill/v9-backfill-system.js";

test("post-close patrol spreads all series across one unchanged 15-minute interval", () => {
  const seriesCount = 110;
  const slotMs = postClosePatrolSlotMs(seriesCount);
  assert.ok(Math.abs(slotMs * seriesCount - POST_CLOSE_PATROL_WINDOW_MS) < 1e-8);
  assert.ok(slotMs > 500 && slotMs < 600);
  assert.equal(POST_CLOSE_RECHECK_MS, 15 * 60 * 1000);
  assert.equal(postClosePatrolSlotMs(0), POST_CLOSE_PATROL_WINDOW_MS);
});

test("post-close patrol spacing adapts to the actual series count", () => {
  assert.equal(postClosePatrolSlotMs(55), POST_CLOSE_PATROL_WINDOW_MS / 55);
  assert.equal(postClosePatrolSlotMs(220), POST_CLOSE_PATROL_WINDOW_MS / 220);
});
