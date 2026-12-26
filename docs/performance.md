# Large-store performance: the release gate

No merge and no closing of the epic without a passing gate (prb-nvf, prb-nvf.6). **The full gate is a manual run on a quiet host.** CI
does not run it: the image has no `bd` and no browser, and its timings would say nothing. A green CI check is not a pass.

## Run the gate

From the root of a clean checkout of the candidate:

```sh
CHROMIUM_BIN=/absolute/path/to/chrome-headless-shell npm run perf:gate
```

Exit code 0 and `Performance budgets passed` is a pass; anything else is not. It takes about 20 minutes on the baseline's
machine, once the host is quiet: the runs logged at 6c8ce39 add up to 18, and the `epics` fixture came after them.

It needs the baseline's machine and versions (Linux, Node, `bd`, Chromium, all in `test/perf/evidence/before.json`; checked
first), GNU time as `/usr/bin/time`, git, the locked npm dependencies, and no variable that points `bd` or git at another
database or repository. Nothing else may run on the host meanwhile, other tests and agents included. All stores are
temporary and generated; no project's data is read.

1. **A quiet host.** Three intervals of 10 seconds in a row at most 15% busy, or it gives up after an hour
   (`test/perf/quiet.ts`). While it measures, all other work may take at most 15% of the CPU on average and 25% over any 30
   seconds. Past that the capture is inconclusive, which fails; wait and run it again.
2. **Capture.** Every part, one after another, five repetitions each: `reader` on each fixture, `browser`, `fresh`, and the
   freshness `matrix` on `small` and `active`. The record has the revision, the environment, the host's load, the parts that
   failed and every observation. It is kept, whatever the outcome, as `beads-perf-<revision>.json` in the temporary folder,
   or in the file named after `npm run perf:gate --`. An existing file is never overwritten.
3. **Compare** with the baseline, on the percentiles worked out again from the observations. It prints a table and every
   reason to fail: an observation missing, invalid or too many, a part that was skipped or failed, another environment, a
   host that wasn't quiet, a value over its absolute budget, or one over what the baseline allows: +25% for times, +15% for
   memory, nothing for counts and bytes.

What the baseline was taken without (the matrix and the `epics` fixture) is held to its absolute budgets only, and listed
as `No baseline, held to the absolute budgets only`. The baseline may lack nothing else. All budgets are in
`test/perf/budgets.ts`.

**Agreed exceptions** (owner's decision, December 26): the plugin wraps `bd`, so where `bd` alone takes the time a measure only
may not get worse than the baseline, and a near miss is an issue instead of more tuning. Each is named in `exceptions` in
`test/perf/budgets.ts` with its reason, and every comparison prints them.

The steps alone, and parts of a capture to try something (`reader:epics`, `matrix:small`, ...); one that isn't whole never
passes:

```sh
node test/perf/run.ts capture /tmp/after.json [PART...]
node test/perf/run.ts compare test/perf/evidence/before.json /tmp/after.json
node test/perf/run.ts table test/perf/evidence/before.json /tmp/after.json
```

### What CI runs

`npm run perf:rules` (`test/perf.test.ts`, in `npm test` too): that the gate exits nonzero on each of the reasons above,
deliberate regressions included, and the one budget that is the same on every host, the bytes one edit sends a pane
(`editBytes`), over every fixture. Commands, rows, times, memory, views and freshness are judged by the manual run alone.

## What is measured

- `test/perf/reader.ts`: fresh Reader (not a flushed OS cache), immediate unchanged read, then an independent CLI title edit and a non-forced read that must see it. Times include subprocess launch and instrumentation; the observer counts every top-level array element across commands in each phase before truncation (including repeated issues across `ready`, `blocked` and `list`). This measures CLI enumeration, not internal Dolt scans. Commands and stdout bytes are measured at the execution environment. Edit bytes are the UTF-8 JSON size of the RPC body a pane holding the previous version is sent (`answerOf` in `delta.ts`), not transport framing. The baseline below predates deltas and measured the whole list. Search must find one description-only match, the oldest closed issue on history, in the first page. Each repetition runs in its own process after seeding. Reader RSS is its high-water mark including instrumentation; bd RSS is the largest GNU time peak among read commands in that repetition, not the database server or simultaneous total.
- `test/perf/browser.ts`: real Chromium and pane with a controlled, already decoded list reply in a disposable plugin. First usable row requires an enabled, hit-testable button. Input is a broad `i` filter through the narrowed marker and a paint opportunity. DOM rows are the larger of initial and filtered counts. A low row count alone cannot prove complete navigation.
  Typing starts at once after the first row, while Pi Roam still loads its page: its warm-up of code colors, about 100 ms
  on the main thread, falls into some samples of every fixture, `small` too. With two quiet seconds before the letter
  (an uncommitted variant, December 26, 2026, a busy host) `inputMs` was 22-31 ms at p50 and 26-57 ms at p95.
- `test/perf/fresh.ts`: independent external CLI toggles an issue in and out of progress, racing a revision probe. `contendedWriteMs` includes the entire CLI write. `freshMs` starts at successful exit and ends when both the working row and section count agree in the independent Now pane, sampled every 40 ms. No refresh or local patch. A counting wrapper measures only Pi's idle commands.
- `test/perf/fixtures.ts`: 32 open controls, 5,200 open, 200 open plus 50,000 closed, a 1,500-node star, a 128-node chain, and 300 tasks with up to ten incoming prerequisites each. `epics`: 60 groups of 20, each 14 open and 3 closed tasks in an open epic, below two levels of closed epics; every closed level past the first costs a read one more command. All timestamps, IDs and relations are deterministic. Since prb-nvf.3 a look reads all that isn't done and no other history;
the browser measure hands the pane every row of a fixture at once.

`coldRows`, `refreshRows`, `coldBytes` and `refreshBytes` are measured and shown but have no ceiling (owner's decision,
prb-nvf.3): a look reads the whole active set, and bd's time hardly depends on the rows asked for (5,200 active: a limit of
125 took 0.36 s, of 1,000 0.39 s, no limit 0.42 s and 1.5 MB). Every other budget stands.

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
its ceiling is 20,000 ms. **That ceiling was chosen by the implementer** (prb-nvf.7: the 15 s between looks and the ordinary
5 s), not agreed on before measuring as the others were. `paneFromPress` also holds the pane's own write; it is reported, not judged.

