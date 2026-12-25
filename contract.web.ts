// The Beads pane's token on the page: its piece of the address is the issue it shows (none: the lists).
import { plugin } from "@earendil-works/pi-roam/v1/web";

const beadsWeb = plugin("roamer.beads");

/** The Beads pane, a side entry of a session view, at an issue's id or at the lists. */
export const BeadsPaneToken = beadsWeb.sidePart<string | undefined>("issues");

// The pane's pages, in the place of an issue's id: bd's ids all hold a dash.
/** All issues. */
export const ALL = "all";
/** All issues, the search field focused. */
export const FIND = "find";
/** The Now page, the form for a new issue open. */
export const NEW = "new";
/** Sharing. */
export const SHARING = "sharing";
