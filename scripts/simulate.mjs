// Tunes the simple rule on one set of businesses, then compares every policy on businesses
// nobody tuned on. Usage: node scripts/simulate.mjs [condition number ...]
// Conditions are independent, so different numbers can run at the same time. Each writes
// results/sim-<number>.json; scripts/merge.mjs joins them.
import { writeFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import * as E from "../src/engine.mjs";

const TUNE = { from: 1_000_000, n: 1000 };
const TEST = { from: 2_000_000, n: 6000 };
const PAST = 3_000_000; // seeds for past customers; never overlap with the two sets above

export const WORLDS = {
  base: E.WORLD,
  "sign-ups arrive about 3 days late": { ...E.WORLD, delay: 3 },
  "tiny budgets ($5 to $15 a day)": { ...E.WORLD, minBudget: 5, maxBudget: 15 },
  "bigger budgets ($50 to $200 a day)": { ...E.WORLD, minBudget: 50, maxBudget: 200 },
  "businesses differ twice as much": { ...E.WORLD, bizSpread: 0.7 },
  "few spare ads (2, not 8)": { ...E.WORLD, newAds: 2 },
  "owners guess their target badly": { ...E.WORLD, targetError: 0.6 },
  "ads differ as much as real headlines": { ...E.WORLD, adSpread: 0.27 }, // results/upworthy-spread.json
  "ads wear out quickly": { ...E.WORLD, wear: 6 },
};

const GRID = [];
for (const dollars of [0.5, 1, 1.5, 2, 3, 4]) for (const times of [1, 1.5, 2, 3, Infinity]) GRID.push({ dollars, inTargets: true, times });

const BUYER_GRID = [];
for (const dollars of [0.5, 1, 1.5, 2, 3]) for (const times of [1.5, 3, Infinity]) for (const share of [0.5, 0.7, 0.8, 0.9, 1]) BUYER_GRID.push({ dollars, inTargets: true, times, share });

function perBusiness(make, set, world) {
  const out = [];
  for (let i = 0; i < set.n; i++) {
    const b = E.makeBusiness(set.from + i, world);
    const x = E.run(b, make, world);
    // Sign-ups are worth more in some industries, so score sign-ups against the industry's usual cost (1.0 = usual).
    out.push([(x.expected * b.cost) / x.spend, x.killed, x.killedGood]);
  }
  return out;
}

if (!isMainThread) {
  const { kind, set, world, arg, past } = workerData;
  const make =
    kind === "rule" ? E.policies.rule(arg)
    : kind === "buyer" ? E.policies.buyer(arg)
    : kind === "learn" ? E.policies.learn({ priorFor: past ? E.pooledPriors(past, PAST, world) : (_, t) => E.vaguePrior(t) })
    : E.policies[kind]();
  parentPort.postMessage(perBusiness(make, set, world));
} else {
  const jobs = [];
  const queue = [];
  let active = 0;
  const pump = () => {
    while (active < 2 && queue.length) {
      const { data, resolve, reject } = queue.shift();
      active += 1;
      new Worker(new URL(import.meta.url), { workerData: data })
        .on("message", (m) => { active -= 1; resolve(m); pump(); })
        .on("error", reject);
    }
  };
  const go = (data) => new Promise((resolve, reject) => { queue.push({ data, resolve, reject }); pump(); });
  const mean = (a) => a.reduce((t, v) => t + v, 0) / a.length;
  const score = (rows) => mean(rows.map((r) => r[0]));
  // Paired difference with a 95% interval: every policy meets the same businesses.
  const versus = (a, b) => {
    const d = a.map((r, i) => r[0] - b[i][0]);
    const m = mean(d);
    const se = Math.sqrt(mean(d.map((v) => (v - m) ** 2)) / d.length);
    const base = score(b);
    return { percent: (100 * m) / base, low: (100 * (m - 1.96 * se)) / base, high: (100 * (m + 1.96 * se)) / base };
  };
  const started = Date.now();
  const out = { tuning: TUNE, testing: TEST, synthetic: true, worlds: {} };
  const wanted = process.argv.slice(2).map(Number);
  await Promise.all(Object.entries(WORLDS).filter((_, i) => !wanted.length || wanted.includes(i)).map(async ([name, world]) => {
    const tuned = await Promise.all(GRID.map((arg) => go({ kind: "rule", arg, set: TUNE, world })));
    const pick = (grid, rows) => grid[rows.map(score).reduce((m, v, i, a) => (v > a[m] ? i : m), 0)];
    const best = pick(GRID, tuned);
    const bestBuyer = pick(BUYER_GRID, await Promise.all(BUYER_GRID.map((arg) => go({ kind: "buyer", arg, set: TUNE, world }))));
    const test = { ...TEST, n: name === "base" ? TEST.n : 2500 };
    const kinds = {
      even: { kind: "even" }, "rule38": { kind: "rule", arg: { dollars: 38 } }, tunedRule: { kind: "rule", arg: best }, buyer: { kind: "buyer", arg: bestBuyer },
      ownData: { kind: "learn", past: 0 }, pooled: { kind: "learn", past: 1200 }, oracle: { kind: "oracle" },
    };
    if (name === "base") for (const n of [25, 50, 100, 300]) kinds[`pooled${n}`] = { kind: "learn", past: n };
    const rows = Object.fromEntries(await Promise.all(Object.entries(kinds).map(async ([k, v]) => [k, await go({ ...v, set: test, world })])));
    out.worlds[name] = {
      businesses: test.n,
      bestRule: { pauseAtTargets: best.dollars, orCostAboveTargets: best.times === Infinity ? null : best.times },
      bestBuyer: { pauseAtTargets: bestBuyer.dollars, orCostAboveTargets: bestBuyer.times === Infinity ? null : bestBuyer.times, shareOnLeader: bestBuyer.share },
      policies: Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, {
        score: score(r),
        pausedGoodShare: r.reduce((t, x) => t + x[1], 0) ? r.reduce((t, x) => t + x[2], 0) / r.reduce((t, x) => t + x[1], 0) : null,
        vsBuyer: versus(r, rows.buyer), vsOwnData: versus(r, rows.ownData), vsRule38: versus(r, rows.rule38), vsTunedRule: versus(r, rows.tunedRule),
      }])),
    };
  }));
  writeFileSync(new URL(`../results/sim-${wanted.join("-") || "all"}.json`, import.meta.url), JSON.stringify(out, null, 1));
  for (const [w, v] of Object.entries(out.worlds)) {
    console.log(`\n${w}  (n=${v.businesses}, best buyer: ${JSON.stringify(v.bestBuyer)})`);
    for (const [k, p] of Object.entries(v.policies))
      console.log(`  ${k.padEnd(10)} score ${p.score.toFixed(3)}  vs buyer ${p.vsBuyer.percent.toFixed(1)}% [${p.vsBuyer.low.toFixed(1)}, ${p.vsBuyer.high.toFixed(1)}]  vs own-data ${p.vsOwnData.percent.toFixed(1)}% [${p.vsOwnData.low.toFixed(1)}, ${p.vsOwnData.high.toFixed(1)}]  good ads among paused ${p.pausedGoodShare === null ? "-" : (100 * p.pausedGoodShare).toFixed(0) + "%"}`);
  }
  console.log(`\n${((Date.now() - started) / 1000).toFixed(1)}s`);
}
