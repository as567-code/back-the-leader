// pause-or-wait: when has an ad had a fair chance?
// Runs unchanged in Node and in the browser. No dependencies.
//
// Model: an ad brings in `rate` sign-ups per dollar. Sign-ups on `spend` dollars are
// Poisson(rate * spend). Rates differ between ads; that spread is a Gamma(shape, dollars)
// learned from other ads ("the prior"). After k sign-ups on s dollars, belief about this
// ad is Gamma(shape + k, dollars + s).

// ---------- random numbers ----------
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normal(r) {
  let u = 0;
  while (u === 0) u = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

// Marsaglia & Tsang (2000). Returns a draw with mean shape / perUnit.
export function gammaDraw(r, shape, perUnit) {
  if (shape < 1) {
    let u = 0;
    while (u === 0) u = r();
    return gammaDraw(r, shape + 1, perUnit) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = normal(r);
    const v = Math.pow(1 + c * x, 3);
    if (v <= 0) continue;
    let u = 0;
    while (u === 0) u = r();
    if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return (d * v) / perUnit;
  }
}

export function poissonDraw(r, mean) {
  if (mean <= 0) return 0;
  if (mean > 30) return poissonDraw(r, mean / 2) + poissonDraw(r, mean / 2);
  const limit = Math.exp(-mean);
  let k = 0;
  let p = r();
  while (p > limit) {
    k += 1;
    p *= r();
  }
  return k;
}

// ---------- special functions ----------
export function logGamma(x) {
  const g = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const z = x - 1;
  let a = 0.99999999999980993;
  for (let i = 0; i < 8; i++) a += g[i] / (z + i + 1);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

// P(X > x) for X ~ Gamma(shape, 1). Series below shape + 1, continued fraction above.
export function gammaTail(shape, x) {
  if (x <= 0) return 1;
  const front = Math.exp(-x + shape * Math.log(x) - logGamma(shape));
  if (x < shape + 1) {
    let term = 1 / shape;
    let sum = term;
    for (let n = 1; n < 1000; n++) {
      term *= x / (shape + n);
      sum += term;
      if (term < sum * 1e-14) break;
    }
    return Math.min(1, Math.max(0, 1 - front * sum));
  }
  let b = x + 1 - shape;
  let c = 1e300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - shape);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const step = d * c;
    h *= step;
    if (Math.abs(step - 1) < 1e-14) break;
  }
  return Math.min(1, Math.max(0, front * h));
}

// ---------- the decision ----------
// Chance the ad's true cost per sign-up is at or below `target`.
export function chanceGood({ signups, spend }, prior, target) {
  return gammaTail(prior.shape + signups, (prior.dollars + spend) / target);
}

// Chance a perfectly good ad (true cost per sign-up = `cost`) shows zero sign-ups by now.
export const chanceOfZero = (spend, cost) => Math.exp(-spend / cost);

export const expectedCost = ({ signups, spend }, prior) =>
  (prior.dollars + spend) / (prior.shape + signups);

// Dollars to spend with zero sign-ups before the chance of a good ad falls to `cutoff`.
export function waitUntil(prior, target, cutoff = 0.1) {
  const at = (spend) => chanceGood({ signups: 0, spend }, prior, target);
  if (at(0) <= cutoff) return 0;
  let hi = target;
  while (at(hi) > cutoff) hi *= 2;
  let lo = 0;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) > cutoff) lo = mid;
    else hi = mid;
  }
  return hi;
}

// ---------- learning the spread from other customers' ads ----------
// Maximum likelihood for the Gamma prior; the marginal of each ad is negative binomial.
export function fitPrior(ads) {
  const used = ads.filter((a) => a.spend > 0);
  const totalK = used.reduce((t, a) => t + a.signups, 0);
  const totalS = used.reduce((t, a) => t + a.spend, 0);
  if (used.length < 2 || totalK === 0) return null;
  const mean = totalK / totalS;
  const loss = ([logShape, logMean]) => {
    const shape = Math.exp(logShape);
    const dollars = shape / Math.exp(logMean);
    let ll = 0;
    for (const { signups: k, spend: s } of used) {
      ll += logGamma(shape + k) - logGamma(shape) + shape * Math.log(dollars / (dollars + s));
      if (k > 0) ll += k * Math.log(s / (dollars + s));
    }
    // Keeps the shape finite when there is too little data to see any spread.
    return -ll + 0.5 * Math.pow(logShape / 2, 2);
  };
  const [ls, lm] = nelderMead(loss, [Math.log(2), Math.log(mean)], 0.5);
  const shape = Math.exp(ls);
  return { shape, dollars: shape / Math.exp(lm), ads: used.length };
}

