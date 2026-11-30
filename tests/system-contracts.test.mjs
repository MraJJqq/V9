import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { migrateLegacyViewportState, VIEWPORT_STORAGE_KEY } from "../kline/v9-viewport-state.js";

await import("../modules/shared/instrument-catalog.js");
const { INSTRUMENTS, GATE_CONTRACTS } = await import("../modules/shared/universe-v9.js");
const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");

test("legacy V6 viewport state migrates into the V9 key without being discarded", () => {
  const values = new Map([["vegas-v6-kline-viewport-v2", JSON.stringify({ version: 2, barW: 11, anchorTime: 1700000000, anchorOffset: 0.25 })]]);
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const migrated = migrateLegacyViewportState(storage);
  assert.equal(migrated.barW, 11);
  assert.equal(JSON.parse(values.get(VIEWPORT_STORAGE_KEY)).anchorTime, 1700000000);
  assert.equal(values.has("vegas-v6-kline-viewport-v2"), false);
});

test("catalog contains 22 unique instruments", () => {
  assert.equal(INSTRUMENTS.length, 22);
  assert.equal(new Set(INSTRUMENTS.map(item => item.symbol)).size, 22);
});
test("instrument categories are explicit and preserve the existing 18/4 grouping", () => {
  assert.equal(INSTRUMENTS.filter(item => item.category === "美股巨头").length, 18);
  assert.equal(INSTRUMENTS.filter(item => item.category === "核心能源").length, 4);
  assert.ok(INSTRUMENTS.every(item => item.category === "美股巨头" || item.category === "核心能源"));
  for (const item of INSTRUMENTS) {
    assert.equal(GATE_CONTRACTS[item.symbol], item.contract.replace(/USDT$/, "_USDT"));
  }
});

test("cards expose only batch quote updates and direct card ordering", async () => {
  const cards = await source("cards/rolling-cards.js");
  assert.match(cards, /window\.updateQuotes=function/);
  assert.match(cards, /window\.V9_INSTRUMENT_CATALOG/);
  assert.doesNotMatch(cards, /V6_INSTRUMENT_CATALOG/);
  assert.match(cards, /window\.setCardOrder=function/);
  assert.doesNotMatch(cards, /window\.updateQuote\s*=/);
  assert.doesNotMatch(cards, /VEGAS_SET_CARD_ORDER/);
  assert.match(cards, /VEGAS_CARD_INTERACTION/);
  assert.match(cards, /VEGAS_CARD_SELECT/);
});

