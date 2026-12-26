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

- `test/perf/reader.ts`: fresh Reader (not a flushed OS cache), immediate unchanged read, then an independent CLI title edit and a non-forced read that must see it. Times include subprocess launch and instrumentation; the observer counts every top-level array element across commands in each phase before truncation (including repeated issues across `ready`, `blocked` and `list`). This measures CLI enumeration, not internal Dolt scans. Commands and stdout bytes are measured at the execution environment. Edit bytes are the UTF-8 JSON size of the RPC body a pane holding the previous version is sent (`answerOf` in `delta.ts`), not transport framing. The baseline below predates deltas and measured the whole list. Search must find one description-only match, the oldest closed issue on history, in the first page. Each repetition runs in its own process after seeding. Reader RSS is its high-water mark including instrumentation; bd RSS is the largest GNU time peak among read commands in that repetition, not the database server or simultaneous total.
- `test/perf/browser.ts`: real Chromium and pane with a controlled, already decoded list reply in a disposable plugin. First usable row requires an enabled, hit-testable button. Input is a broad `i` filter through the narrowed marker and a paint opportunity. DOM rows are the larger of initial and filtered counts. The current parser caps the reply; a low row count alone cannot prove complete navigation.
  Typing starts at once after the first row, while Pi Roam still loads its page: its warm-up of code colors, about 100 ms
  on the main thread, falls into some samples of every fixture, `small` too. With two quiet seconds before the letter
  (an uncommitted variant, December 26, 2026, a busy host) `inputMs` was 22-31 ms at p50 and 26-57 ms at p95.
- `test/perf/fresh.ts`: independent external CLI toggles an issue in and out of progress, racing a revision probe. `contendedWriteMs` includes the entire CLI write. `freshMs` starts at successful exit and ends when both the working row and section count agree in the independent Now pane, sampled every 40 ms. No refresh or local patch. A counting wrapper measures only Pi's idle commands.
- `test/perf/fixtures.ts`: 32 open controls, 5,200 open, 200 open plus 50,000 closed, a 1,500-node star, a 128-node chain, and 300 tasks with up to ten incoming prerequisites each. All timestamps, IDs and relations are deterministic. Since prb-nvf.3 a look reads no history and, of more than 125
active issues, one page with its standing, so on `active`, `history`, `wide`, `deep` and `dense` the read rows and bytes
are a page's; the browser measure still hands the pane every row of a fixture at once.

