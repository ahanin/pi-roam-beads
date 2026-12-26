// Real commands through the same execution environment as a local project machine.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { listIssues } from "../../active.ts";
import { commitOf, databaseOf } from "../../bd.ts";
import { completion } from "../../complete.ts";
import { answerOf } from "../../delta.ts";
import { findIssues } from "../../pages.ts";
import { Reader, type Source } from "../../reader.ts";
import type { Metric, Reported } from "./budgets.ts";
import { type Fixture, needle } from "./fixtures.ts";
export async function measure(fixture: Fixture, folder: string, rep: number) {
	const emit = (metric: Metric | Reported, value: number) => console.log(JSON.stringify({ fixture, metric, value }));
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
		complete: (held, touched, c) => completion(env, folder, held, touched, c),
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
	/** What follows the last look, until it is done; only a large store's is reported. */
	const behind = async (phase: "cold" | "edit") => {
		commands = bytes = enumerated = 0;
		const start = performance.now();
		await reader.idle();
		if (cold.large !== true) return;
		emit(`${phase}BackgroundMs`, performance.now() - start);
		emit(`${phase}BackgroundCommands`, commands);
		emit(`${phase}BackgroundRows`, enumerated);
		emit(`${phase}BackgroundBytes`, bytes);
	};
	const current = async () => (await reader.read(source, false, context))!.snapshot;
	await behind("cold");
	const whole = await current();
	const title = `Edited ${rep}`;
	execFileSync("bd", ["update", "perf-00001", "--title", title], { cwd: folder, stdio: "pipe" });
	const changed = await look("refresh");
	assert.equal(changed.issues.find((i) => i.id === "perf-00001")?.title, title);
	emit("editBytes", Buffer.byteLength(JSON.stringify(answerOf(changed, whole.version))));
	await behind("edit");
	// An open issue the first look didn't have.
	const first = new Set(cold.issues.map((issue) => issue.id));
	const outside = (await current()).issues.find((issue) => issue.category !== "done" && !first.has(issue.id));
	/** Milliseconds from a write's success until the reader has it, the wait for a pane's signal left out. */
	const visible = async (metric: Reported, args: string[], shows: (labels: string[], title: string) => boolean) => {
		execFileSync("bd", args, { cwd: folder, stdio: "pipe" });
		const written = performance.now();
		const has = (issues: readonly { id: string; labels: string[]; title: string }[]) => {
			const issue = issues.find((each) => each.id === outside!.id);
			return issue !== undefined && shows(issue.labels, issue.title);
		};
		if (!has((await current()).issues)) {
			await reader.idle();
			assert.ok(has((await current()).issues), `${metric}: not read`);
		}
		emit(metric, performance.now() - written);
		await reader.idle();
	};
	if (outside !== undefined) {
		const name = `Outside ${rep}`;
		await visible("outsideVisibleMs", ["update", outside.id, "--title", name], (_, title) => title === name);
		const label = `seen-${rep}`;
		await visible("outsideLabelVisibleMs", ["label", "add", outside.id, label], (labels) => labels.includes(label));
	}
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
