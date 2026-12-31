# LineageLab

**[Live interactive demo](https://bsse23-060.github.io/lineagelab/)** · [GitHub repository](https://github.com/bsse23-060/lineagelab/)

**An interactive CSV-to-mart data engineering workbench.** Explore how data quality contracts, deterministic transformations and cardinality guards affect a small retail order mart. Everything runs locally in the browser; the CLI shares the same engine and sample datasets.

![LineageLab desktop interface](docs/screenshot-desktop.png)

## Live demo
Serve this repository root on any static web server (including GitHub Pages). No build step, external services, credentials or runtime packages required.

```sh
npm run demo
# open http://localhost:4173
```

The desktop layout combines a configuration sidebar, clickable pipeline lineage, row preview, profile inspector and quality metrics. On mobile it stacks for narrow screens. Upload matching CSVs or load the included synthetic sample; adjust transforms and click **Run pipeline**.

## Experiment: trace and challenge the join

The included sample has 16 order records and 7 customer records, with intentional invalid dates, missing quantities, duplicate keys, noncanonical statuses and an unmatched foreign key. The default pipeline produces:

| Metric | Observed |
| --- | ---: |
| Raw orders | 16 |
| Raw customers | 7 |
| Validated orders after transformations | 11 |
| Validated customers | 5 |
| Quarantined records across both tables | 7 |
| Order mart records | 11 |
| Unmatched orders preserved by left join | 1 |
| Projected join expansion | 1.00× |

Open **Row lineage** and filter for C-999 to see the unmatched mart record and its original order record number. Each output row maps to its order record and, if matched, its exact customer record; fanout produces separate mappings instead of losing provenance. The JSON report (schema version 2) includes these mappings for every output row. Record numbers are one-based logical CSV records after the header, not physical line numbers; quoted newlines do not advance the record number. The quarantine inspector identifies both rejected source records and the retained record when deduplication removes a duplicate.

Try disabling **Deduplicate keys** while the cardinality guard is enabled: the join blocks when the cleaned customer key has duplicates. Disable the guard to see explicit many-to-many fanout (the report records projected expansion and colliding keys). The guard is intentional because an order-to-customer mart should be many-to-one. A hard projected-row limit also prevents accidental huge materialization.

## Data contracts

CSV input is UTF-8, with a unique nonempty header and a consistent number of fields. Quoted fields, quoted newlines, escaped quotes, LF/CRLF and a UTF-8 BOM are supported. Empty physical lines are ignored, but explicit empty fields such as a comma-delimited all-null record are kept and can be quarantined.

| Orders | Contract |
| --- | --- |
| order_id | Required nonblank identifier |
| customer_id | Required nonblank identifier |
| order_date | ISO calendar date YYYY-MM-DD, checked for real dates |
| quantity | Positive safe integer |
| unit_price | Nonnegative finite decimal number |
| status | paid, pending or cancelled (lowercased by default) |

Customers must contain required nonblank customer_id, customer_name and region. Additional input fields appear in the source profiles and preview but aren't published in the mart. Duplicate entity keys are first-record-wins after validation, preserving input order. Turn off dedupe to inspect duplicates. A missing source column stops the pipeline with a visible error.

## Architecture

```mermaid
flowchart LR
  O[Orders CSV] --> OC[Trim / validate / dedupe]
  C[Customers CSV] --> CC[Trim / validate / dedupe]
  OC --> J[Many-to-one left join guard]
  CC --> J
  J --> M[Order mart]
  OC --> Q[Quarantine report]
  CC --> Q
  M --> P[Column lineage and data export]
```

- **src/pipeline.mjs**: pure functions for CSV parsing, profiling, constraints, normalization, deterministic deduplication, indexed left join, column and row lineage and serialization. The customer-key index makes matching linear in source rows plus output cardinality. The profile records per-field empties, distinct counts, inferred types, contract violations and numeric ranges.
- **src/app.mjs**, **index.html**, **style.css**: zero-runtime-dependency static frontend. Data inserted via text nodes, not raw HTML. Each step holds its own immutable snapshot and profile with explicit dependency IDs.
- **scripts/report.mjs**: Node CLI reproducing the default browser pipeline.
- **scripts/serve.mjs**: allowlisted local server bound to loopback.
- **tests/**: Node unit tests and headless Chromium browser smoke suite. Browser tests cover profile, lineage, filtering, quarantine, fanout guard, downloads, malformed upload, responsive layout and console errors.

## Run the CLI and verify

Requires Node.js 22+ (tested with Node 24). By default, write the included sample report and CSV.

```sh
npm test
npm run report
node scripts/report.mjs data/orders.csv data/customers.csv result.json mart.csv
```

Optional browser tests (Python 3.12, Playwright):

```sh
pip install playwright==1.62.0
python -m playwright install --with-deps --only-shell chromium
python tests/browser_smoke.py
```

Set `CHROMIUM_PATH` to an installed Chromium/Chrome binary if needed. Set `CAPTURE=1` to refresh the desktop and mobile screenshots. CI runs both test suites.

## Limitations and privacy

This is a bounded, illustrative, in-memory pipeline, not a production warehouse or generic no-code ETL builder. Inputs are capped at 10,000 records and 64 columns per CSV, 2 MB per browser upload, and 50,000 projected joined rows; preview and quarantine views show up to 100 results, while downloads include all results. Dates use strict ISO calendar dates; currency totals are calculated using decimal half-up rounding to integer cents before conversion to a display number. Totals are null for invalid inputs, prices with more than 128 normalized significant digits, values beyond the safe-cent range, or totals that cannot serialize to the exact rounded decimal amount. The mart inspector warns when any totals are unavailable instead of silently rounding them again. No exchange rates, time zones, real financial data, persistence, orchestration service, access control or distributed compute. Identifiers are case-sensitive and inferred numeric columns don't automatically cast source cells. Contract checks and join cardinality are separate; disabling transforms intentionally permits invalid records.

Uploaded data stays in page memory, with no API calls. Use synthetic or authorized files only; downloaded reports may contain input key values. Mart CSV exports neutralize formula-like strings before spreadsheet use. Samples are entirely invented.

Built as an AI-assisted portfolio project, with generated implementation and synthetic fixtures, independently executed tests and documented limitations. UI draws inspiration from visual ETL and data-preparation workbenches but uses its own visual identity.

### Professional practice: tests, not just transformations
The [dbt data-test reference](https://docs.getdbt.com/docs/build/data-tests) provides a useful professional parallel: not_null, unique, accepted_values and relationships tests correspond broadly to required fields, entity-key uniqueness, supported categories and referential integrity. Here, the relationship check is explicitly diagnostic: an unmatched order is preserved by the left join rather than treated as a fatal condition. The interface labels unapplied configuration edits and disables export until a new run; source loading is serialized, preventing overlapping file/sample requests from mixing inputs. The walkthrough in the app demonstrates both lineage and the fanout guard.

QA boundary: the CLI rejects output paths that alias an input or the other output, including resolved symlink and existing hardlink aliases. Input files are limited to 2 MiB before reading. On a blocked join no new mart is written; the report/exit status indicate the failure and any previous mart is intentionally preserved, not treated as current. CSV mitigation covers leading control characters and compatibility-width formula prefixes; consult [OWASP CSV Injection](https://community.owasp.org/attacks/CSV_Injection). Spreadsheet application behavior varies, especially after re-saving, so import untrusted CSV with formula evaluation disabled rather than treating any escaping strategy as an absolute safety guarantee.


Browser imports are transactional: malformed CSV or files missing required columns are rejected without discarding the previous input or its valid results. Correct the file and upload again.

Quarantine triage: filter by source stage and search record numbers, record keys or rejection reasons. Export all matching records as spreadsheet-safe CSV (including the retained source record for duplicates), beyond the 100-row preview cap. Export remains disabled when settings are stale or no records match.
