import * as E from "./engine.mjs";

const $ = (id) => document.getElementById(id);
const DAYS = E.WORLD.days;
const MANY = 400;
const LEADER = { dollars: 0.5, inTargets: true, times: 1.5, share: 0.9 };
let seed = 14; // a typical business: its result is close to the average at the default settings

const settings = () => ({ budget: +$("budget").value, cost: +$("cost").value, spread: +$("spread").value });

function business(s, { budget, cost, spread }) {
  const r = E.rng(s);
  const base = (1 / cost) * Math.exp(E.WORLD.bizSpread * E.normal(r));
  const rates = Array.from({ length: E.WORLD.slots + E.WORLD.newAds }, () =>
    base * Math.exp(spread * E.normal(r) - (spread * spread) / 2));
  return { seed: s, industry: 0, cost, target: cost, budget, rates };
}

// Wraps a policy so the page can draw what it did each day.
function watched(policy) {
  const days = [];
  return { days, policy: (view, r) => {
    const d = policy(view, r);
    days.push(new Map([...d.split].filter(([, v]) => v > 0)));
    return d;
  } };
}

function play(b) {
  return [E.policies.rule({ dollars: 38 }), E.policies.buyer(LEADER)].map((p) => {
    const w = watched(p);
    return { ...E.run(b, w.policy), days: w.days };
  });
}

function surface(canvas) {
  const scale = Math.min(3, window.devicePixelRatio || 1);
  const { width, height } = canvas.getBoundingClientRect();
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const c = canvas.getContext("2d");
  c.scale(scale, scale);
  c.clearRect(0, 0, width, height);
  return { c, width, height };
}

// Pale grey for ads far below the usual rate, deep teal for the best.
function shade(rate, cost) {
  const t = Math.max(0, Math.min(1, (Math.log2(rate * cost) + 1.5) / 3.2));
  const mix = (a, b) => Math.round(a + (b - a) * t);
  return `rgb(${mix(214, 0)},${mix(222, 92)},${mix(224, 102)})`;
}

function drawDays(canvas, result, b, upTo) {
  const { c, width, height } = surface(canvas);
  const w = width / DAYS;
  result.days.slice(0, upTo).forEach((split, day) => {
    const total = [...split.values()].reduce((t, v) => t + v, 0) || 1;
    let y = height;
    for (const [id, dollars] of [...split].sort((x, z) => x[0] - z[0])) {
      const h = (dollars / total) * height;
      c.fillStyle = shade(b.rates[id], b.cost);
      c.fillRect(day * w + 0.75, y - h + 0.75, w - 1.5, Math.max(0.5, h - 1.5));
      y -= h;
    }
  });
}

const many = (s) => Array.from({ length: MANY }, (_, i) => {
  const [x, y] = play(business(50_000 + i, s));
  return { a: x.expected, b: y.expected };
});

function verdict(s) {
  const rows = many(s);
  const mean = (f) => rows.reduce((t, r) => t + f(r), 0) / rows.length;
  const a = mean((r) => r.a);
  const gain = (100 * (mean((r) => r.b) - a)) / a;
  const m = mean((r) => r.b - r.a);
  const se = Math.sqrt(mean((r) => (r.b - r.a - m) ** 2) / rows.length);
  const wins = rows.filter((r) => r.b > r.a).length;
  $("verdict").textContent =
    `Across ${MANY} simulated businesses like this, backing the leader brought in ${Math.abs(gain).toFixed(0)}% ${gain >= 0 ? "more" : "fewer"} sign-ups for the same money.`;
  $("verdictNote").textContent =
    `95% interval: ${((100 * (m - 1.96 * se)) / a).toFixed(0)}% to ${((100 * (m + 1.96 * se)) / a).toFixed(0)}%. It came out ahead for ${wins} of ${MANY} and behind for the rest, so one business's result can easily go the other way.`;
  const { c, width, height } = surface($("hist"));
  const diffs = rows.map((r) => (100 * (r.b - r.a)) / r.a);
  const lo = -60, hi = 200, bins = 52;
  const counts = Array(bins).fill(0);
  for (const d of diffs) counts[Math.max(0, Math.min(bins - 1, Math.floor(((d - lo) / (hi - lo)) * bins)))] += 1;
  const top = Math.max(...counts);
  const base = height - 20;
  counts.forEach((n, i) => {
    const from = lo + ((hi - lo) * i) / bins;
    c.fillStyle = from >= 0 ? "#006d77" : "#b3541e";
    const h = (n / top) * (base - 4);
    c.fillRect((i * width) / bins + 0.5, base - h, width / bins - 1, h);
  });
  c.fillStyle = "#51666c";
  c.font = "13px 'Avenir Next', 'Segoe UI', sans-serif";
  for (const v of [-50, 0, 50, 100, 150]) {
    const x = ((v - lo) / (hi - lo)) * width;
    c.fillRect(x, base, 1, 4);
    c.textAlign = "center";
    c.fillText(v === 0 ? "same" : `${v > 0 ? "+" : ""}${v}%`, x, height - 2);
  }
}