export function nelderMead(f, start, step, iterations = 220) {
  const n = start.length;
  let s = [start, ...start.map((_, i) => start.map((v, j) => (i === j ? v + step : v)))].map(
    (x) => ({ x, y: f(x) }),
  );
  for (let it = 0; it < iterations; it++) {
    s.sort((a, b) => a.y - b.y);
    if (Math.abs(s[n].y - s[0].y) < 1e-9) break;
    const centre = start.map((_, j) => s.slice(0, n).reduce((t, p) => t + p.x[j], 0) / n);
    const along = (t) => {
      const x = centre.map((c, j) => c + t * (s[n].x[j] - c));
      return { x, y: f(x) };
    };
    const reflected = along(-1);
    if (reflected.y < s[0].y) {
      const expanded = along(-2);
      s[n] = expanded.y < reflected.y ? expanded : reflected;
    } else if (reflected.y < s[n - 1].y) {
      s[n] = reflected;
    } else {
      const contracted = along(0.5);
      if (contracted.y < s[n].y) s[n] = contracted;
      else
        s = s.map((p, i) => {
          if (i === 0) return p;
          const x = p.x.map((v, j) => (v + s[0].x[j]) / 2);
          return { x, y: f(x) };
        });
    }
  }
  return s.sort((a, b) => a.y - b.y)[0].x;
}

// ---------- synthetic small businesses ----------
export const INDUSTRIES = [
  { name: "Gym", cost: 28, spread: 0.7 },
  { name: "Dentist", cost: 60, spread: 0.6 },
  { name: "Cafe", cost: 9, spread: 0.8 },
  { name: "Home repair", cost: 45, spread: 0.7 },
  { name: "Online shop", cost: 22, spread: 0.9 },
  { name: "Tutor", cost: 34, spread: 0.6 },
];

export const WORLD = { days: 30, slots: 4, newAds: 8, minBudget: 10, maxBudget: 50, bizSpread: 0.35, delay: 0, targetError: 0, adSpread: null, wear: 0 };

// Every policy meets the same business with the same queue of ads, in the same order.
export function makeBusiness(seed, world = WORLD) {
  const r = rng(seed);
  const industry = Math.floor(r() * INDUSTRIES.length);
  const { cost } = INDUSTRIES[industry];
  const spread = world.adSpread ?? INDUSTRIES[industry].spread;
  const base = (1 / cost) * Math.exp(world.bizSpread * normal(r));
  const total = world.slots + world.newAds;
  const rates = Array.from({ length: total }, () => base * Math.exp(spread * normal(r) - (spread * spread) / 2));
  const budget = Math.round(world.minBudget * Math.pow(world.maxBudget / world.minBudget, r()));
  // Owners guess what a sign-up should cost; `targetError` makes some of those guesses poor.
  const target = world.targetError > 0 ? cost * Math.exp(world.targetError * normal(r)) : cost;
  return { seed, industry, cost, target, budget, rates };
}

// Policies receive only what a real system would see: spend and reported sign-ups.
// step(view, r) returns { pause: [ids], split: Map(id -> dollars) }.
const evenSplit = (ads, budget) => new Map(ads.map((a) => [a.id, budget / ads.length]));

export const policies = {
  // Never pauses anything.
  even: () => ({ live, budget }) => ({ pause: [], split: evenSplit(live, budget) }),

  // "Pause at $X with nothing to show", or once cost per sign-up passes `times` x target.
  rule: ({ dollars, inTargets = false, times = Infinity }) => ({ live, budget, target, spare }) => {
    const limit = inTargets ? dollars * target : dollars;
    const bad = live
      .filter((a) => a.spend >= limit && (a.signups === 0 || a.spend / a.signups > times * target))
      .sort((a, b) => b.spend - a.spend)
      .slice(0, spare);
    const keep = live.filter((a) => !bad.includes(a));
    return { pause: bad.map((a) => a.id), split: evenSplit(keep, budget) };
  },

  // What a careful ad buyer does by hand: the pause rule above, plus `share` of the budget on
  // the ad with the lowest cost per sign-up so far, and the rest split evenly.
  buyer: ({ share, ...rule }) => {
    const pauseRule = policies.rule(rule);
    return (view) => {
      const { pause } = pauseRule(view);
      const keep = view.live.filter((a) => !pause.includes(a.id));
      const winners = keep.filter((a) => a.signups > 0);
      if (!winners.length) return { pause, split: keep.length ? evenSplit(keep, view.budget) : new Map() };
      const top = winners.reduce((m, a) => (a.spend / a.signups < m.spend / m.signups ? a : m));
      const split = evenSplit(keep, view.budget * (1 - share));
      split.set(top.id, split.get(top.id) + view.budget * share);
      return { pause, split };
    };
  },

  // Thompson sampling: spend follows the chance of being the best option, and "try a new ad"
  // is one of the options. `priorFor` says what is believed before an ad has any data.
  learn: ({ priorFor, chunks = 12 }) => ({ live, budget, target, industry, spare }, r) => {
    const prior = priorFor(industry, target);
    const split = new Map(live.map((a) => [a.id, 0]));
    let wantsNew = 0;
    for (let c = 0; c < chunks; c++) {
      let best = null;
      let top = spare > 0 ? gammaDraw(r, prior.shape, prior.dollars) : -1;
      for (const a of live) {
        const draw = gammaDraw(r, prior.shape + a.signups, prior.dollars + a.spend);
        if (draw > top) {
          top = draw;
          best = a;
        }
      }
      if (best) split.set(best.id, split.get(best.id) + budget / chunks);
      else wantsNew += 1;
    }
    const pause = [];
    if (wantsNew / chunks >= 0.25 && spare > 0) {
      const worst = [...live].sort((a, b) => expectedCost(b, prior) - expectedCost(a, prior))[0];
      pause.push(worst.id);
      split.delete(worst.id);
    }
    const spent = [...split.values()].reduce((t, v) => t + v, 0);
    if (spent <= 0) return { pause, split: new Map() };
    for (const [id, v] of split) split.set(id, (v / spent) * budget);
    return { pause, split };
  },

  // Knows every ad's true rate. Not possible in practice; shows the ceiling.
  oracle: () => ({ live, budget, truth, spare }) => {
    const best = live.reduce((m, a) => (truth(a.id) > truth(m.id) ? a : m));
    const worst = live.reduce((m, a) => (truth(a.id) < truth(m.id) ? a : m));
    return { pause: spare > 0 && worst !== best ? [worst.id] : [], split: new Map([[best.id, budget]]) };
  },
};

