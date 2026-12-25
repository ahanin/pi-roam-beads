// The pane's keys, live only while the focus is in it and nothing is being typed: a press in the chat never reaches them.
import type { KeyboardEvent } from "react";

/** What a key asks of the pane. */
export type KeyAsk = "find" | "new" | "back" | "comment" | "edit" | "next" | "previous";

const KEYS: { readonly [Key in string]?: KeyAsk } = {
	"/": "find",
	n: "new",
	Escape: "back",
	c: "comment",
	e: "edit",
	j: "next",
	ArrowDown: "next",
	k: "previous",
	ArrowUp: "previous",
};

/** What `event` asks for; none for a key with another held, one already taken, or one typed into a field. */
export function askOf(event: KeyboardEvent<HTMLElement>): KeyAsk | undefined {
	if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing)
		return undefined;
	const { target } = event;
	if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable]") !== null)
		return undefined;
	return KEYS[event.key];
}

const seen = (root: HTMLElement, selector: string) =>
	[...root.querySelectorAll<HTMLElement>(selector)].filter((each) => each.checkVisibility());

/** Presses the first control of `selector` that shows; whether there was one. */
export function pressIn(root: HTMLElement, selector: string): boolean {
	const [control] = seen(root, selector);
	control?.click();
	return control !== undefined;
}

/** Moves the focus to the issue after or before the focused one; from elsewhere to the first or the last. */
export function moveIn(root: HTMLElement, way: "next" | "previous"): boolean {
	const rows = seen(root, "[data-beads-issue]");
	const at = rows.findIndex((row) => row.contains(document.activeElement));
	const to = way === "next" ? at + 1 : at === -1 ? rows.length - 1 : at - 1;
	const row = rows[to];
	row?.focus();
	row?.scrollIntoView({ block: "nearest" });
	return row !== undefined;
}
