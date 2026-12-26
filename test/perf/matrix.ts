// The freshness matrix: every way the issues change, seen in an independent pane. Real server, panes, browser and bd.
// A time starts when the write succeeded (coming into sight: at that moment) and ends when the status and the counts it
// affects are all rendered. No pane is refreshed or patched by the harness.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	Browser,
	callAnswer,
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { budgets } from "./budgets.ts";
import { type Fixture, seed } from "./fixtures.ts";
import { copyPlugin, projectPath } from "./pane.ts";

/**
 * How long a change whose signal was missed may take: a pane in sight looks again every 15 s without one, then has the
 * ordinary ceiling.
 */
const MISSED_MS = 15_000 + budgets.freshMs[1];

/** No wait lasts longer: a stale pane, or a step that never comes, fails the run with what the page showed. */
const GIVES_UP_MS = 30_000;

/** Parts that run alone (`SCENARIOS=pane,burst`); all of them otherwise. Only all of them judge the matrix. */
const SCENARIOS = ["sight", "idle", "external", "burst", "pane", "missed", "agent"] as const;

/** `work`'s answer; past its deadline a failure saying `what` didn't happen and what `browser` showed. */
async function bounded<T>(what: string, work: Promise<T>, browser?: Browser, ms = GIVES_UP_MS): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(async () => {
			const shown =
				browser === undefined
					? ""
					: await Promise.race([
							browser.text("[data-beads-pane]"),
							sleep(5_000, "(the page doesn't answer)", { ref: false }),
						]).catch(String);
			reject(Error(`${what}: not done after ${ms} ms. The pane showed: ${shown.slice(0, 1_500)}`));
		}, ms);
	});
	try {
		return await Promise.race([work, late]);
	} finally {
		clearTimeout(timer);
	}
}

/** `browser` with a deadline on every wait. */
const drive = (browser: Browser) => ({
	raw: browser,
	settled: (selector: string) => bounded(`waiting for ${selector}`, browser.settled(selector), browser),
	click: (selector: string) => bounded(`clicking ${selector}`, browser.click(selector), browser),
	type: (selector: string, words: string) =>
		bounded(`typing into ${selector}`, browser.type(selector, words), browser),
	enter: () => bounded("pressing Enter", browser.enter(), browser),
	wait: (expression: string) => bounded(`waiting until ${expression}`, browser.wait(expression), browser),
	open: (url: string) => bounded(`opening ${url}`, browser.open(url), browser),
	evaluate: <T>(expression: string) => bounded("evaluating in the page", browser.evaluate<T>(expression), browser),
	text: (selector: string) => bounded(`reading ${selector}`, browser.text(selector)),
});
type Driven = ReturnType<typeof drive>;

export type Result = { readonly samples: Record<string, number[]>; readonly errors: string[] };

type State = {
	/** Whether the subject is in progress. */
	readonly working: boolean;
	readonly closed: number;
	readonly total: number;
	/** The issue offered next in the epic's stream, to see a made one's own row. */
	readonly next?: string;
};

