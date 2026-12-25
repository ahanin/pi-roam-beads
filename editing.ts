// Making, editing, relating and deleting issues, as `Beads` says: under the person's name and never over what somebody else
// wrote meanwhile. A field is compared with what the person saw and written under the issue's revision. Labels and
// relations have no such guard in bd, so only what is put on and taken off is written, never a whole list.
import type { Context } from "@earendil-works/pi-roam/v1";
import { actOn, heldNow, refused, undoOn, write } from "./acting.ts";
import { bd, failed, parsed, READING, wordsOf } from "./bd.ts";
import type { Edit, EditField, Named, Relabel, Relate } from "./contract.ts";
import { messages } from "./messages.ts";
import { parseDoomed, parseHeld } from "./parse.ts";
import type { Site } from "./sharing.ts";

const WRITE_MS = 60_000;

/** One argument of a program may hold 128 KiB on Linux; some room is left. */
const ARGUMENT_BYTES = 120_000;

const FLAGS = {
	title: "title",
	type: "type",
	description: "description",
	acceptance: "acceptance",
	design: "design",
	notes: "notes",
	due: "due",
	estimate: "estimate",
	spec: "spec-id",
	external: "external-ref",
} as const satisfies Record<EditField, string>;

/** The flags that write `to` into `field`; bd wants a word of its own to empty some. */
function flagsOf(field: EditField, to: string): string[] {
	if (field === "notes") return to === "" ? ["--clear-notes"] : [`--notes=${to}`, "--force"];
	if (field === "estimate") return [`--estimate=${to === "" ? 0 : to}`];
	if (field === "description" && to === "") return ["--description=", "--allow-empty-description"];
	return [`--${FLAGS[field]}=${to}`];
}

const FORMS: Partial<Record<EditField, RegExp>> = {
	title: /\S/,
	type: /^[a-z][a-z0-9_-]*$/,
	due: /^(\d{4}-\d{2}-\d{2})?$/,
	estimate: /^([1-9]\d{0,6})?$/,
};

/** How often a write is tried again where another change of the issue, not of this field, came between. */
const TRIES = 3;

export async function editOn(site: Site, { id, field, from, to }: Edit, context: Context): Promise<void> {
	if (FORMS[field]?.test(to) === false) throw refused(`no ${field}`, messages.message("editInvalid"));
	if (Buffer.byteLength(to) > ARGUMENT_BYTES) throw refused("too long", messages.message("editTooLong"));
	for (let tried = 1; ; tried++) {
		const now = await heldNow(site, id, context);
		if (now.fields[field] !== from) throw refused("changed meanwhile", messages.message("editChanged"));
		const args = ["update", id, ...flagsOf(field, to), `--if-revision=${now.revision}`];
		// bd's `--force`, which replacing notes needs, would also pass over a claim, were one touched here: none is.
		const out = await bd(site.env, site.folder, ["--sandbox", `--actor=${site.actor}`, ...args], context, WRITE_MS);
		if (out.exitCode === 0) return;
		if (out.exitCode !== 13 || tried === TRIES) throw failed(wordsOf(out));
	}
}

export async function relabelOn(site: Site, { id, add, remove }: Relabel, context: Context): Promise<Relabel> {
	const has = new Set((await heldNow(site, id, context)).labels);
	const on = [...new Set(add)].filter((label) => !has.has(label));
	const off = [...new Set(remove)].filter((label) => has.has(label));
	const flags = [...on.map((label) => `--add-label=${label}`), ...off.map((label) => `--remove-label=${label}`)];
	if (flags.length > 0) await write(site, ["update", id, ...flags], context);
	return { id, add: on, remove: off };
}

