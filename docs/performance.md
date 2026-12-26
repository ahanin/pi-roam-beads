# Large-store performance (prb-nvf.1)

Run from the repo root on a reserved Linux host with Node 26, GNU time, git, `bd`, the locked npm dependencies and a compatible Chromium. Use the same idle host, power settings, filesystem and binaries for both revisions. Keep project database and Git environment overrides unset. Use a clean checkout with no other work, including other benchmark runs. The scripts create temporary Git repositories and seed them with generated JSONL via `bd import -`; no export of project data is needed.

```sh
export CHROMIUM_BIN=/absolute/path/to/chrome-headless-shell
node test/perf/run.ts capture /tmp/before.json
# On the candidate checkout:
node test/perf/run.ts capture /tmp/after.json
node test/perf/run.ts compare /tmp/before.json /tmp/after.json
```

Capture runs serially, refuses to overwrite results, and records the environment, revision, raw observations and nearest-rank p50/p95. Five samples per cell (p95 = maximum, not an estimate of a production tail); one 20-second idle interval per freshness fixture. Capture alone is **not a pass**. Compare recomputes percentiles and exits nonzero on incomplete samples, different environments, absolute overruns or regressions. See `test/perf/budgets.ts` for every numeric ceiling. Both percentiles must also be within +25% for durations, +15% for peak RSS, and no growth for counts or bytes. `node --test test/perf.test.ts` exercises the CLI with a deliberate single-sample regression. The release gate must additionally verify the origin of the two captures and run the full correctness and freshness matrix (prb-nvf.6 and .7).

## What is measured

- `test/perf/reader.ts`: fresh Reader (not a flushed OS cache), immediate unchanged read, then an independent CLI title edit and a non-forced read that must see it. Times include subprocess launch and instrumentation; the observer counts every top-level array element across commands in each phase before truncation (including repeated issues across `ready`, `blocked` and `list`). This measures CLI enumeration, not internal Dolt scans. Commands and stdout bytes are measured at the execution environment. Edit bytes are the UTF-8 JSON size of the current changed-list RPC body, not transport framing. Adapt this observer to the actual response when adding deltas. Search must find one description-only match, the oldest closed issue on history. Each repetition runs in its own process after seeding. Reader RSS is its high-water mark including instrumentation; bd RSS is the largest GNU time peak among read commands in that repetition, not the database server or simultaneous total.
- `test/perf/browser.ts`: real Chromium and pane with a controlled, already decoded list reply in a disposable plugin. First usable row requires an enabled, hit-testable button. Input is a broad `i` filter through the narrowed marker and a paint opportunity. DOM rows are the larger of initial and filtered counts. The current parser caps the reply; a low row count alone cannot prove complete navigation.
- `test/perf/fresh.ts`: independent external CLI toggles an issue in and out of progress, racing a revision probe. `contendedWriteMs` includes the entire CLI write. `freshMs` starts at successful exit and ends when both the working row and section count agree in the independent Now pane, sampled every 40 ms. No refresh or local patch. A counting wrapper measures only Pi's idle commands.
- `test/perf/fixtures.ts`: 32 open controls, 5,200 open, 200 open plus 50,000 closed, a 1,500-node star, a 128-node chain, and 300 tasks with up to ten incoming prerequisites each. All timestamps, IDs and relations are deterministic.

## Exploratory results — not a controlled baseline

Production revision `05816cf`, Xeon E3-1245 v5 (8 logical CPUs), Linux x86-64, Node 26.15.1, embedded bd 1.4.2 (581c4b783), Chrome for Testing 159.0.8154.6, 1280×900. Runs overlapped on this shared machine. These early runs measured only cold `list` rows and cold stdout bytes; memory figures were cumulative across repetitions and included seeding except on history. The revised harness isolates repetitions and measures all phases. The initial freshness probe waited for both commands before checking the DOM; the final harness checks immediately after write success. Do not use these figures as regression denominators. Values rounded, p50/p95 or one value if equal.

| Metric | Small | Active | History | Wide | Deep | Dense |
|---|---:|---:|---:|---:|---:|---:|
| coldMs | 3489/4939 | 4533/5071 | 6186/12983 | 1692/1987 | 1117/1593 | 6158/7559 |
| coldCommands | 6 | 6 | 6 | 6 | 6 | 6 |
| listRows | 32 | 5200 | 50200 | 1500 | 128 | 300 |
| readBytes | 19476 | 2983840 | 16654840 | 1720466 | 147152 | 906987 |
| warmMs | 495/726 | 473/512 | 458/1240 | 259/445 | 172/269 | 617/852 |
| warmCommands | 1 | 1 | 1 | 1 | 1 | 1 |
| refreshMs | 2307/3100 | 4390/6838 | 5711/11383 | 1771/1969 | 1119/2233 | 5732/6306 |
| refreshCommands | 5 | 5 | 5 | 5 | 5 | 5 |
| editBytes | 10289 | 1603982 | 1704782 | 492475 | 41958 | 239988 |
| searchMs | 452/478 | 1162/1217 | 2813/7737 | 310/345 | 223/560 | 666/978 |
| readerKiB | 125436/127184 | 163736 | 330340/343108 | 141352/157264 | 125100/125868 | 128604 |
| bdKiB | 154252/158144 | 184348 | 592968 | 160768 | 147680/152580 | 169852 |
| firstRowMs | 34/133 | 2402/3173 | 136/161 | 33/35 | 29/123 | 168/256 |
| inputMs | 124/195 | 1543/2078 | 189/203 | 621/792 | 180/220 | 129/250 |
| domRows | 32 | 5000 | 200 | 1500 | 128 | 300 |
| idleCommands20s | 1 | 1 | — | — | — | — |
| contendedWriteMs | 946/1718 | 1414/1640 | — | — | — | — |
| freshMs | 13752/19175 | 18644/22255 | — | — | — | — |
