# V9 K-line System Architecture (Locked Target)

## Scope

This architecture replaces the current multi-path K-line maintenance design with exactly two top-level systems:

1. **Realtime Subscription** — receives exchange updates, normalizes them, writes the shared cache, updates the active view, and advances EMA.
2. **Historical Backfill** — discovers missing ranges across every instrument/timeframe, retrieves missing exchange history, verifies it, and merges it into the same cache.

Cache storage, normalization, validation, locks, retry persistence, connection recovery, and EMA handoff are internal capabilities of these two systems. They are not separate maintenance systems.

## Data contracts

| Timeframe | Canonical source | Rule |
|---|---|---|
| 1H | Gate futures WebSocket native 1h | Direct subscription |
| 2H | Derived from complete 1H source bars | No unsupported native 2h subscription and no separate REST latest poll |
| 4H | Gate futures WebSocket native 4h | Direct subscription |
| 8H | Gate futures WebSocket native 8h | Direct subscription |
| D | Gate native daily candle with UTC+8 boundary | A WS 1d message may be accepted only after its timestamp boundary and OHLCV semantics are proven identical to the existing UTC+8 daily series. Until proven, preserve the UTC+8 REST adapter; do not relabel UTC0 candles or shift timestamps. |

The D adapter must use the same normalization, validation, cache merge, display, and EMA handoff as the other periods. Its source-specific transport is an adapter detail, not a third system.

## Realtime subscription system

- One Gate WebSocket manager owns native 1H, 4H, 8H and candidate 1d subscriptions for all configured instruments.
- 2H is derived from 1H source bars using deterministic two-hour buckets.
- All accepted rows pass one normalized ingestion contract.
- New rows are painted immediately for the active series; IndexedDB persistence and EMA updates follow without blocking first paint.
- Existing IndexedDB rows are always loaded and painted before background work.
- Duplicate timestamps are merged deterministically; stale data must not overwrite newer source data.
- Socket heartbeat, subscribe acknowledgements, reconnect, resubscribe and disconnect-gap handoff are internal subscription responsibilities.
- Incoming 1H/4H/8H timestamps are compared with the last cached/realtime timestamp; a detected missing interval is handed to Historical Backfill as a targeted task.
- Reconnect does not trigger a full latest-data REST sweep. Any interval missed while disconnected is handed to Historical Backfill.

## Historical backfill system

- It owns the only background completeness scan.
- It scans all configured instruments and all five timeframes, including internal gaps and missing tails.
- It uses Gate history pagination without a rolling 90-day cap.
- 2H is rebuilt/verified from its 1H source; the 2H cache fingerprint is checked as well as the 1H source fingerprint.
- Fetched rows are staged, validated, and merged through the shared series lock and cache merge contract.
- Per-series tasks, cursors, retries, and recovery survive page suspension/reload.
- A newer realtime row wins over an older staged historical row.
- Backfill never writes EMA rows directly; it invokes the controller's EMA handoff after cache merge.
- Failed or interrupted tasks remain pending and are retried by this system.

## Cache and display contract

- IndexedDB is the durable shared source of truth; the existing volatile memory fallback remains only for IndexedDB failure.
- Symbol/timeframe selection reads cache first and paints immediately.
- Network requests, backfill, cache integrity repair, and EMA verification cannot delay the first K-line paint.
- EMA is a downstream cache derived from K-line rows. It is not independently subscribed and has no separate periodic patrol.
- EMA write/rebuild retry is retained only as targeted recovery for a failed downstream write, not as a scheduled full-series patrol.

## Remove or absorb

Remove the independent latest-data sweep (refreshAll / latest-patrol), its local-inventory preflight, reconnect-triggered full refresh, and the maintenance coordinator that serializes latest refresh plus backfill.

Absorb latest-tail and internal-gap recovery into Historical Backfill. Keep only targeted, persisted retry state for an actual failed write/repair task.

Do not remove necessary WebSocket reconnect/heartbeat, cache integrity checks at read/write boundaries, IndexedDB transaction handling, series locks, data validation, or EMA downstream failure recovery.

## Safety gates

- Do not change the D candle's UTC+8 day boundary until exchange WS semantics are verified against the existing UTC+8 series.
- Do not remove the REST UTC+8 D adapter until the safety gate passes.
- Do not change chart rendering, timeframe transition timing, gestures, rotation behavior, or other V9 UI systems.
- Do not change the instrument universe, timeframe set, historical retention, or EMA periods.
- The implementation must be validated with automated tests and a full static call-site audit before merge/deploy.