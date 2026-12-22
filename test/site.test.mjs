import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as E from "../src/engine.mjs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("the site runs the same engine the experiments used", () => {
  assert.equal(read("docs/engine.mjs"), read("src/engine.mjs"));
});

test("every number in the README matches the results file", () => {
  const { worlds, realHeadlines } = JSON.parse(read("docs/results.json"));
  const readme = read("README.md").replaceAll(",", "");
  const real = worlds["ads differ as much as real headlines"];
  assert.ok(real);
  for (const w of [worlds.base, real]) {
    const { buyer, pooled } = w.policies;
    for (const x of [buyer.vsRule38, buyer.vsTunedRule, pooled.vsBuyer]) {
      const text = `${x.percent >= 0 ? "+" : ""}${x.percent.toFixed(1)}%`;
      assert.ok(readme.includes(text), `README is missing ${text}`);
    }
    for (const x of [buyer.vsRule38, pooled.vsBuyer])
      assert.ok(readme.includes(`(${x.low.toFixed(1)} to ${x.high.toFixed(1)})`), `README is missing ${x.low.toFixed(1)} to ${x.high.toFixed(1)}`);
  }
  assert.ok(readme.includes(String(realHeadlines.tests)));
  assert.ok(readme.includes(String(realHeadlines.logSpread)));
});

test("the leader rule keeps the budget and favors the cheapest sign-ups", () => {
  const live = [
    { id: 0, spend: 20, signups: 2 },
    { id: 1, spend: 20, signups: 1 },
    { id: 2, spend: 5, signups: 0 },
  ];
  const { split, pause } = E.policies.buyer({ dollars: 0.5, inTargets: true, times: 1.5, share: 0.9 })({ live, budget: 30, target: 25, spare: 4 });
  assert.deepEqual(pause, []);
  assert.ok(Math.abs([...split.values()].reduce((t, v) => t + v, 0) - 30) < 1e-9);
  assert.ok(Math.abs(split.get(0) - 28) < 1e-9);
});
