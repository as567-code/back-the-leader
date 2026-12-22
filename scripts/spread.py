"""How different are real headlines for the same story? Estimates the between-arm spread of
click rate (in log terms) in the Upworthy archive, after removing sampling noise.
Usage: python3 -I scripts/spread.py data-raw/upworthy.csv"""
import csv, json, math, sys, collections
csv.field_size_limit(10**9)
tests = collections.defaultdict(dict)
skipped = 0
for r in csv.DictReader(open(sys.argv[1], newline="", encoding="utf-8")):
    # The archive's authors warn that random assignment was faulty in this window.
    if "2013-06-25" <= r["created_at"][:10] <= "2014-01-10":
        skipped += 1
        continue
    n, k = int(r["impressions"]), int(r["clicks"])
    if n >= 1000 and k >= 5:
        # Same headline with a different image counts as a different arm.
        tests[r["clickability_test_id"]][(r["headline"], r["eyecatcher_id"])] = (n, k)
num = den = 0
arms = used = 0
gaps = []
for t in tests.values():
    if len(t) < 2:
        continue
    used += 1
    arms += len(t)
    logs = [math.log(k / n) for n, k in t.values()]
    noise = [1 / k - 1 / n for n, k in t.values()]  # variance of a log rate (delta method)
    m = sum(logs) / len(logs)
    num += sum((x - m) ** 2 for x in logs) - (len(logs) - 1) * sum(noise) / len(noise)
    den += len(logs) - 1
    gaps.append(math.exp(max(logs) - min(logs)))
sd = math.sqrt(max(0, num / den))
gaps.sort()
out = {"source": "Upworthy Research Archive, confirmatory set, CC BY 4.0", "tests": used, "arms": arms,
       "rowsSkippedFaultyRandomisation": skipped, "logSpread": round(sd, 3), "medianBestOverWorst": round(gaps[len(gaps) // 2], 2)}
print(json.dumps(out, indent=1))
json.dump(out, open("results/upworthy-spread.json", "w"), indent=1)
