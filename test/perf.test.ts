// The release gate's own rules: what fails it, and the measures that are the same on every host. Needs no bd and no browser,
// so it runs in CI. The timings, memory and views are `npm run perf:gate`, by hand (`docs/performance.md`).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { answerOf } from "../delta.ts";
import { parseList } from "../parse.ts";
import { Reader, type Source } from "../reader.ts";
import { budgets, check, reported, type Sample } from "./perf/budgets.ts";
import { names, rows } from "./perf/fixtures.ts";
import { competing } from "./perf/quiet.ts";

const BASELINE = "test/perf/evidence/before.json";
const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
const folder = mkdtempSync(join(tmpdir(), "prb-gate-"));
after(() => rmSync(folder, { recursive: true, force: true }));

/** The freshness matrix as five repetitions of every scenario leave it. */
const MATRIX = {
	comesIntoSight: 5,
	idleCommands20s: 1,
	contendedWriteMs: 75,
	externalStatus: 5,
	externalClose: 5,
	externalReopen: 5,
	externalCreate: 5,
	threePanes: 10,
	burst: 5,
	burstAfter: 5,
	paneClaim: 5,
	paneClose: 5,
	paneReopen: 5,
	paneCreate: 5,
	paneFromPress: 20,
	missedSignal: 5,
	agentMidTurn: 5,
};

/** Every observation of a whole capture, all of them as low as can be. */
function complete(): Sample[] {
	const samples: Sample[] = [];
	const add = (fixture: string, metric: string, count: number) => {
		for (let i = 0; i < count; i++) samples.push({ fixture, metric, value: metric === "warmRows" ? 0 : 1 });
	};
	for (const fixture of names) {
		const watched = fixture === "small" || fixture === "active";
		for (const metric of [...Object.keys(budgets), ...reported])
			if (watched || !["freshMs", "contendedWriteMs", "idleCommands20s"].includes(metric))
				add(fixture, metric, metric === "idleCommands20s" ? 1 : 5);
		if (watched) for (const [metric, count] of Object.entries(MATRIX)) add(fixture, `matrix.${metric}`, count);
	}
	return samples;
}

/** The host's ticks every five seconds: `other` of 4,000 are spent on something else than the capture. */
const load = (others: number[]) => {
	let busy = 0;
	return others.map((other, i) => {
		busy += 800 + other;
		return [4_000 * (i + 1), busy, 800 * (i + 1)];
	});
};
const QUIET = load(Array(40).fill(100));

const passing = () => ({
	revision: "a".repeat(40),
	environment: baseline.environment,
	failures: [] as string[],
	load: QUIET,
	samples: complete(),
});

let files = 0;
function compare(candidate: unknown, before: unknown = baseline) {
	const save = (data: unknown) => {
		const path = join(folder, `${files++}.json`);
		writeFileSync(path, JSON.stringify(data));
		return path;
	};
	return spawnSync(process.execPath, ["test/perf/run.ts", "compare", save(before), save(candidate)], {
		encoding: "utf8",
		timeout: 30_000,
	});
}

it("exercises both sides of the old read cap, old closed text search and closed epics two levels above open issues", () => {
	assert.ok(rows("active").length > 5000);
	const history = rows("history");
	assert.equal(history.filter((r) => r.status === "open").length, 200);
	assert.equal(history.filter((r) => r.status === "closed").length, 50000);
	assert.equal(history.find((r) => r.description.includes("needle"))?.status, "closed");
	const epics = new Map(rows("epics").map((row) => [row.id, row]));
	const above = (id: string | undefined) => epics.get(epics.get(id!)?.dependencies[0]?.depends_on_id ?? "");
	assert.equal([...epics.values()].filter((row) => row.issue_type === "epic").length, 180);
	const line = [above("perf-00001"), above(above("perf-00001")?.id), above(above(above("perf-00001")?.id)?.id)];
	assert.deepEqual(
		line.map((row) => `${row?.issue_type} ${row?.status}`),
		["epic open", "epic closed", "epic closed"],
	);
});

