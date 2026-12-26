// A program on a machine, as the pane runs it: the program itself (no shell), asking nobody anything, bounded in time and
// output.
import { type Context, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";

const STDOUT_MAX = 64 * 1024 * 1024;
const STDERR_MAX = 8 * 1024;

/** Nothing waits on a person: a sign-in git would ask for fails instead. */
const QUIET: Record<string, string> = {
	NO_COLOR: "1",
	LC_ALL: "C",
	BD_NON_INTERACTIVE: "1",
	GIT_TERMINAL_PROMPT: "0",
	GCM_INTERACTIVE: "never",
	SSH_ASKPASS_REQUIRE: "never",
};

/** What a program answered. */
export type Output = { readonly exitCode: number; readonly stdout: string; readonly stderr: string };

/** A run: its answer, the program not there, or why it did not end. */
export type Ran =
	| ({ readonly kind: "ran" } & Output)
	| { readonly kind: "missing" }
	/** Its answer passed the most asked for, and it was ended there. */
	| { readonly kind: "large" }
	| { readonly kind: "failed"; readonly why: string };

export async function run(
	env: ExecutionEnv,
	cwd: string,
	argv: readonly string[],
	timeout: number,
	context: Context,
	/** Told each line of its answer as it comes. */
	onLine?: (line: string) => void,
	/** The most bytes of answer wanted: at more the program is ended. */
	max = STDOUT_MAX,
): Promise<Ran> {
	const bounded = withCancel(context);
	const chunks: string[] = [];
	let size = 0;
	let stderr = "";
	let rest = "";
	const result = await env.exec(
		argv,
		{
			cwd,
			timeout,
			env: QUIET,
			onOutput: (text, _context, info) => {
				if (info.stream === "stderr") {
					if (stderr.length < STDERR_MAX) stderr += text;
					return;
				}
				size += Buffer.byteLength(text);
				if (onLine !== undefined) {
					const lines = (rest + text).split("\n");
					rest = lines.pop() ?? "";
					for (const line of lines) onLine(line);
				}
				if (size > max) bounded.cancel(new Error("output bound reached"));
				else chunks.push(text);
			},
		},
		bounded.context,
	);
	if (size > max) return max < STDOUT_MAX ? { kind: "large" } : { kind: "failed", why: "its answer is too large" };
	if (result.ok) return { kind: "ran", exitCode: result.value.exitCode, stdout: chunks.join(""), stderr };
	context.abortSignal?.throwIfAborted();
	if (result.error.code === "spawn_error") return { kind: "missing" };
	return { kind: "failed", why: result.error.code === "timeout" ? "it took too long" : result.error.message };
}
