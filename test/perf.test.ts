import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { budgets, check, reported, summarize } from "./perf/budgets.ts";
import { names, rows } from "./perf/fixtures.ts";

it("exercises both sides of the old read cap and old closed text search", () => {
	assert.ok(rows("active").length > 5000);
	const history = rows("history");
	assert.equal(history.filter((r) => r.status === "open").length, 200);
	assert.equal(history.filter((r) => r.status === "closed").length, 50000);
	assert.equal(history.find((r) => r.description.includes("needle"))?.status, "closed");
});

it("rejects missing, invalid and regressed samples even within absolute limits", () => {
	const samples = names.flatMap((fixture) =>
		[...Object.keys(budgets), ...reported].flatMap((metric) => {
			if (
				["freshMs", "contendedWriteMs", "idleCommands20s"].includes(metric) &&
				fixture !== "small" &&
				fixture !== "active"
			)
				return [];
			return Array.from({ length: metric === "idleCommands20s" ? 1 : 5 }, () => ({
				fixture,
				metric,
				value: metric === "warmRows" ? 0 : 1,
			}));
		}),
	);
	const baseline = summarize(samples);
	assert.deepEqual(check(baseline, baseline), []);
	// Rows and bytes of a look are shown, and hold nothing back however they grow.
	const grown = samples.map((s) => (reported.some((metric) => metric === s.metric) ? { ...s, value: 1e9 } : s));
	assert.deepEqual(check(summarize(grown), baseline), []);
	assert.throws(() => summarize(samples.slice(1)));
	assert.throws(() => summarize([...samples, { fixture: "small", metric: "searchMs", value: NaN }]));
	const target = samples.find((s) => s.metric === "editBytes")!;
	const dir = mkdtempSync(join(tmpdir(), "prb-gate-"));
	try {
		const before = join(dir, "before.json"),
			after = join(dir, "after.json");
		const save = (path: string) =>
			writeFileSync(
				path,
				JSON.stringify({
					revision: "a".repeat(40),
					environment: {
						cpu: "test",
						bd: "test",
						chrome: "test",
						cores: 8,
						memory: 1024,
						node: "test",
						kernel: "test",
					},
					samples,
				}),
			);
		const compare = () =>
			spawnSync(process.execPath, ["test/perf/run.ts", "compare", before, after], { encoding: "utf8" });
		save(before);
		save(after);
		assert.equal(compare().status, 0);
		const incomplete = JSON.stringify({ environment: { cpu: "test", bd: "test", chrome: "test" }, samples });
		writeFileSync(before, incomplete);
		writeFileSync(after, incomplete);
		assert.notEqual(compare().status, 0);
		save(before);
		target.value = 2;
		save(after);
		const failed = compare();
		assert.equal(failed.status, 1);
		assert.match(failed.stderr, /editBytes p95: 2 > regression limit 1/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
	assert.ok(check(summarize(samples), baseline).some((error) => error.includes("regression")));
	target.value = 1000000;
	assert.ok(check(summarize(samples), summarize(samples)).some((error) => error.includes("absolute")));
});
