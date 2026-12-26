import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { names, repetitions, seed } from "./fixtures.ts";

const fixture = names.find((n) => n === process.env.FIXTURE);
assert.ok(fixture, "Set FIXTURE");
const folder = mkdtempSync(join(tmpdir(), "prb-perf-"));
try {
	seed(fixture, folder);
	const reps = repetitions();
	for (let i = 0; i < reps; i++)
		execFileSync(
			process.execPath,
			[
				"--import",
				"@earendil-works/pi-roam/v1/testing/register",
				"--input-type=module",
				"-e",
				`import {measure} from './test/perf/read-sample.ts'; await measure(${JSON.stringify(fixture)},${JSON.stringify(folder)},${i});`,
			],
			{ stdio: "inherit" },
		);
} finally {
	rmSync(folder, { force: true, recursive: true });
}