/** Changes a relation; what takes it back. */
export async function relateOn(site: Site, relate: Relate, context: Context): Promise<Relate> {
	const run = async (args: readonly string[]) => {
		const out = await bd(site.env, site.folder, ["--sandbox", `--actor=${site.actor}`, ...args], context, WRITE_MS);
		if (out.exitCode === 0) return;
		const words = out.stderr + out.stdout;
		if (/create a cycle/i.test(words)) throw refused("a cycle", messages.message("relateCycle"));
		if (/already exists with type/i.test(words)) throw refused("related already", messages.message("relateAlready"));
		throw failed(wordsOf(out));
	};
	switch (relate.kind) {
		case "add": {
			const { from, to, type } = relate;
			if (from === to) throw refused("itself", messages.message("relateItself"));
			await heldNow(site, from, context);
			await heldNow(site, to, context);
			await run(type === "relates-to" ? ["dep", "relate", from, to] : ["dep", "add", from, to, `--type=${type}`]);
			return { ...relate, kind: "remove" };
		}
		case "remove": {
			const { from, to, type } = relate;
			await heldNow(site, from, context);
			if (to.startsWith("-")) throw refused("no issue", messages.message("noIssue", to));
			await run(type === "relates-to" ? ["dep", "unrelate", from, to] : ["dep", "remove", from, to]);
			return { ...relate, kind: "add" };
		}
		case "move": {
			const { id, was, to } = relate;
			if ((await heldNow(site, id, context)).parent !== was)
				throw refused("changed meanwhile", messages.message("changedMeanwhile"));
			if (to !== "") await heldNow(site, to, context);
			await run(["update", id, `--parent=${to}`]);
			return { kind: "move", id, was: to, to: was };
		}
		case "close": {
			const { id, to, as, seen } = relate;
			if (id === to) throw refused("itself", messages.message("relateItself"));
			await heldNow(site, to, context);
			const now = await heldNow(site, id, context);
			if (now.status !== seen.status || now.assignee !== seen.assignee)
				throw refused("changed meanwhile", messages.message("changedMeanwhile"));
			// Closed by the pane's own rules first: bd's commands for this ask nothing about who holds it or what is under it.
			const closed = await actOn(site, id, seen, { kind: "close", reason: "" }, context);
			if (closed.kind === "held") throw refused("held", messages.message("relateHeld", closed.by));
			await run(["dep", "add", id, to, `--type=${as}`]);
			if (closed.undo === null) throw refused("no undo", messages.message("changedMeanwhile"));
			return { kind: "reopen", to, undo: closed.undo };
		}
		case "reopen": {
			const { to, undo } = relate;
			await undoOn(site, undo, context);
			await run(["dep", "remove", undo.id, to]);
			return relate;
		}
	}
}

export async function create(
	site: Site,
	want: { readonly title: string; readonly type: string; readonly priority: number; readonly parent: string },
	context: Context,
): Promise<{ id: string; revision: string }> {
	const title = want.title.trim();
	if (title === "") throw refused("no title", messages.message("editInvalid"));
	if (want.parent !== "") await heldNow(site, want.parent, context);
	const out = await bd(
		site.env,
		site.folder,
		[
			"--sandbox",
			`--actor=${site.actor}`,
			"create",
			`--title=${title}`,
			`--type=${want.type}`,
			`--priority=${want.priority}`,
			...(want.parent === "" ? [] : [`--parent=${want.parent}`]),
			"--json",
		],
		context,
		WRITE_MS,
	);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	const { id } = parsed(() => JSON.parse(out.stdout) as { id: string });
	return { id, revision: (await heldNow(site, id, context)).revision };
}

export async function uncreate(site: Site, id: string, revision: string, context: Context): Promise<void> {
	const now = await heldNow(site, id, context);
	const doomed = await doomedIds(site, id, context);
	if (now.revision !== revision || now.comments > 0 || doomed.length > 1)
		throw refused("changed since", messages.message("undoTooLate"));
	await write(site, ["delete", id, "--force"], context);
}

/** The ids deleting `id` with all under it would delete, itself first. */
async function doomedIds(site: Site, id: string, context: Context): Promise<string[]> {
	await heldNow(site, id, context);
	// Without `--force` it only says what it would do.
	const out = await bd(site.env, site.folder, ["--sandbox", "delete", id, "--cascade", "--json"], context);
	if (out.exitCode !== 0) throw failed(wordsOf(out));
	return parsed(() => parseDoomed(out.stdout));
}

export async function doomedBy(site: Site, id: string, context: Context): Promise<Named[]> {
	const ids = await doomedIds(site, id, context);
	const named: Named[] = [];
	for (const each of ids) {
		const out = await bd(site.env, site.folder, [...READING, "show", each, "--json"], context);
		named.push({
			id: each,
			title: (out.exitCode === 0 ? parsed(() => parseHeld(out.stdout))?.fields.title : "") ?? "",
		});
	}
	return named;
}

export async function removeAll(site: Site, id: string, seen: readonly string[], context: Context): Promise<void> {
	const ids = await doomedIds(site, id, context);
	const agreed = new Set(seen);
	if (ids.length !== agreed.size || ids.some((each) => !agreed.has(each)))
		throw refused("something else would go", messages.message("removeChanged"));
	await write(site, ["delete", id, "--cascade", "--force"], context);
}