it("passes a whole capture within every budget, naming what the baseline can't be asked", () => {
	const passed = compare(passing());
	assert.equal(passed.status, 0, passed.stderr);
	const [, listed] = /No baseline, held to the absolute budgets only: (.*)/.exec(passed.stdout) ?? [];
	const lacking = listed?.split(", ") ?? [];
	for (const key of ["epics.refreshCommands", "small.matrix.burst", "active.matrix.missedSignal"])
		assert.ok(lacking.includes(key), key);
	assert.ok(!lacking.includes("small.coldMs"));
	// Rows and bytes of a look are shown, and hold nothing back however they grow.
	const grown = passing();
	for (const sample of grown.samples) if (reported.some((metric) => metric === sample.metric)) sample.value = 1e9;
	assert.equal(compare(grown).status, 0);
});

/** `passing()` with `value` in every observation of `key`. */
function having(key: string, value: number) {
	const candidate = passing();
	const found = candidate.samples.filter((sample) => `${sample.fixture}.${sample.metric}` === key);
	assert.ok(found.length > 0, key);
	for (const sample of found) sample.value = value;
	return candidate;
}
const without = (left: (sample: Sample) => boolean) => ({
	...passing(),
	samples: complete().filter((sample) => !left(sample)),
});

const failures: Record<string, [candidate: () => unknown, says: RegExp, before?: () => unknown]> = {
	"one observation missing": [
		() => ({ ...passing(), samples: complete().slice(1) }),
		/small\.coldMs: expected 5 observations, got 4/,
	],
	"the matrix skipped": [
		() => without((sample) => sample.metric.startsWith("matrix.")),
		/active\.matrix\.agentMidTurn: expected 5 observations, got 0/,
	],
	"one scenario skipped": [
		() => without((sample) => sample.metric === "matrix.missedSignal"),
		/small\.matrix\.missedSignal: expected 5 observations, got 0/,
	],
	"a fixture skipped": [() => without((sample) => sample.fixture === "epics"), /epics\.coldMs: expected 5/],
	"an unreadable observation": [() => having("small.searchMs", NaN), /Invalid observation: small\.searchMs null/],
	"a time of nothing": [() => having("active.matrix.burst", 0), /Invalid observation: active\.matrix\.burst 0/],
	"an observation nobody asked for": [
		() => ({ ...passing(), samples: [...complete(), { fixture: "small", metric: "other", value: 1 }] }),
		/Invalid observation: small\.other 1/,
	],
	"a regression within the absolute budget": [
		() => having("small.coldCommands", 7),
		/small\.coldCommands p50: 7 > regression limit 6/,
	],
	"a slower time within the absolute budget": [
		() => having("small.warmMs", 299),
		/small\.warmMs p50: 299 > regression limit 1\d\d/,
	],
	"over budget where there is no baseline": [
		() => having("epics.coldCommands", 9),
		/epics\.coldCommands p50: 9 > absolute 8/,
	],
	"a stale pane": [() => having("active.matrix.agentMidTurn", 2001), /agentMidTurn p50: 2001 > absolute 2000/],
	"a missed signal": [() => having("small.matrix.missedSignal", 20001), /missedSignal p50: 20001 > absolute 20000/],
	"a part that failed": [() => ({ ...passing(), failures: ["matrix:active: stale"] }), /matrix:active: stale/],
	"no word on what failed": [() => ({ ...passing(), failures: undefined }), /doesn't say what failed/],
	"no word on the host": [() => ({ ...passing(), load: undefined }), /Inconclusive/],
	"a host watched too briefly": [() => ({ ...passing(), load: QUIET.slice(0, 5) }), /Inconclusive/],
	"a busy host": [() => ({ ...passing(), load: load(Array(40).fill(620)) }), /Inconclusive.*mean 15\.5%/],
	"a host busy for half a minute": [
		() => ({ ...passing(), load: load([...Array(34).fill(0), ...Array(6).fill(1_040)]) }),
		/Inconclusive.*peak 26\.0%/,
	],
	"another machine": [
		() => ({ ...passing(), environment: { ...baseline.environment, bd: "another" } }),
		/Incomparable environments/,
	],
	"no environment": [() => ({ ...passing(), environment: { cpu: "x" } }), /Missing kernel/],
	"a baseline cut short": [
		passing,
		/Baseline: small\.coldMs: expected 5 observations, got 4/,
		() => ({ ...baseline, samples: baseline.samples.slice(1) }),
	],
	"a baseline without what it was taken with": [
		passing,
		/Baseline: small\.freshMs: expected 5 observations, got 0/,
		() => ({ ...baseline, samples: baseline.samples.filter((sample: Sample) => sample.metric !== "freshMs") }),
	],
};
for (const [name, [candidate, says, before]] of Object.entries(failures))
	it(`fails on ${name}`, () => {
		const failed = compare(candidate(), before?.());
		assert.equal(failed.status, 1, failed.stdout);
		assert.match(failed.stderr, says);
		assert.doesNotMatch(failed.stdout, /budgets passed/);
	});

it("reads the accepted baseline's log as its own check did", () => {
	const log = readFileSync("test/perf/evidence/before.txt", "utf8");
	const ticks = [...log.matchAll(/work ticks \((\d+), (\d+), (\d+)\)/g)].map(
		([, total, busy, work]) => [Number(total), Number(busy), Number(work)] as const,
	);
	const said = /Competing CPU mean, peak 30s: ([\d.]+) ([\d.]+)/.exec(log);
	const found = competing(ticks);
	assert.ok(Math.abs(found!.mean - Number(said?.[1])) < 1e-9);
	assert.ok(Math.abs(found!.peak - Number(said?.[2])) < 1e-9);
});

it("sends one edit in less than its budget, whatever the store holds", async () => {
	const over: string[] = [];
	for (const fixture of names) {
		const data = rows(fixture);
		let edits = 0;
		const source: Source = {
			machine: "m",
			folder: "/a",
			database: async () => "/a/db",
			state: async () => `${edits}`,
			list: async () => {
				const [first, ...rest] = data;
				const json = JSON.stringify([{ ...first, title: `Edited ${edits}` }, ...rest]);
				return parseList(json, {
					categories: new Map([["closed", "done"]]),
					ready: new Set(),
					blockers: new Map(),
				});
			},
		};
		let now = 0;
		const reader = new Reader(() => ++now);
		const known = (await reader.read(source, false, context))!.snapshot.version;
		edits++;
		const answer = answerOf((await reader.read(source, false, context))!.snapshot, known);
		assert.ok(answer.kind !== "same");
		const bytes = Buffer.byteLength(JSON.stringify(answer));
		if (bytes > budgets.editBytes[0]) over.push(`${fixture}: ${bytes} bytes`);
	}
	assert.deepEqual(over, []);
});

it("holds an agreed exception to the baseline or to a ceiling of its own, and nothing else to less", () => {
	const at = (fixture: string, metric: string, value: number) =>
		complete().map((each) => (each.fixture === fixture && each.metric === metric ? { ...each, value } : each));
	const errors = (samples: Sample[]) => check(samples, baseline.samples).errors;
	assert.deepEqual(errors(at("history", "searchMs", 1_650)), [], "as slow as bd itself");
	assert.match(errors(at("history", "searchMs", 2_500)).join(), /history\.searchMs p50.*regression/);
	assert.match(errors(at("active", "searchMs", 1_650)).join(), /active\.searchMs p50.*absolute/);
	assert.deepEqual(errors(at("epics", "refreshCommands", 6)), []);
	assert.match(errors(at("epics", "refreshCommands", 7)).join(), /epics\.refreshCommands p50/);
	assert.match(errors(at("wide", "refreshCommands", 6)).join(), /wide\.refreshCommands p50/);
});
