// Changing one issue, as `Beads.act` says: under the person's name, only while the issue is as they saw it, and with what
// takes it back. What bd refuses (open children, a blocker) stays refused; the one check the person may pass over is that
// somebody else holds the issue, and that not with bd's `--force`, which would pass over the others too.
import { type Context, invalid, type MessageData } from "@earendil-works/pi-roam/v1";
import { bd, failed, parsed, READING, wordsOf } from "./bd.ts";
import type { Act, Acted, Seen, Undo } from "./contract.ts";
import { messages } from "./messages.ts";
import { parseHeld } from "./parse.ts";
import type { Output } from "./run.ts";
import type { Site } from "./sharing.ts";

const WRITE_MS = 60_000;

/** An issue as a write finds it. */
export type Held = NonNullable<ReturnType<typeof parseHeld>>;

export const refused = (words: string, message: MessageData) => invalid("args", `beads: ${words}`, { message });

export async function heldNow({ env, folder }: Site, id: string, context: Context): Promise<Held> {
	// An id starts with a letter or digit, so it is never read as an option.
	const known = /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(id);
	const out = known ? await bd(env, folder, [...READING, "show", id, "--json"], context) : undefined;
	const held = out?.exitCode === 0 ? parsed(() => parseHeld(out.stdout)) : undefined;
	if (held === undefined) throw refused(`no issue ${id}`, messages.message("noIssue", id));
	return held;
}

/** Runs one write; its refusal in the page's words where they are known. */
export async function write({ env, folder, actor }: Site, args: readonly string[], context: Context): Promise<void> {
	const out = await bd(env, folder, ["--sandbox", `--actor=${actor}`, ...args], context, WRITE_MS);
	if (out.exitCode !== 0) throw refusalOf(out);
}

function refusalOf(out: Output) {
	const words = out.stderr + out.stdout;
	const children = /(\d+) open child issue/.exec(words)?.[1];
	if (children !== undefined) return refused("open children", messages.message("refusedChildren", Number(children)));
	const blockers = /is blocked by \[([^\]]*)\]/.exec(words)?.[1];
	if (blockers !== undefined)
		return refused("blocked", messages.message("refusedBlocked", blockers.replaceAll(" ", ", ")));
	if (out.exitCode === 13 || /already claimed|precondition failed/.test(words))
		return refused("changed meanwhile", messages.message("changedMeanwhile"));
	return failed(wordsOf(out));
}

/** Does `act` to issue `id`, which the person saw as `seen`. */
export async function actOn(site: Site, id: string, seen: Seen, act: Act, context: Context): Promise<Acted> {
	const now = await heldNow(site, id, context);
	// A comment says something whatever happened since; everything else decides on what was seen.
	if (
		act.kind !== "comment" &&
		(now.status !== seen.status || now.assignee !== seen.assignee || now.priority !== seen.priority)
	)
		throw refused("changed meanwhile", messages.message("changedMeanwhile"));
	const as = `--if-revision=${now.revision}`;
	const others = now.assignee !== "" && now.assignee !== site.actor;
	const close = (reason: string) =>
		write(
			site,
			// bd's close refuses what another holds; an update to closed doesn't, and still minds children and blockers.
			others
				? ["update", id, "--status=closed", as]
				: ["close", id, ...(reason === "" ? [] : [`--reason=${reason}`]), as],
			context,
		);
	const comment = (text: string) => write(site, ["comment", id, "--", text], context);
	switch (act.kind) {
		case "comment":
			await comment(act.text);
			return { kind: "done", undo: null };
		case "answer":
			// As `bd human respond` does it, but guarded. The answer first: a question closed without one helps nobody.
			await comment(`Response: ${act.text}`);
			try {
				await close("Responded");
			} catch (error) {
				context.abortSignal?.throwIfAborted();
				throw refused(`answered, not closed: ${String(error)}`, messages.message("answeredNotClosed"));
			}
			break;
		case "approve":
			if (now.type !== "gate") throw refused("no gate", messages.message("changedMeanwhile"));
			await write(site, ["gate", "resolve", id, `--reason=Approved by ${site.actor}`], context);
			break;
		case "dismiss":
			await close("Dismissed");
			break;
		case "claim":
			if (others) throw refused("assigned elsewhere", messages.message("changedMeanwhile"));
			await write(site, ["update", id, "--claim"], context);
			break;
		case "release":
			await write(site, ["unclaim", id, `--if-assignee=${now.assignee}`], context);
			break;
		case "close":
			if (now.status === "in_progress" && others && act.over !== true) return { kind: "held", by: now.assignee };
			await close(act.reason);
			// An update to closed takes no reason.
			if (others && act.reason !== "") await comment(`Closed: ${act.reason}`);
			break;
		case "reopen":
			await write(site, ["reopen", id, as], context);
			break;
		case "defer":
			await write(site, ["update", id, `--defer=${act.until}`, as], context);
			break;
		case "comeBack":
			await write(site, ["update", id, "--defer=", "--status=open", as], context);
			break;
		case "assign":
			await write(site, ["update", id, `--assignee=${act.to}`, as], context);
			break;
		case "priority":
			await write(site, ["update", id, `--priority=${act.to}`, as], context);
			break;
	}
	const { revision: after } = await heldNow(site, id, context);
	const { status, assignee, priority, defer } = now;
	return { kind: "done", undo: { id, after, status, assignee, priority, defer } };
}

/** Takes an act back: the issue as it was, unless it changed again since. */
export async function undoOn(site: Site, undo: Undo, context: Context): Promise<void> {
	const now = await heldNow(site, undo.id, context);
	if (now.revision !== undo.after) throw refused("changed since", messages.message("undoTooLate"));
	const back: string[] = [];
	if (now.status !== undo.status) back.push(`--status=${undo.status}`);
	if (now.assignee !== undo.assignee) back.push(`--assignee=${undo.assignee}`);
	if (now.priority !== undo.priority) back.push(`--priority=${undo.priority}`);
	if (now.defer !== undo.defer) back.push(`--defer=${undo.defer}`);
	if (back.length > 0) await write(site, ["update", undo.id, ...back, `--if-revision=${now.revision}`], context);
}
