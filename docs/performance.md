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

**After is not filled in yet.** It comes from the final capture, never from a run on a busy host: put here what
`node test/perf/run.ts table test/perf/evidence/before.json CAPTURE` prints, and name the capture's revision.

`editBytes` before is the whole list, all that a pane could be sent then.

| Metric | small | active | history | wide | deep | dense | epics |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| coldMs | 884/1648 → pending | 1412/1558 → pending | 3688/4218 → pending | 1320/1618 → pending | 950/961 → pending | 1853/1892 → pending | none → pending |
| warmMs | 128/132 → pending | 152/188 → pending | 187/237 → pending | 163/169 → pending | 140/156 → pending | 189/192 → pending | none → pending |
| refreshMs | 724/745 → pending | 1260/1344 → pending | 3394/3588 → pending | 1184/1232 → pending | 814/832 → pending | 1680/1876 → pending | none → pending |
| searchMs | 127/128 → pending | 296/348 → pending | 1622/1732 → pending | 227/228 → pending | 145/150 → pending | 231/312 → pending | none → pending |
| coldCommands | 6 → pending | 6 → pending | 6 → pending | 6 → pending | 6 → pending | 6 → pending | none → pending |
| warmCommands | 1 → pending | 1 → pending | 1 → pending | 1 → pending | 1 → pending | 1 → pending | none → pending |
| refreshCommands | 5 → pending | 5 → pending | 5 → pending | 5 → pending | 5 → pending | 5 → pending | none → pending |
| warmRows | 0 → pending | 0 → pending | 0 → pending | 0 → pending | 0 → pending | 0 → pending | none → pending |
| searchRows | 1 → pending | 1 → pending | 1 → pending | 1 → pending | 1 → pending | 1 → pending | none → pending |
| warmBytes | 94 → pending | 94 → pending | 94 → pending | 94 → pending | 94 → pending | 94 → pending | none → pending |
| searchBytes | 317 → pending | 319 → pending | 363 → pending | 606 → pending | 605 → pending | 2597 → pending | none → pending |
| searchCommands | 1 → pending | 1 → pending | 1 → pending | 1 → pending | 1 → pending | 1 → pending | none → pending |
| editBytes | 10289 → pending | 1603982 → pending | 1704782 → pending | 492475 → pending | 41958 → pending | 239988 → pending | none → pending |
| readerKiB | 125628/126476 → pending | 152292/153732 → pending | 315048/316796 → pending | 143044/143288 → pending | 126160/126248 → pending | 135436/136044 → pending | none → pending |
| bdKiB | 141368/144636 → pending | 178560/180188 → pending | 512044/558668 → pending | 155024/159904 → pending | 145660/149472 → pending | 158320/159736 → pending | none → pending |
| firstRowMs | 74/91 → pending | 1538/2687 → pending | 69/76 → pending | 79/94 → pending | 72/76 → pending | 106/165 → pending | none → pending |
| inputMs | 82/100 → pending | 852/861 → pending | 79/123 → pending | 441/503 → pending | 108/139 → pending | 128/135 → pending | none → pending |
| domRows | 32 → pending | 5000 → pending | 200 → pending | 1500 → pending | 128 → pending | 300 → pending | none → pending |
| freshMs | 16607/16685 → pending | 16608/16694 → pending | — | — | — | — | — |
| contendedWriteMs | 335/428 → pending | 369/395 → pending | — | — | — | — | — |
| idleCommands20s | 1 → pending | 1 → pending | — | — | — | — | — |
| coldRows | 64 → pending | 10400 → pending | 50400 → pending | 3000 → pending | 256 → pending | 600 → pending | none → pending |
| refreshRows | 64 → pending | 10400 → pending | 50400 → pending | 3000 → pending | 256 → pending | 600 → pending | none → pending |
| coldBytes | 19476 → pending | 2983840 → pending | 16654840 → pending | 1720466 → pending | 147152 → pending | 906987 → pending | none → pending |
| refreshBytes | 19326 → pending | 2983690 → pending | 16654690 → pending | 1720316 → pending | 147002 → pending | 906837 → pending | none → pending |

| Metric | small | active |
| --- | ---: | ---: |
| matrix.comesIntoSight | none → pending | none → pending |
| matrix.externalStatus | none → pending | none → pending |
| matrix.externalClose | none → pending | none → pending |
| matrix.externalReopen | none → pending | none → pending |
| matrix.externalCreate | none → pending | none → pending |
| matrix.threePanes | none → pending | none → pending |
| matrix.burst | none → pending | none → pending |
| matrix.burstAfter | none → pending | none → pending |
| matrix.paneClaim | none → pending | none → pending |
| matrix.paneClose | none → pending | none → pending |
| matrix.paneReopen | none → pending | none → pending |
| matrix.paneCreate | none → pending | none → pending |
| matrix.agentMidTurn | none → pending | none → pending |
| matrix.missedSignal | none → pending | none → pending |
| matrix.contendedWriteMs | none → pending | none → pending |
| matrix.idleCommands20s | none → pending | none → pending |
| matrix.paneFromPress | none → pending | none → pending |
