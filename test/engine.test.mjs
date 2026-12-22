import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/engine.mjs";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} got ${a}, expected ${b} ± ${tol}`);

test("gammaTail matches closed forms", () => {
  // Shape 1 is exponential; integer shapes have a finite Poisson sum.
  for (const x of [0.1, 1, 2, 5, 12]) near(E.gammaTail(1, x), Math.exp(-x), 1e-12);
  for (const x of [0.5, 3, 4.1, 9]) near(E.gammaTail(3, x), Math.exp(-x) * (1 + x + (x * x) / 2), 1e-12);
  near(E.gammaTail(0.5, 1), 0.15729920705028513, 1e-10, "erfc(1)");
});

test("logGamma matches factorials", () => {
  let f = 0;
  for (let n = 1; n < 20; n++) {
    near(E.logGamma(n + 1), (f += Math.log(n)), 1e-9);
  }
});

test("random draws have the right mean and spread", () => {
  const r = E.rng(5);
  const n = 40000;
  const stats = (draw) => {
    let s = 0;
    let q = 0;
    for (let i = 0; i < n; i++) {
      const x = draw();
      s += x;
      q += x * x;
    }
    return [s / n, q / n - (s / n) ** 2];
  };
  const [gm, gv] = stats(() => E.gammaDraw(r, 2.5, 5));
  near(gm, 0.5, 0.01);
  near(gv, 0.1, 0.006);
  const [sm] = stats(() => E.gammaDraw(r, 0.4, 2));
  near(sm, 0.2, 0.01);
  const [pm, pv] = stats(() => E.poissonDraw(r, 4));
  near(pm, 4, 0.06);
  near(pv, 4, 0.15);
  const [bm] = stats(() => E.poissonDraw(r, 75));
  near(bm, 75, 0.3);
});

test("a good $25 ad shows nothing after $38 about 22% of the time", () => {
  near(E.chanceOfZero(38, 25), 0.2187, 0.0001);
  const r = E.rng(11);
  let zero = 0;
  for (let i = 0; i < 40000; i++) if (E.poissonDraw(r, 38 / 25) === 0) zero += 1;
  near(zero / 40000, 0.2187, 0.008, "simulated");
});

test("chanceGood agrees with brute-force Bayes", () => {
  const prior = { shape: 2, dollars: 60 };
  const seen = { signups: 1, spend: 45 };
  const r = E.rng(3);
  let match = 0;
  let good = 0;
  for (let i = 0; i < 400000; i++) {
    const rate = E.gammaDraw(r, prior.shape, prior.dollars);
    if (E.poissonDraw(r, rate * seen.spend) !== seen.signups) continue;
    match += 1;
    if (rate >= 1 / 30) good += 1;
  }
  near(E.chanceGood(seen, prior, 30), good / match, 0.006);
});

test("more spend without sign-ups lowers the chance; a sign-up raises it", () => {
  const p = { shape: 1.5, dollars: 40 };
  const c = (signups, spend) => E.chanceGood({ signups, spend }, p, 30);
  assert.ok(c(0, 20) > c(0, 40) && c(0, 40) > c(0, 80));
  assert.ok(c(1, 40) > c(0, 40));
});

test("waitUntil lands on the cutoff", () => {
  const p = { shape: 2, dollars: 60 };
  const s = E.waitUntil(p, 30, 0.1);
  near(E.chanceGood({ signups: 0, spend: s }, p, 30), 0.1, 1e-9);
  assert.equal(E.waitUntil({ shape: 1, dollars: 3000 }, 30, 0.1), 0);
});

test("fitPrior recovers a known spread", () => {
  const r = E.rng(21);
  const ads = Array.from({ length: 6000 }, () => {
    const rate = E.gammaDraw(r, 2, 60);
    const spend = 20 + 100 * r();
    return { spend, signups: E.poissonDraw(r, rate * spend) };
  });
  const fit = E.fitPrior(ads);
  near(fit.shape, 2, 0.2);
  near(fit.dollars / fit.shape, 30, 1);
  assert.equal(E.fitPrior([{ spend: 5, signups: 0 }]), null);
});

test("every policy spends exactly the budget and never sees the truth", () => {
  const priorFor = E.pooledPriors(60, 9000);
  const all = {
    even: E.policies.even(),
    rule: E.policies.rule({ dollars: 38 }),
    learn: E.policies.learn({ priorFor }),
    oracle: E.policies.oracle(),
  };
  for (let seed = 1; seed <= 40; seed++) {
    const b = E.makeBusiness(seed);
    for (const [name, p] of Object.entries(all)) {
      const guarded = name === "oracle" ? p : (v, r) => p({ ...v, truth: () => assert.fail("peeked") }, r);
      const out = E.run(b, guarded);
      near(out.ads.reduce((t, a) => t + a.spend, 0), b.budget * E.WORLD.days, 1e-6, name);
      assert.ok(out.ads.length <= E.WORLD.slots + E.WORLD.newAds);
    }
  }
});

test("runs repeat exactly, and the oracle is a real ceiling on average", () => {
  const b = E.makeBusiness(77);
  const p = E.policies.learn({ priorFor: (_, t) => E.vaguePrior(t) });
  assert.deepEqual(E.run(b, p), E.run(b, p));
  let o = 0;
  let e = 0;
  let l = 0;
  for (let s = 1; s <= 300; s++) {
    const biz = E.makeBusiness(s);
    o += E.run(biz, E.policies.oracle()).expected;
    e += E.run(biz, E.policies.even()).expected;
    l += E.run(biz, p).expected;
  }
  assert.ok(o > l && o > e, `oracle ${o}, learn ${l}, even ${e}`);
});

test("late sign-ups are hidden from the policy until they arrive", () => {
  const world = { ...E.WORLD, delay: 1000 };
  const out = E.run(E.makeBusiness(5), E.policies.even(), world);
  assert.ok(out.signups > 0);
  assert.ok(out.ads.reduce((t, a) => t + a.signups, 0) < out.signups);
});
