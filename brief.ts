// A mentioned issue as an agent reads it: how it stands as attributes, its texts and last comments as Markdown, within what
// a message may take. Pure, so it is tested alone.
import { parseHeld, parseShow } from "./parse.ts";

/** The latest comments that go along. */
const COMMENTS = 5;

export function briefOf(
	json: string,
	budget: { readonly bytes: number; readonly lines: number },
): { readonly attributes: [string, string][]; readonly text: string; readonly cut: boolean } | undefined {
	const held = parseHeld(json);
	const texts = parseShow(json);
	if (held === undefined || texts === undefined) return undefined;
	const { fields, status, assignee, priority, parent, labels } = held;
	const attributes = (
		[
			["title", fields.title],
			["type", fields.type],
			["status", status],
			["priority", `P${priority}`],
			["assignee", assignee],
			["parent", parent],
			["labels", labels.join(", ")],
			["due", fields.due],
		] satisfies [string, string][]
	).filter(([, value]) => value !== "") as [string, string][];
	const parts = (
		[
			["Description", texts.description],
			["Acceptance criteria", texts.acceptance],
			["Design", texts.design],
			["Notes", texts.notes],
			["Close reason", texts.closeReason],
		] as const
	)
		.filter(([, text]) => text !== "")
		.map(([title, text]) => `## ${title}\n\n${text}`);
	const comments = texts.comments.slice(-COMMENTS).map(({ author, at, text }) => `### ${author}, ${at}\n\n${text}`);
	if (comments.length > 0) parts.push(`## Comments\n\n${comments.join("\n\n")}`);
	const whole = parts.length === 0 ? "(no description)" : parts.join("\n\n");
	const text = within(whole, budget);
	return { attributes, text, cut: text !== whole || texts.comments.length > COMMENTS || !texts.whole };
}

/** The start of `text` within `lines` and `bytes` of UTF-8, never half a character. */
function within(text: string, { bytes, lines }: { readonly bytes: number; readonly lines: number }): string {
	const kept = text.split("\n").slice(0, Math.max(0, lines)).join("\n");
	const encoded = new TextEncoder().encode(kept);
	if (encoded.length <= bytes) return kept;
	return new TextDecoder().decode(encoded.subarray(0, Math.max(0, bytes)), { stream: true });
}