It covers: an external command line (status, close, reopen, create), writes back to back, three panes, edits in another
pane (claim, close, reopen, create), coming back into sight, a silenced signal, and an agent's command in a turn that goes
on. It does not cover a remote machine or a database a server keeps.

## Controlled baseline — b143f86

Accepted December 26, 2026. `test/perf/evidence/before.json` contains 682 raw observations and 138 metric groups, including machine and binary versions. `test/perf/evidence/before.txt` records the control run; `test/perf/evidence/quiet.py` is the exact wrapper used then, pinned to that revision, kept as evidence only: `test/perf/quiet.ts` replaces it.

Three consecutive 10-second preflight intervals each had to be at most 15% busy. During measurement, competing CPU averaged 4.57% (limit 15%) and peaked at 12.54% over 30 seconds (limit 25%). The monitor credits no benchmark CPU in intervals when descendant CPU counters decrease, and never credits more than total busy ticks.

**This is a valid baseline, not a passing release.** Comparing it against itself exits 1 on absolute limits, including 5,000 mounted rows and a full snapshot for a single edit. The active fixture still loses 200 issues to the old cap. History cold reads returned 50,400 rows across commands (50,200 list and 200 ready).

## Before and after

Rounded p50/p95, one value where both are the same. `none`: not measured then; `—`: not measured on that fixture.

After is the final capture of 086d50d on December 26, 2026 (`test/perf/evidence/after-086d50d.json`, host quiet: other work
took 2.6% of the CPU on average, 9.7% at its peak). **The gate failed**, with these misses:

| Miss | Measured | Limit | |
| --- | ---: | ---: | --- |
| `matrix.burstAfter` p50, small and active; p95, active | 3483, 4624; 5003 | 2000; 5000 | looks waited in line behind other reads: fixed in cb60d22 |
| `matrix` `threePanes`, `paneClaim`, `agentMidTurn` p50, active | 2090, 2505, 2889 | 2000 | the same |
| `small.inputMs` p95 | 185 | 100 | one of five samples, with another at 125; Pi Roam still loads its page |
| `history.bdKiB` p50 | 404148 | 393216 | bd's own memory; 512044 before |
| `history.firstRowMs` | 139/146 | 87/95, 25% over the baseline | slower than before (69/76), within the budget of 250/500 |
| `active.searchMs` p95 | 763 | 435, 25% over the baseline | one of five samples, the others about 300 |
| `wide.warmMs`, `deep.warmMs` p95 | 211.6, 295 | 211.6, 195, 25% over the baseline | within the budget of 800 |

The matrix ran again on cb60d22, not the rest (`test/perf/evidence/matrix-cb60d22-*.txt`; that host wasn't checked for other
work): `small` passes, and on `active` only `burst` p50 misses, 2311 against 2000. There `burstAfter` is 1556/1782, `threePanes`
1612/1878, `paneClaim` 1510/1984 and `agentMidTurn` 1560/2135. The table shows 086d50d.

`editBytes` before is the whole list, all that a pane could be sent then.