test("background is an independent system and preserves current visual baseline", async () => {
  const html = await source("index.html"), css = await source("background/background.css");
  assert.match(html, /id="background-layer"/);
  assert.match(css, /#background-layer\{[^}]*background:#07110D/);
});
test("logo consumes catalog-owned identity", async () => {
  const logo = await source("modules/logo/logo.js");
  assert.match(logo, /CATALOG\.map\(item=>\[item\.symbol/);
  assert.match(logo, /createLifecycleScope/);
  assert.match(logo, /lifecycle\.timeout/);
  assert.match(logo, /ROOT\+entry\[1\]/);
});

test("K-line host mounts the carousel canvas and preserves full-screen geometry", async () => {
  const full = await source("assets/css/full-screen-dynamic.css");
  const view = await source("kline/v9-kline-view.js");
  const engine = await source("kline/kline-carousel.js");
  assert.match(full, /#app\{[^}]*position:relative/);
  assert.match(full, /#kline-host\{[^}]*position:absolute;inset:0;width:100%;height:100%/);
  assert.match(view, /host\.appendChild\(canvas\)/);
  assert.match(view, /new KlineCarousel\(/);
  assert.match(view, /onDrawOverlay:drawOverlay/);
  assert.match(view, /canvas,autoMs:10000,maxCandles:120,log:true/);
  assert.match(view, /onGetRange:getRange/);
  assert.match(view, /engine\.setCharts\(candlesByIndex\)/);
  assert.match(engine, /var UP=opt\.upColor\|\|'#26a69a',DN=opt\.downColor\|\|'#ef5350'/);
  assert.match(engine, /var LOG=opt\.log!==false/);
});

test("lifecycle scope disposes owned resources once, including child scopes", async () => {
  const { createLifecycleScope } = await import("../modules/shared/lifecycle.js");
  const parent = createLifecycleScope();
  let disposed = 0;
  const release = parent.own(() => disposed++);
  const child = parent.child();
  child.own(() => disposed++);
  release(); parent.destroy(); parent.destroy();
  assert.equal(disposed, 2);
  assert.equal(parent.disposed, true);
  assert.equal(child.disposed, true);
});

test("page lifecycle suspends and resumes once across visibility and BFCache events", async () => {
  const { createPageLifecycle } = await import("../modules/shared/page-lifecycle-v9.js");
  const documentRef = new EventTarget(), windowRef = new EventTarget();
  documentRef.hidden = false;
  let suspended = 0, resumed = 0;
  const lifecycle = createPageLifecycle({
    documentRef, windowRef,
    onSuspend: () => suspended++, onResume: () => resumed++
  });
  documentRef.hidden = true;
  documentRef.dispatchEvent(new Event("visibilitychange"));
  documentRef.dispatchEvent(new Event("visibilitychange"));
  documentRef.hidden = false;
  documentRef.dispatchEvent(new Event("visibilitychange"));
  const hide = new Event("pagehide");
  Object.defineProperty(hide, "persisted", { value: true });
  windowRef.dispatchEvent(hide);
  windowRef.dispatchEvent(new Event("pageshow"));
  assert.equal(suspended, 2);
  assert.equal(resumed, 2);
  lifecycle.destroy();
  assert.equal(lifecycle.isSuspended(), true);
});


test("operating-flow documentation matches the current catalog and card interfaces", async () => {
  const docs = await source("OPERATING-FLOWS.md").catch(() => source("docs/SIX-SYSTEMS.md"));
  assert.match(docs, /modules\/shared\/instrument-catalog\.js/);
  assert.match(docs, /modules\/shared\/universe-v9\.js/);
  assert.doesNotMatch(docs, /gate-universe\.js/);
  assert.match(docs, /window\.updateQuotes/);
  assert.match(docs, /window\.setCardOrder/);
  assert.doesNotMatch(docs, /updateQuote\s*\/\s*updateQuotes/);
});

test("drawing hit areas resync after stable orientation and page resume", async () => {
  const runtime = await source("modules/v9-runtime.js");
  const full = await source("assets/css/full-screen-dynamic.css");
  assert.match(runtime, /drawingLayoutRefreshSecond=lifecycle\.animationFrame/);
  assert.match(runtime, /screen\?\.orientation/);
  assert.match(runtime, /function resumeRuntime\(\)[\s\S]*?refreshDrawingLayout\(\)/);
  assert.match(full, /\.pd-btn\{--b:clamp\(44px,/);
});

test("responsive layout contracts retain dynamic viewport and safe-area handling", async () => {
  const full = await source("assets/css/full-screen-dynamic.css");
  const cards = await source("cards/rolling-cards.css");
  assert.match(full, /100dvh/);
  assert.match(full, /safe-area-inset/);
  assert.match(full, /orientation|landscape|portrait/i);
  assert.match(cards, /ResizeObserver|touch-action|pointer-events|overflow/i);
});


test("K-line carousel separates vertical navigation from horizontal gestures and locks auto-rotation", async () => {
  const view = await source("kline/v9-kline-view.js");
  const engine = await source("kline/kline-carousel.js");
  assert.match(view, /pointerdown/);
  assert.match(view, /pointerup/);
  assert.match(view, /interaction\("kline-pointer",true\)/);
  assert.match(view, /interaction\("kline-pointer",false\)/);
  assert.match(engine, /axis=Math\.abs\(dy\)>Math\.abs\(dx\)\?"vertical":"horizontal"/);
  assert.match(engine, /setAutoPaused:function\(value\)/);
  assert.match(engine, /onTransition\(sidOf\(target\)\)/);
  const runtime = await source("modules/v9-runtime.js");
  assert.match(runtime, /onTransition:onCarouselTransition/);
  assert.match(runtime, /function onCarouselTransition\(index\)/);
  assert.match(runtime, /transitionLogoIndex\?\?logoIndex/);
  assert.match(engine, /Math\.abs\(e\.deltaY\)<=Math\.abs\(e\.deltaX\)/);
  assert.match(engine, /function resetGesture\(\)/);
  assert.match(view, /function releasePointers\(\)/);
});

test("all 22 catalog logos resolve to real local SVG assets", async () => {
  for (const item of INSTRUMENTS) {
    assert.ok(item.logo && item.logoGroup, `missing logo mapping for ${item.symbol}`);
    const svg = await source(`assets/logos/${item.logoGroup}/${item.logo}.svg`);
    assert.match(svg, /<svg[\s>]/i);
  }
});

test("host, cards and Logo retain their message integration contracts", async () => {
  const runtime = await source("modules/v9-runtime.js");
  const cards = await source("cards/rolling-cards.js");
  const logo = await source("modules/logo/logo.js");
  assert.match(runtime, /vegas-v9-last-random-start/);
  assert.match(runtime, /vegas-v6-last-random-start/);
  assert.match(runtime, /VEGAS_CARD_INTERACTION/);
  assert.match(runtime, /VEGAS_CARD_SELECT/);
  assert.match(runtime, /VEGAS_LOGO_SET_SYMBOL/);
  assert.match(runtime, /VEGAS_LOGO_SET_TIMEFRAME/);
  assert.match(cards, /VEGAS_CARD_INTERACTION/);
  assert.match(cards, /VEGAS_CARD_SELECT/);
  assert.match(logo, /VEGAS_LOGO_SET_SYMBOL/);
  assert.match(logo, /VEGAS_LOGO_SET_TIMEFRAME/);
});

test("Gate quotes retain bounded foreground refresh and failure handling", async () => {
  const runtime = await source("modules/v9-runtime.js");
  assert.match(runtime, /300000/);
  assert.match(runtime, /api\.gateio\.ws\/api\/v4\/futures\/usdt\/tickers/);
  assert.match(runtime, /attempt<3/);
  assert.match(runtime, /new AbortController\(\)/);
});


test("EMA renders from available local history while backfill continues", async () => {
  const controller = await readFile(new URL("../kline/gate-kline-controller.js", import.meta.url), "utf8");
  const overlay = await readFile(new URL("../kline/v9-vegas-ema.js", import.meta.url), "utf8");
  const view = await readFile(new URL("../kline/v9-kline-view.js", import.meta.url), "utf8");
  assert.doesNotMatch(controller, /cloudDataBase|syncCloudSnapshot|cloudLoaded|cloudDataReady|market-data/);
  assert.match(controller, /async function readEmaSeries\(key,rows,db\)/);
  assert.match(controller, /timezone=utc8/);
  assert.match(controller, /timeframe==="2H"\|\|timeframe==="D"/);
  assert.match(controller, /mergePendingWriteRows\(pendingWrites\.get\(key\)/);
  assert.match(controller, /w\.setVegasEmaCandles\?\.\(rows,emaValues,tf\)/);
  assert.match(controller, /w\.setVegasEmaCandles\?\.\(rows,null,tf\)/);
  assert.doesNotMatch(controller, /w\.setVegasEmaCandles\?\.\(complete\?rows:\[\]\)/);
  assert.doesNotMatch(controller, /payload\.ema|cloudEma/);
  assert.match(controller, /from "\.\/ema-engine\.js\?v=/);
  assert.match(overlay, /from "\.\/ema-engine\.js\?v=/);
  assert.doesNotMatch(overlay, /function calculateEmaFrom\(/);
  assert.match(view, /host\.dataset\.emaAvailablePeriods=/);
  assert.match(view, /setEmaAt\(index,source,values\)/);
  assert.match(view, /calculateEmaFrom\(rows,def\.period,previous\?\.get\(def\.period\)\|\|null,prefix\)/);
  assert.match(view, /engine\.setChart\(index,next\)/);
  assert.match(controller, /async function loadCarouselCharts\(tf=timeframe\)/);
  assert.match(controller, /if\(!fullEma\)\{const computed=calculateEmaRows\(rows\)/);
  assert.match(controller, /rows\.slice\(-120\)/);
  assert.match(controller, /w\.setCandles\?\.\(rows,symbol,tf\)/);
  assert.match(overlay, /function setCandles\(next,precomputed=null\)/);
  assert.doesNotMatch(controller, /getContracts|assertContract|contractsPromise/);
  const activeSelect = controller.slice(controller.indexOf("async function select("), controller.indexOf("async function refresh("));
  assert.ok(activeSelect.indexOf("await updateLatest(c,tf,token,forceLatest)") < activeSelect.indexOf("startHistoryQueue(forceLatest)"), "active latest data must load before background full-history queue");
  assert.match(controller, /history-backfill-paused/);
  assert.match(controller, /markDBUnavailable/);
});



test("timeframe wheel preserves its supplied interaction and uses the V9 K-line bridge", async () => {
  const html = await source("index.html");
  const wheel = await source("modules/timeframe-switch/index.html");
  const runtime = await source("modules/v9-runtime.js");
  const full = await source("assets/css/full-screen-dynamic.css");
  assert.match(html, /id="timeframe-frame"/);
  assert.match(wheel, /periodchange/);
  assert.match(wheel, /pendingPeriod/);
  assert.match(wheel, /VEGAS_TIMEFRAME_CHANGE/);
  assert.match(runtime, /TIMEFRAME_STORAGE/);
  assert.match(runtime, /VALID_TIMEFRAMES/);
  assert.match(runtime, /VEGAS_TIMEFRAME_CHANGE/);
  assert.match(runtime, /controller\.select\(item\.symbol,GATE_CONTRACTS\[item\.symbol\],timeframe,patrol\)/);
  assert.match(runtime, /controller\.loadCarouselCharts\(requestedTimeframe\)/);
  assert.match(runtime, /view\.setCarouselCharts/);
  assert.match(runtime, /onSettle:onCarouselSettle/);
  assert.doesNotMatch(runtime, /},7000\)/);
  assert.doesNotMatch(runtime, /},1500\)/);
  assert.match(full, /#timeframe-frame\{position:fixed!important;left:2\.5vw!important;bottom:5vh!important/);
  assert.match(full, /#timeframe-frame\{[^}]*background:transparent!important/);
  assert.match(full, /z-index:2000!important/);
});
