# Can bd page the pane's data? An exploratory probe

**Recommendation:** page a shared, rebuildable view, not repeated `bd list` calls. On embedded bd 1.4.2 a limit bounds the number of returned rows but does not give a stable continuation. A commit is useful for invalidation but is neither a complete working-set revision nor a stream of changes.

This is preliminary evidence for prb-nvf.2, not its version matrix or the prb-nvf.1 release benchmark. Tested 1.4.2 (581c4b783), local embedded Dolt, Linux x86_64, Xeon E3-1245 v5. No proxy, remote machine, older 1.4 release, large store or controlled load tested. All observations below are from a disposable repository.

## Small control and cost

In an empty temporary folder: `git init -q`, `bd init --non-interactive -p probe -q`, `bd import -i rows.jsonl`. Six priority-2 tasks, `probe-001` through `probe-006`, imported in order 3,2,6,4,5,1. Title `Issue N`, created at UTC midnight on January N 2026, all updated January 6 at midnight. In ID order: open, closed, in_progress, deferred, blocked, open. Only 1's description (`first needle`) and 3's notes (`second needle`) nonempty. Reads used `bd --readonly --sandbox --json`. Timed five consecutive fresh subprocesses per command with Python monotonic wall time through stdout capture, before parsing, after import; nearest-rank p95 is the maximum. Warm filesystem, not five cold starts.

| Command | p50 ms | p95 ms | stdout bytes |
| --- | ---: | ---: | ---: |
| `where` | 131 | 147 | 149 |
| `vc status` | 139 | 153 | 94 |
| `statuses` | 138 | 144 | 999 |
| `blocked` | 146 | 158 | 3 |
| `ready --limit 0 --brief` | 215 | 233 | 569 |
| `list --flat --brief --include-gates --all --limit 0` | 241 | 245 | 1758 |
| same without `--all` | 227 | 237 | 1432 |
| same without `--all`, limit 2 | 226 | 324 | 572 |
| `count --by-status` | 145 | 164 | 339 |
| `query '(title="needle" OR description="needle" OR notes="needle")' --all --limit 0` | 139 | 151 | 641 |
| all-row list above without `--brief` | 212 | 236 | 1823 |

The current `reader.ts` / `bd.ts` cold path uses the first six commands sequentially (six calls, 3,572 stdout bytes here); unchanged warm reads within the cache interval need just `vc status`. The full list is read **before** `parse.ts` truncates. Limiting rows cut transfer here, not reliably latency. The control cannot establish scan complexity. After the deletion and metadata tests below, five `bd --sandbox update probe-001 --title ...` calls on four rows took p50/p95 1065/1354 ms alone, 1002/1327 when started 50 ms after launching `vc status`, 1521/1564 after launching `list --flat --brief --limit 2`. No failures; too noisy to attribute differences solely to locking.

## What the CLI actually returned

- `list --flat --brief --limit 0` omitted only closed on this fixture. With `--sort id --limit 2` it returned 1 and 3. Adding `--offset 1` failed: sorting requires fetching the full result set. Without sorting, both list and query rejected offset as proxy-only. `query 'id>"probe-003"'` rejected the operator. Quoted `id="probe-00*"` matched, but is a prefix filter, not a range cursor. `list --max-rows 2 --limit 0` failed with exit 2, not a page. `bd sql` rejected a SELECT as unsupported in embedded mode. Do not assume proxy capabilities or read Dolt internals.
- `--created-before` and `--created-after` both excluded a row exactly at the given timestamp. A timestamp alone loses ties; the initial six rows also shared `updated_at`. `--id probe-001,probe-006` after deleting 6 returned just 1. Useful for hydrating a bounded group, not discovering changes.
- `count --by-status` returned total 6 and all five **stored** status groups. `blocked` returned `[]` even with one stored blocked issue. In a later test adding a gate and making 1 depend on 3, `list --include-gates` included the gate while default list omitted it; 1 remained open with its edge in brief JSON and appeared in `blocked`. Do not substitute stored counts for derived standing, filtered totals or progress. `ready` has a limit, `blocked` advertises no limit. Check custom categories, deferred time transitions and gate scope separately.
- The table's query found 1 and 3, returning issue bodies, not just IDs. `search` help describes title/ID matching by default; it is not equivalent. Keep the pane's AND across words and OR across title/description/notes; check parity including escaping and case before indexing text.

