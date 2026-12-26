// A capture records observations, even on the unoptimized revision. Only compare is a gate.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, release, totalmem } from "node:os";
import { check, type Sample, summarize } from "./budgets.ts";
import { names } from "./fixtures.ts";

function cleanRevision() {
	const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
	assert.equal(git("status", "--porcelain"), "", "Capture requires a clean checkout");
	return git("rev-parse", "HEAD");
}
function capture(path: string) {
	const revision = cleanRevision();
	const chrome = process.env.CHROMIUM_BIN;
	assert.ok(chrome, "Set CHROMIUM_BIN");
	const version = (bin: string, arg: string) => execFileSync(bin, [arg], { encoding: "utf8" }).trim();
	const environment = {
		cpu: cpus()[0]?.model,
		cores: cpus().length,
		memory: totalmem(),
		kernel: release(),
		node: process.version,
		bd: version("bd", "version"),
		chrome: version(chrome, "--version"),
	};
	const samples: Sample[] = [];
	function run(name: string, fixture = "") {
		console.error("Measuring", name, fixture);
		const lines = execFileSync(
			process.execPath,
			["--import", "@earendil-works/pi-roam/v1/testing/register", `test/perf/${name}.ts`],
			{
				encoding: "utf8",
				stdio: ["ignore", "pipe", "inherit"],
				timeout: 1800000,
				env: { ...process.env, FIXTURE: fixture, REPS: "5", PI_ROAM_BROWSER_TESTS: "1" },
			},
		);
		for (const line of lines.trim().split("\n")) samples.push(JSON.parse(line));
	}
	for (const fixture of names) run("reader", fixture);
	run("browser");
	run("fresh");
	const report = summarize(samples);
	assert.equal(cleanRevision(), revision, "Revision changed during capture");
	writeFileSync(path, JSON.stringify({ environment, revision, samples, report }, null, 2), { flag: "wx" });
}
function compare(before: string, after: string) {
	const read = (path: string) => {
		const result = JSON.parse(readFileSync(path, "utf8"));
		assert.match(result.revision, /^[a-f0-9]{40}$/);
		const { environment } = result;
		for (const key of ["cpu", "kernel", "node", "bd", "chrome"])
			assert.ok(typeof environment[key] === "string" && environment[key].trim(), `Missing ${key}`);
		for (const key of ["cores", "memory"])
			assert.ok(Number.isSafeInteger(environment[key]) && environment[key] > 0, `Invalid ${key}`);
		return result;
	};
	const baseline = read(before),
		candidate = read(after);
	assert.deepEqual(candidate.environment, baseline.environment, "Incomparable environments");
	const errors = check(summarize(candidate.samples), summarize(baseline.samples));
	if (errors.length) throw Error(errors.join("\n"));
	console.log("Performance budgets passed");
}
const [, , command, path, other] = process.argv;
if (command === "capture" && path) capture(path);
else if (command === "compare" && path && other) compare(path, other);
else throw Error("Expected capture FILE or compare BEFORE AFTER");