Where a fixture is larger than a page, `reader.ts` also reports, with no ceiling: what the read behind the first look and
behind one edit cost (`coldBackground*`, `editBackground*`: time, the 3 s wait for changes to settle with it, commands,
rows, bytes), and how long an edit of an issue outside the first page takes to be read (`outsideVisibleMs`: a title, which
`bd` dates; `outsideLabelVisibleMs`: a label, which it doesn't), the wait for a pane's signal left out.

## Freshness matrix (prb-nvf.7)

```sh
PI_ROAM_BROWSER_TESTS=1 node --import @earendil-works/pi-roam/v1/testing/register test/perf/matrix.ts
```

`test/perf/matrix.ts` runs real panes over real bd on the `small` and `active` fixtures and exits nonzero past a ceiling or
on a wrong view. No step refreshes a pane, and the pane that is watched made no edit. `FIXTURE`, `REPS` (5) and
`SCENARIOS` (`sight,idle,external,burst,pane,missed,agent`) narrow a run; a narrowed run judges only what it ran. Every wait
has a deadline.

A time starts when the writing bd command exits (coming into sight: when the page turns visible) and ends when the status
and the counts it affects are rendered. p50 and p95 are held to `freshMs`, writes to `contendedWriteMs`, and 20 quiet
seconds with three panes to `idleCommands20s`. A change whose signal was missed waits for a pane's next regular look, so
its ceiling is 20,000 ms. `paneFromPress` also holds the pane's own write; it is reported, not judged.

It covers: an external command line (status, close, reopen, create), writes back to back, three panes, edits in another
pane (claim, close, reopen, create), coming back into sight, a silenced signal, and an agent's command in a turn that goes
on. It does not cover a remote machine or a database a server keeps.

## Controlled baseline — b143f86

Accepted December 26, 2026. `test/perf/evidence/before.json` contains 682 raw observations and 138 metric groups, including machine and binary versions. `test/perf/evidence/before.txt` records the control run; `test/perf/evidence/quiet.py` is the exact Linux wrapper used, pinned to this revision. To reproduce for another commit, copy the wrapper to an empty temporary directory, change the pinned revision in the copy, then run it from the clean checkout root. It writes `before.json` beside the wrapper. Use only a capture whose wrapper exits zero and prints `Capture complete`.

Three consecutive 10-second preflight intervals each had to be at most 15% busy. During measurement, competing CPU averaged 4.57% (limit 15%) and peaked at 12.54% over 30 seconds (limit 25%). The monitor credits no benchmark CPU in intervals when descendant CPU counters decrease, and never credits more than total busy ticks.

**This is a valid baseline, not a passing release.** Comparing it against itself exits 1 on absolute limits, including 5,000 mounted rows and a full snapshot for a single edit. The active fixture still loses 200 issues to the old cap. History cold reads returned 50,400 rows across commands (50,200 list and 200 ready). Values below are rounded p50/p95, collapsed if equal.

| Metric | Small | Active | History | Wide | Deep | Dense |
|---|---:|---:|---:|---:|---:|---:|
| coldMs | 884/1648 | 1412/1558 | 3688/4218 | 1320/1618 | 950/961 | 1853/1892 |
| warmMs | 128/132 | 152/188 | 187/237 | 163/169 | 140/156 | 189/192 |
| refreshMs | 724/745 | 1260/1344 | 3394/3588 | 1184/1232 | 814/832 | 1680/1876 |
| searchMs | 127/128 | 296/348 | 1622/1732 | 227/228 | 145/150 | 231/312 |
| coldCommands | 6 | 6 | 6 | 6 | 6 | 6 |
| warmCommands | 1 | 1 | 1 | 1 | 1 | 1 |
| refreshCommands | 5 | 5 | 5 | 5 | 5 | 5 |
| coldRows | 64 | 10400 | 50400 | 3000 | 256 | 600 |
| refreshRows | 64 | 10400 | 50400 | 3000 | 256 | 600 |
| warmRows | 0 | 0 | 0 | 0 | 0 | 0 |
| searchRows | 1 | 1 | 1 | 1 | 1 | 1 |
| coldBytes | 19476 | 2983840 | 16654840 | 1720466 | 147152 | 906987 |
| refreshBytes | 19326 | 2983690 | 16654690 | 1720316 | 147002 | 906837 |
| warmBytes | 94 | 94 | 94 | 94 | 94 | 94 |
| searchBytes | 317 | 319 | 363 | 606 | 605 | 2597 |
| searchCommands | 1 | 1 | 1 | 1 | 1 | 1 |
| editBytes | 10289 | 1603982 | 1704782 | 492475 | 41958 | 239988 |
| readerKiB | 125628/126476 | 152292/153732 | 315048/316796 | 143044/143288 | 126160/126248 | 135436/136044 |
| bdKiB | 141368/144636 | 178560/180188 | 512044/558668 | 155024/159904 | 145660/149472 | 158320/159736 |
| firstRowMs | 74/91 | 1538/2687 | 69/76 | 79/94 | 72/76 | 106/165 |
| inputMs | 82/100 | 852/861 | 79/123 | 441/503 | 108/139 | 128/135 |
| domRows | 32 | 5000 | 200 | 1500 | 128 | 300 |
| freshMs | 16607/16685 | 16608/16694 | — | — | — | — |
| contendedWriteMs | 335/428 | 369/395 | — | — | — | — |
| idleCommands20s | 1 | 1 | — | — | — | — |