## Changes and omissions

- `--dolt-auto-commit off update probe-001 --status in_progress` moved open/in_progress counts from 2/1 to 1/2 with **identical** branch and commit in `vc status`. A normal update back to open advanced HEAD.
- After `delete --force probe-006`, `diff <old-hash> <new-hash>` reported `DiffType: removed` and `NewValue: null`. `list --all --updated-after 2026-01-07` showed 1, no deletion. `diff HEAD~1 HEAD` rejected that ref. Adding a comment then a label to 1 advanced HEAD twice but each hash-pair diff printed “No changes” even with `--json`. Brief list showed both changes and the same issue update timestamp. Diff alone cannot maintain a replica.
- `events tail --since 0` warned the journal was disabled and returned no records. Deleting 5 with `BD_EVENTS_JOURNAL=1` on the writer produced seq 1, `op: delete`, `issue: null`. Per `bd events --help`, retention, branch/replica scope, merges/pulls and raw DML prevent relying on this alone. Do not enable it on behalf of users. `list --watch` is documented as a pretty display, not a replay contract.

## Proposed read contract and costs

1. Keep one serialized reader per machine and resolved database, isolating branches and permission scopes. Use only authorized `bd` calls for data and writes. `page({scope, filter, order, cursor?, limit})` returns `{revision, rows, next?, counts, complete, stale}`. Counts carry exact/partial provenance. Use a server-issued cursor bound to query, revision and last total-order key (ID as final tie-breaker). Reject stale cursors with an explicit restart. Resolve missing parents/links in bounded ID batches, distinguishing unavailable from known deleted. Serve search and relations against the same generation.
2. Cold: bounded active brief list first, with gates, no `--all`; present a provisional subset, not a claim about global ordering or totals. Build active order, reverse edges and derived counts privately; page the published generation. Read closed history/text only on demand. Avoid persisting full bodies by default. A backing index costs O(rows + edges + indexed text) space and at least linear input for a full rebuild. Evict inactive generations; measure rebuild, peak memory and disk separately. A bounded result does not bound bd's own work.
3. **Open feasibility gate:** test partitioned active reads with capped creation windows, overlapping boundaries and deduplication, splitting overflowing windows. For equal timestamps, investigate disjoint quoted ID-prefix partitions plus exact IDs (prove alphabet, completeness, query scope and byte limits first). Such splitting may repeatedly scan the store; do not ship it based on this probe. Neither unlimited JSON then slicing nor growing `--limit` is bounded paging. If exhaustive partitioning or bounded derived standing cannot be verified, report partial coverage and require a supported upstream iterator or separately evaluated streaming rebuild before claiming complete navigation. Never enumerate all history on ordinary active reads.
4. Invalidate on local writes, external hints and branch/HEAD changes; coalesce bursts, prioritize writers, and share probes across panes. Journal/diff may narrow work, not certify completeness. Compare signals before and after a build, discard/retry on drift with bounded retries, and publish rows and counts atomically under a new local revision. A missing commit is **unknown**, not equality. Keep last good data marked stale on failure. Revalidate visible IDs and counts on resume and a bounded schedule even without a signal; reconcile membership, edges, removals and deferred readiness in rotating partitions. Only infer removal from a successful complete check of the relevant scope. Never claim transactional isolation across CLI calls. Measure missed-signal latency separately; idle polling alone at two calls per 20 seconds cannot guarantee five-second detection.

## Decision (prb-nvf.2)

Only bd 1.4.2, the installed and latest version tried, with a local embedded store, was tested. Older versions, a server or
proxied database and a remote machine were not.

