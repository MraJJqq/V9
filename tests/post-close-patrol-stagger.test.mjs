import test from "node:test";
import assert from "node:assert/strict";
import { POST_CLOSE_RECHECK_MS, postClosePatrolSlotMs } from "../kline/backfill/v9-backfill-system.js";

test("post-close patrol spreads all series across one unchanged 15-minute interval", () => {
  const seriesCount = 110;
  const slotMs = postClosePatrolSlotMs(seriesCount);
  assert.equal(slotMs * seriesCount, POST_CLOSE_RECHECK_MS);
  assert.ok(slotMs > 8000 && slotMs < 8200);
  assert.equal(postClosePatrolSlotMs(0), POST_CLOSE_RECHECK_MS);
});

test("post-close patrol spacing adapts to the actual series count", () => {
  assert.equal(postClosePatrolSlotMs(55), POST_CLOSE_RECHECK_MS / 55);
  assert.equal(postClosePatrolSlotMs(220), POST_CLOSE_RECHECK_MS / 220);
});