let frame = 0;
function showRace(s, animate) {
  cancelAnimationFrame(frame);
  const b = business(seed, s);
  const [a, z] = play(b);
  const still = !animate || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const started = performance.now();
  const step = (now) => {
    const day = still ? DAYS : Math.min(DAYS, Math.floor((now - started) / 55) + 1);
    drawDays($("a"), a, b, day);
    drawDays($("b"), z, b, day);
    const done = day === DAYS;
    $("aNum").textContent = done ? `${a.expected.toFixed(1)} sign-ups on average` : `Day ${day}`;
    $("bNum").textContent = done ? `${z.expected.toFixed(1)} sign-ups on average` : `Day ${day}`;
    if (!done) frame = requestAnimationFrame(step);
  };
  step(started);
}

function labels(s) {
  $("budgetOut").textContent = `$${s.budget}`;
  $("costOut").textContent = `$${s.cost}`;
  const near = Math.abs(s.spread - 0.27) < 0.02;
  $("spreadOut").textContent = near ? "like real headlines" : s.spread < 0.35 ? "a little" : s.spread < 0.65 ? "quite a bit" : "a lot";
}

let timer = 0;
function update(animate = false) {
  const s = settings();
  labels(s);
  showRace(s, animate);
  clearTimeout(timer);
  timer = setTimeout(() => verdict(s), 120);
}

function luck() {
  const spend = Number($("lSpend").value);
  const cost = Number($("lCost").value);
  $("lOut").textContent = spend > 0 && cost > 0 ? `${(100 * E.chanceOfZero(spend, cost)).toFixed(0)}%` : "?";
}

for (const id of ["budget", "cost", "spread"]) $(id).addEventListener("input", () => update());
for (const id of ["lSpend", "lCost"]) $(id).addEventListener("input", luck);
$("fresh").addEventListener("click", () => { seed += 1; update(true); });
$("headline").addEventListener("click", () => { $("spread").value = 0.27; update(); });
let resize = 0;
addEventListener("resize", () => { clearTimeout(resize); resize = setTimeout(() => update(), 150); });

luck();
update(true);

const results = await (await fetch("results.json")).json();
$("tests").textContent = results.realHeadlines.tests.toLocaleString("en-US");
const NAMES = { base: "Main test: ads differ a lot" };
const cell = (x) => {
  const kind = x.low > 0 ? "up" : x.high < 0 ? "down" : "flat";
  const sign = x.percent >= 0 ? "+" : "\u2212";
  const td = document.createElement("td");
  const main = document.createElement("span");
  main.className = kind;
  main.textContent = kind === "flat" ? "No clear difference" : `${sign}${Math.abs(x.percent).toFixed(1)}%`;
  const range = document.createElement("small");
  range.textContent = `95% interval ${x.low.toFixed(1)}% to ${x.high.toFixed(1)}%`;
  td.append(main, range);
  return td;
};
for (const [name, w] of Object.entries(results.worlds)) {
  const tr = document.createElement("tr");
  if (name.includes("real headlines")) tr.className = "real";
  const th = document.createElement("th");
  th.scope = "row";
  th.textContent = NAMES[name] ?? name[0].toUpperCase() + name.slice(1);
  tr.append(th, cell(w.policies.buyer.vsRule38), cell(w.policies.buyer.vsTunedRule), cell(w.policies.pooled.vsBuyer));
  $("table").tBodies[0].append(tr);
}
$("tableNote").textContent =
  `Main test: ${results.worlds.base.businesses.toLocaleString("en-US")} businesses; other rows: 2,500 each. Backing the leader and the pause-only rule were each tuned per condition on 1,000 other businesses. The $38 rule was not tuned.`;
