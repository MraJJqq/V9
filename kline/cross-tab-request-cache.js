import { withKlineNamedLock } from "./cross-tab-locks.js?v=v9-cross-tab-locks-20261206-3";

/**
 * Coalesces identical in-flight Gate REST reads across same-origin tabs.
 * It deliberately does not persist completed responses: every later request
 * obtains a fresh exchange response. If browser-level coordination is
 * unavailable, the caller still proceeds locally so K-line maintenance stays
 * available; cross-tab deduplication is then explicitly not guaranteed.
 */
export async function withCrossTabRequestCache(key, work, signal) {
  const lockName = "vegas-v9-gate-request-" + String(key);
  try {
    return await withKlineNamedLock(lockName, work, { signal, failClosed: true });
  } catch (error) {
    if (signal?.aborted || error?.name !== "CoordinationUnavailableError") throw error;
    return work(signal);
  }
}
