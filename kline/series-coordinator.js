import { withKlineNamedLock } from "./cross-tab-locks.js?v=v9-cross-tab-locks-20261206-1";

export async function withKlineSeriesLock(key, work, options = {}) {
  return withKlineNamedLock("series:" + String(key), work, options);
}
