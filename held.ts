// The page's hold on a session's issues, as its parts call it.
import type { useHeld } from "@earendil-works/pi-roam/v1/web";
import type { Beads } from "./contract.ts";

/** What the page follows of `Beads`: nothing, it only calls it. */
export const NOTHING = [] as const;

/** `Beads` as the page's parts call it. */
export type BeadsHeld = Extract<
	ReturnType<typeof useHeld<typeof Beads, typeof NOTHING>>,
	{ kind: "ready" }
>["held"]["plain"];