export async function matrix(fixture: Fixture, reps: number, parts: readonly string[] = SCENARIOS): Promise<Result> {
	const bd = execFileSync("which", ["bd"], { encoding: "utf8" }).trim();
	const run = promisify(execFile);
	const sandbox = mkdtempSync(join(tmpdir(), "pi-matrix-"));
	const original = process.env.PATH;
	const samples: Record<string, number[]> = {};
	const errors: string[] = [];
	const fail = (error: string) => {
		if (!errors.includes(error)) errors.push(error);
		console.error(error);
	};
	const sample = (name: string, value: number) => {
		samples[name] ??= [];
		samples[name].push(value);
		console.log(JSON.stringify({ fixture, metric: name, value: Math.round(value) }));
	};
	const browsers: Browser[] = [];
	try {
		const folder = mkdtempSync(join(sandbox, "store-"));
		const plugin = mkdtempSync(join(sandbox, "plugin-"));
		copyPlugin(plugin);
		// The fault to inject: while `deaf` exists, the signal says the same whatever is written.
		const deaf = join(sandbox, "deaf");
		const signal = readFileSync(join(plugin, "signal.ts"), "utf8");
		const read = /export async function signalOf\(.*\{\n/;
		if (!read.test(signal)) throw Error("No signal to silence");
		writeFileSync(
			join(plugin, "signal.ts"),
			`import { existsSync, readFileSync } from "node:fs";\n${signal.replace(
				read,
				(start) =>
					`${start}\tif (existsSync(${JSON.stringify(deaf)})) return readFileSync(${JSON.stringify(deaf)}, "utf8");\n`,
			)}`,
		);
		seed(fixture, folder);
		const command = async (...args: string[]) =>
			(await run(bd, args, { cwd: folder, timeout: 60_000 })).stdout.trim();
		const made = (title: string, ...more: string[]) => command("create", title, ...more, "--silent");
		const epic = await made("Matrix epic", "--type", "epic", "-p", "0");
		const anchor = await made("Matrix anchor", "--parent", epic);
		const subject = await made("Matrix subject", "--parent", epic);
		await command("update", anchor, "--status", "in_progress");

		// Only Pi's and its agent's bd invocations go through the counting wrapper.
		const log = join(sandbox, "bd.log");
		writeFileSync(log, "");
		/** When the last writing command of Pi's or its agent's ended well. */
		const written = join(sandbox, "written");
		writeFileSync(
			join(sandbox, "bd"),
			`#!/bin/sh
echo "$*" >> "${log}"
[ "$1" = --readonly ] && exec "${bd}" "$@"
"${bd}" "$@" && date +%s%3N > "${written}"
`,
			{ mode: 0o700 },
		);
		process.env.PATH = `${sandbox}:${original}`;

		const page = await bounded(
			"starting the server and its page",
			openPage({ plugins: [plugin, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context),
			undefined,
			180_000,
		);
		try {
			const observer = drive(page.browser);
			// The agent's model, there before the session is: its steps are scripted below.
			const done = (i: number) => join(sandbox, `done-${i}`);
			const go = (i: number) => join(sandbox, `go-${i}`);
			const script = Array.from({ length: reps }, (_, i) =>
				callAnswer("bash", {
					command: `bd update ${subject} --status ${i % 2 === 0 ? "in_progress" : "open"} && touch ${done(i)}; while [ ! -e ${go(i)} ]; do sleep 0.1; done`,
				}),
			);
			const pi = await bounded(
				"finding Pi",
				page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context),
			);
			await bounded(
				"making the model",
				testModelProvider(page.server, { workspace: pi, by: page.as, script: [...script, "done"] }, context),
			);
			const path = await bounded("making the project", projectPath(page, folder, ""));
			const row = `[data-beads-working="${anchor}"]`;
			await observer.open(`${page.origin}${path}`);
			await observer.settled(row);
			const token = await observer.evaluate<string>("JSON.stringify({ ...localStorage })");
			const another = async (address: string, ready: string) => {
				const started = await bounded("starting a browser", Browser.start());
				browsers.push(started);
				await bounded("sizing a browser", started.size(DESKTOP));
				const browser = drive(started);
				await browser.open(`${page.origin}/_pi-roam/signed-in`);
				await browser.evaluate(`Object.assign(localStorage, ${token})`);
				await browser.open(`${page.origin}${address}`);
				await browser.settled(ready);
				return browser;
			};

			/** Whether `browser` shows `want`; `cut`: all but the progress, which lacks the closed issues. */
			const shows = (browser: Driven, want: State) =>
				browser.evaluate<"yes" | "cut" | "no">(
					`(() => {
						const text = (selector) => {
							const found = document.querySelector(selector);
							return found?.checkVisibility() ? found.innerText : "";
						};
						const subject = document.querySelector('[data-beads-working="${subject}"]');
						const status = text('[data-beads-in-progress] h3 span').startsWith("${want.working ? 2 : 1} in progress") &&
							${want.working ? "subject?.checkVisibility() === true" : "subject === null"} &&
							${want.next === undefined ? "true" : `text('[data-beads-next="${want.next}"]') !== ""`};
						const progress = text('[data-beads-issue="${epic}"]');
						if (!status) return "no";
						if (/\\b${want.closed}\\/${want.total}\\b/.test(progress)) return "yes";
						return ${want.closed > 0} && /\\b0\\/${want.total - want.closed}\\b/.test(progress) ? "cut" : "no";
					})()`,
				);
			/** Milliseconds from `start` until every one of `browsers` shows `want`. */
			const until = async (start: number, want: State, ...seeing: Driven[]) => {
				for (const browser of seeing)
					for (let seen = await shows(browser, want); seen !== "yes"; seen = await shows(browser, want)) {
						// Past the pane's cap the closed issues are left out, so no time would make the count right.
						if (seen === "cut" && fixture === "active") {
							fail("active: progress leaves out closed issues past the pane's 5,000 cap");
							break;
						}
						if (performance.now() - start > GIVES_UP_MS)
							throw Error(
								`Stale pane, wanted ${JSON.stringify(want)}: ${(await browser.text("[data-beads-pane]")).slice(0, 1_500)}`,
							);
						await sleep(40);
					}
				return performance.now() - start;
			};
			let total = 2;
			const at = (working: boolean, closed = 0, next?: string): State => ({ working, closed, total, next });
			await until(performance.now(), at(false), observer);

			/** An external write, timed; then how long the panes take. */
			const external = async (name: string, args: string[], want: () => State, seeing = [observer]) => {
				const start = performance.now();
				const out = await command(...args);
				const done = performance.now();
				sample("contendedWriteMs", done - start);
				if (args[0] === "create") total++;
				const wanted = want();
				sample(name, await until(done, args[0] === "create" ? { ...wanted, next: out } : wanted, ...seeing));
				return out;
			};
			const status = (to: string) => ["update", subject, "--status", to];

			// Out of sight, then back. Alone, as another pane in sight would tell this one of the change.
			for (let i = 0; i < reps && parts.includes("sight"); i++) {
				const before = at(i % 2 !== 0);
				const after = at(i % 2 === 0);
				await observer.evaluate(
					`(Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }),
						document.dispatchEvent(new Event("visibilitychange")))`,
				);
				// A look under way ends first.
				await sleep(1_500);
				await command(...status(after.working ? "in_progress" : "open"));
				// Long enough for a pane in sight to have shown it.
				await sleep(4_000);
				if ((await shows(observer, before)) === "no") throw Error("A hidden pane kept reading");
				const start = performance.now();
				await observer.evaluate(
					`(delete document.visibilityState, document.dispatchEvent(new Event("visibilitychange")))`,
				);
				sample("comesIntoSight", await until(start, after, observer));
			}
			await command(...status("open"));
			await until(performance.now(), at(false), observer);

			const second = await another(path, row);
			const third = await another(path, row);
			const panes = [observer, second, third];

			// Three panes in sight and nobody writing.
			if (parts.includes("idle")) {
				await sleep(5_000);
				const from = statSync(log).size;
				await sleep(20_000);
				const idle = readFileSync(log, "utf8").slice(from).split("\n").filter(Boolean);
				sample("idleCommands20s", idle.length);
				console.error(`${fixture} idle commands, 3 panes:`, idle);
			}

			// An external command line: status, close, reopen, create; and every pane at once.
			for (let i = 0; i < reps && parts.includes("external"); i++) {
				await external("externalStatus", status("in_progress"), () => at(true));
				await external("externalClose", ["close", subject], () => at(false, 1));
				await external("externalReopen", ["reopen", subject], () => at(false));
				const id = await external(
					"externalCreate",
					["create", `Made ${i}`, "--parent", epic, "-p", "0", "--silent"],
					() => at(false),
				);
				await command("delete", id, "--force");
				total--;
				await until(performance.now(), at(false), observer);
				await external("threePanes", status("in_progress"), () => at(true), panes);
				await external("threePanes", status("open"), () => at(false), panes);
			}

			// Writes back to back, the last one in another state than most.
			for (let i = 0; i < reps && parts.includes("burst"); i++) {
				for (let each = 0; each < 6; each++) {
					const start = performance.now();
					await command(...status(each % 2 === 0 ? "in_progress" : "open"));
					sample("contendedWriteMs", performance.now() - start);
				}
				await external("burst", ["close", subject], () => at(false, 1), panes);
				await external("burstAfter", ["reopen", subject], () => at(false), panes);
			}

			// Edits in one pane, seen in another, which patches nothing.
			const base = path.replace("?", `/${subject}?`);
			const actor = await another(base, `[data-beads-detail="${subject}"] [data-beads-act="claim"]`);
			const detail = `[data-beads-detail="${subject}"]`;
			/** What `press` wrote, timed from that write's success; and from the press, for the report. */
			const edit = async (name: string, press: () => Promise<void>, want: State) => {
				rmSync(written, { force: true });
				const start = performance.now();
				await press();
				const all = await until(start, want, observer);
				const seen = Date.now();
				// bd may still be ending, its write already visible: then it took no time after the write's success.
				for (let waited = 0; !existsSync(written) || statSync(written).size === 0; waited += 10) {
					if (waited > GIVES_UP_MS) throw Error(`${name}: the write didn't succeed`);
					await sleep(10);
				}
				sample(name, Math.max(0, seen - Number(readFileSync(written, "utf8"))));
				sample("paneFromPress", all);
			};
			const press = async (name: string, act: string, want: State) => {
				const button = `${detail} [data-beads-act="${act}"]`;
				await actor.settled(`${button}:not(:disabled)`);
				await edit(name, () => actor.click(button), want);
			};
			for (let i = 0; i < reps && parts.includes("pane"); i++) {
				await press("paneClaim", "claim", at(true));
				await press("paneClose", "close", at(false, 1));
				// Past its cap the pane drops the issue it just closed, and Reopen with it.
				const offered = () =>
					actor.evaluate<boolean>(`document.querySelector('${detail} [data-beads-act="reopen"]') !== null`);
				await sleep(3_000);
				if (fixture === "active" && !(await offered())) {
					fail("active: a pane can't reopen what it closed, the issue is past the 5,000 cap");
					await command("reopen", subject);
					await until(performance.now(), at(false), observer);
				} else await press("paneReopen", "reopen", at(false));
			}
			if (parts.includes("pane")) await actor.open(`${page.origin}${path.replace("?", `/${epic}?`)}`);
			for (let i = 0; i < reps && parts.includes("pane"); i++) {
				await actor.click(`[data-beads-detail="${epic}"] [data-beads-add-here]`);
				await actor.type("[data-beads-add-form] input", `Added ${i}`);
				total++;
				await edit("paneCreate", () => actor.enter(), at(false));
				// Another pane can show it before the one that made it has bd's answer, and it takes no next one until then.
				await actor.wait(
					`/Added: Added ${i}/.test(document.querySelector("[data-beads-last]")?.textContent ?? "")`,
				);
				// The form stays for the next one.
				await actor.click("[data-beads-add-form] button[type=button]");
			}

			// The signal says nothing of the write: the regular look has to.
			for (let i = 0; i < reps && parts.includes("missed"); i++) {
				writeFileSync(deaf, `deaf-${i}`);
				// The panes hear the stuck signal and look once; the write comes after.
				await sleep(3_000);
				await external("missedSignal", status(i % 2 === 0 ? "in_progress" : "open"), () => at(i % 2 === 0));
			}
			rmSync(deaf, { force: true });
			await command(...status("open"));
			await until(performance.now(), at(false), observer);

			// An agent writes in a turn that goes on: each step waits for this harness before the next.
			const agent = parts.includes("agent");
			const choose = (selector: string, words: string) =>
				observer.evaluate(
					`[...document.querySelectorAll("${selector}")].find((e) => e.textContent.startsWith("${words}")).click()`,
				);
			if (agent) {
				await choose("button", "Choose model");
				await observer.wait("document.querySelector('[role=option]') !== null");
				await choose("[role=option]", "faux-1");
				await observer.wait("!document.body.innerText.includes('No model is chosen')");
				await observer.type("[role=textbox]", "Work on it");
				await observer.enter();
			}
			for (let i = 0; i < reps && agent; i++) {
				const start = performance.now();
				while (!existsSync(done(i))) {
					if (performance.now() - start > GIVES_UP_MS)
						throw Error(`The agent didn't write: ${await observer.text("body")}`);
					await sleep(10);
				}
				// `second` took no part in the turn; the turn can't end before `go`.
				sample("agentMidTurn", await until(performance.now(), at(i % 2 === 0), second));
				writeFileSync(go(i), "");
			}
		} finally {
			for (const browser of browsers) await bounded("closing a browser", browser.close());
			await bounded("closing the server", page.close(context));
		}
	} finally {
		process.env.PATH = original;
		rmSync(sandbox, { recursive: true, force: true });
	}
	return { samples, errors };
}

/** Each scenario's p50 and p95 against its ceilings. */
export function judge(fixture: Fixture, samples: Result["samples"]) {
	const errors: string[] = [];
	const table: Record<string, { n: number; p50: number; p95: number }> = {};
	for (const [name, values] of Object.entries(samples)) {
		const sorted = [...values].sort((a, b) => a - b);
		const p = (share: number) => Math.round(sorted[Math.ceil(sorted.length * share) - 1]!);
		const row = { n: sorted.length, p50: p(0.5), p95: p(0.95) };
		table[name] = row;
		// Holds the edit's own write too: shown, not judged.
		if (name === "paneFromPress") continue;
		const [median, tail] =
			name === "missedSignal"
				? [MISSED_MS, MISSED_MS]
				: name === "contendedWriteMs" || name === "idleCommands20s"
					? budgets[name]
					: budgets.freshMs;
		if (row.p50 > median) errors.push(`${fixture}.${name} p50: ${row.p50} > ${median}`);
		if (row.p95 > tail) errors.push(`${fixture}.${name} p95: ${row.p95} > ${tail}`);
	}
	return { table, errors };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const reps = Number(process.env.REPS ?? 5);
	const parts = process.env.SCENARIOS?.split(",") ?? [...SCENARIOS];
	if (parts.some((part) => !SCENARIOS.includes(part as never))) throw Error(`Scenarios: ${SCENARIOS.join(", ")}`);
	const errors: string[] = [];
	for (const fixture of ["small", "active"] as const) {
		if (process.env.FIXTURE && process.env.FIXTURE !== fixture) continue;
		const result = await matrix(fixture, reps, parts);
		const judged = judge(fixture, result.samples);
		console.error(fixture);
		console.table(judged.table);
		errors.push(...result.errors, ...judged.errors);
	}
	// Exits, so a wait given up on can't keep the run alive.
	if (errors.length) {
		console.error(errors.join("\n"));
		process.exit(1);
	}
	console.error(parts.length === SCENARIOS.length ? "Freshness budgets passed" : `Passed: ${parts.join(", ")} only`);
	process.exit(0);
}
