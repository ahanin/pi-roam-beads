// Real commands through the same execution environment as a local project machine.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { listIssues } from "../../active.ts";
import { commitOf, databaseOf } from "../../bd.ts";
import { answerOf } from "../../delta.ts";
import { findIssues } from "../../pages.ts";
import { Reader, type Source } from "../../reader.ts";
import type { Metric } from "./budgets.ts";
import { type Fixture, needle } from "./fixtures.ts";
export async function measure(fixture: Fixture, folder: string, rep: number) {
	const emit = (metric: Metric, value: number) => console.log(JSON.stringify({ fixture, metric, value }));
	const env = new NodeExecutionEnv({ cwd: folder });
	const exec = env.exec.bind(env);
	const rss = join(folder, `rss-${rep}`);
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
						output += chunk;
					}
					return options?.onOutput?.(chunk, c, info);
				},
			},
			ctx,
		).then((result) => {
			if (output) {
				const data = JSON.parse(output);
				if (Array.isArray(data)) enumerated += data.length;
			}
			return result;
		});
	};
	const source: Source = {
		machine: "local",
		folder,
		database: (c) => databaseOf(env, folder, c),
		state: (c) => commitOf(env, folder, c),
		list: (c, had) => listIssues(env, folder, c, had),
	};

	const reader = new Reader();
	const look = async (phase: "cold" | "warm" | "refresh") => {
		commands = bytes = enumerated = 0;
		const start = performance.now();
		const answer = await reader.read(source, false, context);
		emit(`${phase}Ms`, performance.now() - start);
		assert.ok(answer);
		emit(`${phase}Commands`, commands);
		emit(`${phase}Rows`, enumerated);
		emit(`${phase}Bytes`, bytes);
		return answer.snapshot;
	};
	const cold = await look("cold");
	assert.equal((await look("warm")).version, cold.version);
	const title = `Edited ${rep}`;
	execFileSync("bd", ["update", "perf-00001", "--title", title], { cwd: folder, stdio: "pipe" });
	const changed = await look("refresh");
	assert.equal(changed.issues.find((i) => i.id === "perf-00001")?.title, title);
	emit("editBytes", Buffer.byteLength(JSON.stringify(answerOf(changed, cold.version))));
	const start = performance.now();
	commands = bytes = enumerated = 0;
	const found = await findIssues(env, folder, ["needle"], context, undefined, changed.statuses);
	const ids = found.issues.map((issue) => issue.id);
	emit("searchMs", performance.now() - start);
	emit("searchRows", enumerated);
	emit("searchBytes", bytes);
	emit("searchCommands", commands);
	assert.deepEqual(ids, [needle(fixture)]);
	emit("readerKiB", process.resourceUsage().maxRSS);
	emit("bdKiB", Math.max(...readFileSync(rss, "utf8").trim().split("\n").map(Number)));
}
