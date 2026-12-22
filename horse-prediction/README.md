# Horse Race Analysis

Local analysis app for India, Australia, South Africa and the United Kingdom.

This is a new project. It does not recreate the earlier static racing guide.

## Run

```bash
cd /home/ubuntu/HorsePrediction
npm install
npm start
```

Open http://127.0.0.1:8787

Optional backend keys (never exposed to the browser) are listed in `.env.example`.

## What this build includes

Country selection, date (defaults to today in India), meetings, race navigation, racecard, selections, individual timings, head-to-head, trackwork, class and weight, jockey and trainer, collateral form, pedigree, results, comparison, configurable scoring, and stored pre-race snapshots with later accuracy.

## Data rules

Only authorized sources are queried. If a record cannot be retrieved, the UI shows **Data unavailable**. Horses, times, odds and statistics are never invented.

- India: IndiaRace.com public racecards, results, previous runs, trackwork and selections, with the published crawl delay.
- Australia: Racing Queensland Open Data web services. Racing Australia, Racing.com and Punters are not scraped.
- United Kingdom: The Racing API adapter is wired. Without backend credentials, meetings show Data unavailable. Racing Post, Sporting Life, At The Races and BHA pages are not scraped.
- South Africa: licensed API adapter is wired. Without credentials, meetings show Data unavailable. 4Racing, Gold Circle login APIs, Sporting Post and NHRA pages are not scraped.

Country class systems stay separate.

## Features that are not in this project

The brief asked to preserve existing calculators, race logs, and profit/loss history. Those features are not in this project and were not invented.

## Disclaimer

Scores and selections are analytical estimates, not guaranteed results and not betting advice. Missing data is omitted from scores rather than penalised. Calibrated win probabilities are not shown.
