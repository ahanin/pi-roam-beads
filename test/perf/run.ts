// The release gate: `capture` records a whole run on a quiet host, `compare` judges it, `gate` does both. Whatever is
// missing, skipped, unreadable, taken beside other work or over budget ends in an error.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, release, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { check, exceptions, groups, REPS, type Report, type Sample, summarize, watched } from "./budgets.ts";
import { names } from "./fixtures.ts";
import { inconclusive, preflight, type Ticks, watch } from "./quiet.ts";
import { table } from "./table.ts";

const BASELINE = "test/perf/evidence/before.json";
const PART_MS = 30 * 60_000;

/** What a capture runs, one after another: a script, and the fixture it is told. */
const PARTS = [
	...names.map((name) => `reader:${name}`),
	"browser",
	"fresh",
	...watched.map((name) => `matrix:${name}`),
] as const;

type Environment = Readonly<Record<string, unknown>>;
type Capture = {
	readonly environment: Environment;
	readonly revision: string;
	readonly samples: readonly Sample[];
	/** The parts that didn't end well, and the host's load meanwhile; the accepted baseline has neither (`before.txt`). */
	readonly failures?: readonly string[];
	readonly load?: readonly Ticks[];
};

function cleanRevision() {
	const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
	assert.equal(git("status", "--porcelain"), "", "Capture requires a clean checkout");
	return git("rev-parse", "HEAD");
}

function environmentNow(): Environment {
	const chrome = process.env.CHROMIUM_BIN;
	assert.ok(chrome, "Set CHROMIUM_BIN");
	const version = (bin: string, arg: string) => execFileSync(bin, [arg], { encoding: "utf8" }).trim();
	return {
		cpu: cpus()[0]?.model,
		cores: cpus().length,
		memory: totalmem(),
		kernel: release(),
		node: process.version,
		bd: version("bd", "version"),
		chrome: version(chrome, "--version"),
	};
}

/** What `part` observed; fails unless it ended well. Asynchronous, so the host is watched meanwhile. */
async function run(part: string, samples: Sample[]) {
	console.error(new Date().toISOString(), "Measuring", part);
	const [name, fixture = ""] = part.split(":");
	const { SCENARIOS: _, ...env } = process.env;
	const child = spawn(
		process.execPath,
		[
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			`test/perf/${name}.ts`,
			...(name === "matrix" ? ["record"] : []),
		],
		{
			stdio: ["ignore", "pipe", "inherit"],
			timeout: PART_MS,
			env: { ...env, FIXTURE: fixture, REPS: `${REPS}`, PI_ROAM_BROWSER_TESTS: "1" },
		},
	);
	let out = "";
	child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
		out += chunk;
	});
	const ended = await new Promise<string>((resolve, reject) => {
		child.on("error", reject);
		child.on("close", (code, signal) => resolve(signal ?? `${code}`));
	});
	for (const line of out.split("\n").filter(Boolean)) {
		const { fixture, metric, value } = JSON.parse(line);
		samples.push({ fixture, metric: name === "matrix" ? `matrix.${metric}` : metric, value });
	}
	if (ended !== "0") throw Error(`ended with ${ended}`);
}

/** Records `parts` into `path`, what failed included; what keeps it from being whole. */
async function capture(path: string, parts: readonly string[] = PARTS) {
	assert.ok(!existsSync(path), `${path} is there already`);
	const revision = cleanRevision();
	const environment = environmentNow();
	await preflight();
	const stop = watch();
	const samples: Sample[] = [];
	const failures: string[] = [];
	for (const part of parts)
		try {
			await run(part, samples);
		} catch (error) {
			failures.push(`${part}: ${error instanceof Error ? error.message : String(error)}`);
			console.error("Failed:", failures.at(-1));
		}
	const load = stop();
	assert.equal(cleanRevision(), revision, "Revision changed during capture");
	const { report: whole, problems } = summarize(samples);
	const report = Object.fromEntries(whole);
	writeFileSync(path, JSON.stringify({ environment, revision, load, failures, samples, report }, null, "\t"), {
		flag: "wx",
	});
	console.error(new Date().toISOString(), "Recorded", path);
	const noisy = inconclusive(load);
	return [
		...failures,
		...(problems.size
			? [`${problems.size} of ${groups.size} measures are missing or invalid; compare names them`]
			: []),
		...(noisy === undefined ? [] : [noisy]),
	];
}

function readCapture(path: string): Capture {
	const result = JSON.parse(readFileSync(path, "utf8"));
	assert.match(result.revision, /^[a-f0-9]{40}$/);
	const { environment } = result;
	for (const key of ["cpu", "kernel", "node", "bd", "chrome"])
		assert.ok(typeof environment[key] === "string" && environment[key].trim(), `Missing ${key}`);
	for (const key of ["cores", "memory"])
		assert.ok(Number.isSafeInteger(environment[key]) && environment[key] > 0, `Invalid ${key}`);
	return result;
}

const comparable = (candidate: Environment, baseline: Environment) =>
	assert.deepEqual(candidate, baseline, "Incomparable environments");

/** Judges `after` by the budgets and by `before`; shows both, and fails with everything that is wrong. */
function compare(before: string, after: string) {
	const baseline = readCapture(before);
	const candidate = readCapture(after);
	comparable(candidate.environment, baseline.environment);
	const { errors, unmatched, current, before: had } = check(candidate.samples, baseline.samples);
	const noisy = inconclusive(candidate.load);
	if (noisy) errors.unshift(noisy);
	if (Array.isArray(candidate.failures)) errors.unshift(...candidate.failures);
	else errors.unshift("The capture doesn't say what failed");
	console.log(`p50/p95, before (${baseline.revision.slice(0, 7)}) → after (${candidate.revision.slice(0, 7)})\n`);
	console.log(table(had, current));
	console.log("\nAgreed exceptions:");
	for (const [key, { ceiling, why }] of Object.entries(exceptions))
		console.log(`  ${key}: ${ceiling ? `at most ${ceiling.join("/")}` : "no worse than the baseline"}; ${why}`);
	console.log(`\nNo baseline, held to the absolute budgets only: ${unmatched.join(", ") || "none"}`);
	if (errors.length) throw Error(`Performance gate failed:\n${errors.join("\n")}`);
	console.log("Performance budgets passed");
}

async function main([command, ...args]: readonly string[]) {
	const [path, other] = args;
	if (command === "gate" && args.length <= 1) {
		const file = path ?? join(tmpdir(), `beads-perf-${cleanRevision().slice(0, 7)}.json`);
		// Said now and not after the measuring.
		comparable(environmentNow(), readCapture(BASELINE).environment);
		await capture(file);
		compare(BASELINE, file);
	} else if (command === "capture" && path) {
		const parts = args.slice(1);
		const unknown = parts.filter((part) => !PARTS.some((each) => each === part));
		assert.deepEqual(unknown, [], `Parts: ${PARTS.join(" ")}`);
		const problems = await capture(path, parts.length ? parts : PARTS);
		if (problems.length) throw Error(problems.join("\n"));
		console.error("Recorded whole. Not judged: that is compare");
	} else if (command === "compare" && path && other && args.length === 2) compare(path, other);
	else if (command === "table" && path && args.length <= 2) {
		const report = (file: string): Report => summarize(readCapture(file).samples).report;
		console.log(table(report(path), other === undefined ? undefined : report(other)));
	} else throw Error("Expected gate [FILE], capture FILE [PART...], compare BEFORE AFTER or table BEFORE [AFTER]");
}

try {
	await main(process.argv.slice(2));
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
