# Back the leader

How should a small business split a few dollars a day between ads it knows almost nothing about?

**[Try it in the browser](https://as567-code.github.io/back-the-leader/)**

I set out to stop ad tools from pausing good ads too early. After $38 with no sign-ups, a good ad that
normally gets one per $25 still looks dead 22% of the time. It turned out that pausing is the small lever.
Moving each day's money to the current leader matters far more, and a simple rule captures nearly all of it.

## Results (simulated businesses)

| | Ads differ a lot | Ads differ as much as real headlines |
|---|---|---|
| Back the leader vs. pausing at $38 | +54.5% sign-ups (52.4 to 56.6) | +10.1% (9.3 to 10.8) |
| Back the leader vs. the best pause-only rule | +30.6% | +6.4% |
| Learned method vs. back the leader | +4.6% (3.4 to 5.9) | -1.3% (-2.1 to -0.5) |

Same money, same ads, 95% intervals in brackets. Seven more conditions are on the site. The "learned method"
is Thompson sampling with a starting belief fitted to ads from 1,200 past customers.

The second column is the one tied to real data: in 14,894 real headline tests from the
[Upworthy Research Archive](https://osf.io/jd64p/) (CC BY 4.0), click rates differed between versions with a
spread of 0.27 on a log scale, after removing sampling noise. Whole video ads may differ more. I don't know.

## The rule

1. Put about 90% of each day's budget on the ad with the lowest cost per sign-up so far.
2. Split the rest evenly.
3. Swap an ad out after half the usual cost of a sign-up with nothing to show, or above 1.5 times the target.
4. If ads wear out quickly, drop the leader's share to about half.

## What this doesn't show

- No real ad account was used. Businesses, budgets and sign-ups are simulated.
- Ad platforms' own auctions and learning periods are not modeled.
- New ads are assumed to be free to make, which favors swapping early.
- A single business's result can easily go the other way; the gain is an average.

## Rerun it

Needs Node 22 or later. No packages to install.

```bash
npm test
```

```bash
npm run simulate
```

The simulation tunes both simple rules on 1,000 businesses per condition, then scores every method on businesses
that were never used for tuning (6,000 in the main test, 2,500 in the others). Every method meets the same
businesses with the same ads in the same order.

To repeat the headline measurement, download the confirmatory CSV from the archive to `data-raw/upworthy.csv`
and run `python3 scripts/spread.py data-raw/upworthy.csv`. Tests from June 2013 to January 2014 are left out
because the archive's authors found faulty random assignment in that period.

Built with Claude Code. Independent project, not affiliated with any ad platform or company. MIT license.