| Metric | small | active | history | wide | deep | dense | epics |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| coldMs | 884/1648 → 846/873 | 1412/1558 → 1164/1248 | 3688/4218 → 1724/1799 | 1320/1618 → 1207/1411 | 950/961 → 918/1056 | 1853/1892 → 1740/1802 | none → 1709/2045 |
| warmMs | 128/132 → 132/133 | 152/188 → 147/148 | 187/237 → 220/223 | 163/169 → 166/212 | 140/156 → 143/295 | 189/192 → 186/198 | none → 175/201 |
| refreshMs | 724/745 → 596/608 | 1260/1344 → 915/1136 | 3394/3588 → 1329/1366 | 1184/1232 → 888/894 | 814/832 → 645/733 | 1680/1876 → 1429/2030 | none → 1088/1254 |
| searchMs | 127/128 → 136/139 | 296/348 → 297/763 | 1622/1732 → 1637/1712 | 227/228 → 228/237 | 145/150 → 144/151 | 231/312 → 227/242 | none → 218/223 |
| coldCommands | 6 → 6 | 6 → 6 | 6 → 6 | 6 → 6 | 6 → 6 | 6 → 6 | none → 8 |
| warmCommands | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | none → 1 |
| refreshCommands | 5 → 4 | 5 → 4 | 5 → 4 | 5 → 4 | 5 → 4 | 5 → 4 | none → 5 |
| warmRows | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | 0 → 0 | none → 0 |
| searchRows | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | none → 1 |
| warmBytes | 94 → 94 | 94 → 94 | 94 → 94 | 94 → 94 | 94 → 94 | 94 → 94 | none → 94 |
| searchBytes | 317 → 317 | 319 → 319 | 363 → 363 | 606 → 606 | 605 → 605 | 2597 → 2597 | none → 362 |
| searchCommands | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | 1 → 1 | none → 1 |
| editBytes | 10289 → 472 | 1603982 → 472 | 1704782 → 472 | 492475 → 472 | 41958 → 472 | 239988 → 472 | none → 480 |
| readerKiB | 125628/126476 → 126252/126912 | 152292/153732 → 149012/149780 | 315048/316796 → 126600/127424 | 143044/143288 → 140688/141732 | 126160/126248 → 126504/127240 | 135436/136044 → 140104/140320 | none → 139956/140196 |
| bdKiB | 141368/144636 → 140676/144348 | 178560/180188 → 177388/178764 | 512044/558668 → 404148/407804 | 155024/159904 → 155372/157588 | 145660/149472 → 143856/144308 | 158320/159736 → 157696/160828 | none → 145532/146980 |
| firstRowMs | 74/91 → 83/92 | 1538/2687 → 37/76 | 69/76 → 139/146 | 79/94 → 84/92 | 72/76 → 74/83 | 106/165 → 83/93 | none → 37/87 |
| inputMs | 82/100 → 51/185 | 852/861 → 50/79 | 79/123 → 30/39 | 441/503 → 51/60 | 108/139 → 57/76 | 128/135 → 23/49 | none → 49/63 |
| domRows | 32 → 32 | 5000 → 25 | 200 → 25 | 1500 → 25 | 128 → 25 | 300 → 25 | none → 25 |
| freshMs | 16607/16685 → 1072/1600 | 16608/16694 → 1704/1828 | — | — | — | — | — |
| contendedWriteMs | 335/428 → 309/332 | 369/395 → 293/372 | — | — | — | — | — |
| idleCommands20s | 1 → 1 | 1 → 1 | — | — | — | — | — |
| coldRows | 64 → 32 | 10400 → 5200 | 50400 → 200 | 3000 → 1500 | 256 → 128 | 600 → 599 | none → 1080 |
| refreshRows | 64 → 32 | 10400 → 5200 | 50400 → 200 | 3000 → 1500 | 256 → 128 | 600 → 599 | none → 1080 |
| coldBytes | 19476 → 10364 | 2983840 → 1492546 | 16654840 → 58345 | 1720466 → 860859 | 147152 → 74202 | 906987 → 906701 | none → 597862 |
| refreshBytes | 19326 → 9215 | 2983690 → 1491397 | 16654690 → 57196 | 1720316 → 859710 | 147002 → 73053 | 906837 → 905552 | none → 598863 |

| Metric | small | active |
| --- | ---: | ---: |
| matrix.comesIntoSight | none → 827/851 | none → 1204/1275 |
| matrix.externalStatus | none → 1774/1953 | none → 1996/2018 |
| matrix.externalClose | none → 1724/1748 | none → 1966/2389 |
| matrix.externalReopen | none → 1620/1663 | none → 1858/2239 |
| matrix.externalCreate | none → 1614/1659 | none → 1746/2132 |
| matrix.threePanes | none → 1623/1778 | none → 2090/2243 |
| matrix.burst | none → 1664/2170 | none → 1955/2447 |
| matrix.burstAfter | none → 3483/3618 | none → 4624/5003 |
| matrix.paneClaim | none → 1177/1258 | none → 2505/3093 |
| matrix.paneClose | none → 1196/1827 | none → 1631/2369 |
| matrix.paneReopen | none → 1173/1263 | none → 1639/2272 |
| matrix.paneCreate | none → 1367/1891 | none → 1557/3546 |
| matrix.agentMidTurn | none → 1488/2024 | none → 2889/4079 |
| matrix.missedSignal | none → 14509/15301 | none → 14842/15621 |
| matrix.contendedWriteMs | none → 283/507 | none → 323/988 |
| matrix.idleCommands20s | none → 1 | none → 1 |
| matrix.paneFromPress | none → 1912/2756 | none → 2950/3828 |