export function run(business, policy, world = WORLD, runSeed = 1) {
  const r = rng((business.seed * 2654435761 + runSeed) >>> 0);
  const { rates, budget, target, industry } = business;
  const ads = rates.slice(0, world.slots).map((_, id) => ({ id, spend: 0, signups: 0, real: 0 }));
  let next = world.slots;
  let live = [...ads];
  const pending = [];
  let killedGood = 0;
  let killed = 0;
  // With `wear`, an ad's rate halves once it has spent `wear` times the usual cost per sign-up.
  const rateNow = (id) => (world.wear > 0 ? rates[id] / (1 + (ads[id]?.spend ?? 0) / (world.wear * business.cost)) : rates[id]);
  const truth = rateNow;
  let expected = 0;
  for (let day = 0; day < world.days; day++) {
    for (const p of pending) if (p.day === day) ads[p.id].signups += p.n;
    const view = {
      day, budget, target, industry, truth,
      spare: rates.length - next,
      live: live.map(({ id, spend, signups }) => ({ id, spend, signups })),
    };
    const { pause, split } = policy(view, r);
    for (const id of pause) {
      killed += 1;
      if (rateNow(id) >= 1 / target) killedGood += 1;
      live = live.filter((a) => a.id !== id);
      const fresh = { id: next, spend: 0, signups: 0, real: 0 };
      next += 1;
      ads.push(fresh);
      live.push(fresh);
    }
    // If every running ad was paused at once, the day's budget goes to their replacements.
    const today = [...split.values()].some((v) => v > 0) ? split : evenSplit(live, budget);
    for (const [id, dollars] of today) {
      if (!(dollars > 0)) continue;
      const mean = rateNow(id) * dollars;
      expected += mean; // scored on the true average, so a lucky draw can't decide the winner
      const n = poissonDraw(r, mean);
      ads[id].spend += dollars;
      ads[id].real += n;
      const wait = world.delay > 0 ? Math.floor(-Math.log(1 - r()) * world.delay) : 0;
      if (wait === 0) ads[id].signups += n;
      else pending.push({ day: day + wait, id, n });
    }
  }
  return { expected, signups: ads.reduce((t, a) => t + a.real, 0), spend: budget * world.days, killed, killedGood, ads };
}

// What a platform would have on file: past customers' ads, spend and sign-ups.
export function history(count, seed0, world = WORLD) {
  const byIndustry = INDUSTRIES.map(() => []);
  for (let i = 0; i < count; i++) {
    const b = makeBusiness(seed0 + i, world);
    for (const a of run(b, policies.even(), { ...world, days: 14 }, 7).ads)
      byIndustry[b.industry].push({ spend: a.spend, signups: a.signups });
  }
  return byIndustry;
}

// Prior per industry, falling back to a vague guess centred on the target when data is thin.
export const vaguePrior = (target) => ({ shape: 0.5, dollars: 0.5 * target });
export function pooledPriors(count, seed0, world = WORLD) {
  const fits = history(count, seed0, world).map((ads) => (ads.length >= 8 ? fitPrior(ads) : null));
  return (industry, target) => fits[industry] ?? vaguePrior(target);
}
