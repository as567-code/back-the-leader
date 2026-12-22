// Joins the per-condition result files into docs/results.json and copies the engine to the site.
import { readdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
const dir = new URL("../results/", import.meta.url);
const read = (f) => JSON.parse(readFileSync(new URL(f, dir)));
const parts = readdirSync(dir).filter((f) => /^sim-[\d-]+\.json$/.test(f)).sort().map(read);
const worlds = Object.assign({}, ...parts.map((p) => p.worlds));
if (Object.keys(worlds).length !== 9) throw new Error(`expected 9 conditions, found ${Object.keys(worlds).length}`);
const out = { synthetic: true, tuning: parts[0].tuning, testing: parts[0].testing, realHeadlines: read("upworthy-spread.json"), worlds };
writeFileSync(new URL("../docs/results.json", import.meta.url), JSON.stringify(out, null, 1));
copyFileSync(new URL("../src/engine.mjs", import.meta.url), new URL("../docs/engine.mjs", import.meta.url));
for (const [w, v] of Object.entries(worlds)) {
  const f = (x) => `${x.percent >= 0 ? "+" : ""}${x.percent.toFixed(1)}% [${x.low.toFixed(1)}, ${x.high.toFixed(1)}]`;
  console.log(`${w.padEnd(38)} leader vs $38 ${f(v.policies.buyer.vsRule38).padEnd(24)} learned vs leader ${f(v.policies.pooled.vsBuyer)}`);
}