Measured on 200 open and 50,000 closed issues (one run each, seconds): active `list` without `--all` 0.45; active with
`--limit 200` 0.43; the 200 last closed (`--status closed --sort closed --limit 200`) 1.6; the next ones with
`--closed-before` 1.4; `count --by-status` 0.26; `ready --limit 200` 0.57; `search --limit 50` 1.4; `vc status` 0.21.

- **Read model:** one shared reader per database reads the issues that aren't done, those closed in the last day and the
  parents these name. A set larger than a page (125) is not read whole: see below. History is read on demand.
- **Revision changes:** the sizes of the store's files (not `journal.idx`, which reads rewrite) change on every write tried:
  title, comment, label, relation, uncommitted write, delete. No read changes them. With the last commit they say when to
  read again (`signal.ts`).
- **Unavailable commits or files:** without a commit the list is read again; without files (a server's database) the regular
  looks remain.
- **Concurrent writes:** bd admits one process at a time. A read after a signal waits its turn; a write during the read
  changes the signal and causes another. Writes stay with bd.

## Bounded active reads (prb-nvf.8)

Probed on stores of 5,200 to 8,174 active issues, with 2,535 of them made in one second, and 300 with ten `blocks` edges
each (bd 1.4.2, embedded). The row and byte budgets can be met when a look is one page, its standing and totals, not every
active issue. It is built so for the look people wait for. The whole active set is then read behind it (`completeRead` in
`active.ts`) with one `list` without a limit, `blocked` and `ready`, as a read of everything does: bd's time hardly
depends on the rows asked for (5,200 active: limit 125 0.36 s, limit 1,000 0.39 s, unlimited 0.42 s and 1.5 MB). Reading
it in pages of 250 with their flags took about 40 commands for each change, and was dropped. The pages below are still
how history and searches are read.

What works:

- **Pages:** `list --sort created --limit N`, continued with `--created-before`. Bounds are exclusive and times are whole
  seconds, so the next page asks from one second later and drops the ids held. Where a whole page is of one second:
  `query 'created>"T-1s" AND created<"T+1s" AND NOT (id="a" OR ...)' --sort id`. All 5,200, 8,174 and 300 were reached,
  none twice. The command line bounds the ids named (roughly 7,000, inferred; the pane stops naming at 5,000 and passes
  that second).
- **Standing:** `blocked --flags` (ids on its input) agreed with `blocked` on all 8,174. A blocker's name is in the issue's
  own `blocks`, `conditional-blocks` or `waits-for` relation; a child of a blocked parent is flagged and `blocked` names the
  parent. Ready agreed with `ready` as: open (or a status that counts as active), not flagged, not put off past now, and no
  gate, molecule, message, merge request or convoy.
- **Totals:** `count --by-status` agreed with the list. It takes the filters history is narrowed by.
- **Bytes:** a row can hold any number of relations, so no row limit bounds bytes: a page past 384 KiB is ended and asked
  for with half as many.

What does not:

- `query 'id>"x"'` is refused (`=` only), `--offset` needs a proxied server, and `bd serve` refuses embedded stores.
- `created="T"` means the rest of that day and leaves T out; `created>=T` leaves out rows at T.
- An id cursor built from prefixes loses rows: plain queries cut in byte order, queries with `NOT`/`OR` in natural order.
- `--updated-after` can't be the refresh: comments, labels, relations, deletes and unblocking leave `updated_at` as it was.
- `status --no-activity` counts `ready_issues` wrongly when an issue that isn't open is blocked, and `ready`'s total is only
  an English line on stderr. No ready total is shown.
- Limits don't bound bd's own work: 200 of 5,200 rows take about as long as all.
- `query` has no `--brief`: its rows carry the texts.
- `bd epic status` counts `closed_children` by the status `closed` alone; `count --status` takes one status.
- `list` without `--all` leaves out frozen custom statuses and `pinned`, so statuses are named.

Not tried: other bd versions, a proxied or remote store.
