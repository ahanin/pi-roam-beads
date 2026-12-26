// Real commands through the same execution environment as a local project machine.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { commitOf, databaseOf, findIssues, listIssues } from "../../bd.ts";
import { Reader, type Source } from "../../reader.ts";
import { names, seed } from "./fixtures.ts";

const fixture = names.find((n) => n === process.env.FIXTURE);
assert.ok(fixture, "Set FIXTURE; run each fixture in a fresh process for peak RSS");
const folder = mkdtempSync(join(tmpdir(), "prb-perf-"));
try {
	seed(fixture, folder);
	const emit = (metric: string, value: number) => console.log(JSON.stringify({ fixture, metric, value }));
	const env = new NodeExecutionEnv({ cwd: folder });
	const exec = env.exec.bind(env);
	const rss = join(folder, "rss");
	let commands = 0,
		bytes = 0,
		enumerated = 0;
	env.exec = (argv, options, ctx) => {
		commands++;
		let output = "";
		return exec(
			["/usr/bin/time", "-a", "-o", rss, "-f", "%M", ...argv],
			{
				...options,
				onOutput: (chunk, c, info) => {
					if (info.stream === "stdout") {
						bytes += Buffer.byteLength(chunk);
						if (argv.includes("list")) output += chunk;
					}
					return options?.onOutput?.(chunk, c, info);
				},
			},
			ctx,
		).then((result) => {
			if (output) enumerated += JSON.parse(output).length;
			return result;
		});
	};
	const source: Source = {
		machine: "local",
		folder,
		database: (c) => databaseOf(env, folder, c),
		commit: (c) => commitOf(env, folder, c),
		list: (c) => listIssues(env, folder, c),
	};
	for (let rep = 0; rep < Number(process.env.REPS ?? 5); rep++) {
		const reader = new Reader();
		const look = async (phase: string) => {
			commands = bytes = enumerated = 0;
			const start = performance.now();
			const answer = await reader.read(source, false, context);
			emit(`${phase}Ms`, performance.now() - start);
			assert.ok(answer);
			emit(`${phase}Commands`, commands);
			if (phase === "cold") {
				emit("listRows", enumerated);
				emit("readBytes", bytes);
			}
			return answer.snapshot;
		};
		const cold = await look("cold");
		assert.equal((await look("warm")).version, cold.version);
		const title = `Edited ${rep}`;
		execFileSync("bd", ["update", "perf-00001", "--title", title], { cwd: folder, stdio: "pipe" });
		const changed = await look("refresh");
		assert.equal(changed.issues.find((i) => i.id === "perf-00001")?.title, title);
		emit("editBytes", Buffer.byteLength(JSON.stringify({ kind: "issues", ...changed })));
		const start = performance.now();
		const ids = await findIssues(env, folder, ["needle"], context);
		emit("searchMs", performance.now() - start);
		assert.equal(ids.length, 1);
		emit("readerKiB", process.resourceUsage().maxRSS);
		emit("bdKiB", Math.max(...readFileSync(rss, "utf8").trim().split("\n").map(Number)));
	}
} finally {
	rmSync(folder, { force: true, recursive: true });
}
