// The Beads pane's token on the page: its piece of the address is the issue it shows (none: the lists).
import { plugin } from "@earendil-works/pi-roam/v1/web";

const beadsWeb = plugin("roamer.beads");

/** The Beads pane, a side entry of a session view, at an issue's id or at the lists. */
export const BeadsPaneToken = beadsWeb.sidePart<string | undefined>("issues");
