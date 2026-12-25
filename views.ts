// The views people keep: filters under names, one row per person and database. Server code of this plugin only: it checks
// nobody.
import { arr, type FacetHost, invalid, json, method, obj, type PiRoamPrincipal, str } from "@earendil-works/pi-roam/v1";
import { SavedView, VIEWS_MAX } from "./contract.ts";
import { messages } from "./messages.ts";
import { beadsPlugin } from "./plugin.ts";

const Views = arr(SavedView, { max: VIEWS_MAX });
const WHOSE = { person: str(), database: str() };

export const ViewsStore = beadsPlugin.local("views-store", {
	version: 1,
	params: {},
	members: {
		list: method(obj(WHOSE), Views),
		/** Keeps a view, in place of one of that name. */
		keep: method(obj({ ...WHOSE, view: SavedView })),
		drop: method(obj({ ...WHOSE, name: str() })),
	},
});

const Rows = beadsPlugin.table("views", {
	version: 1,
	columns: { person: str(), database: str(), views: json(Views, { version: 1 }) },
	key: ["person", "database"],
});

export function serveViews(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ViewsStore, (_params, self) => {
		const rows = self.table(Rows);
		return {
			list: ({ person, database }, ctx) =>
				self.tx(async (tx) => [...((await tx.get(rows, { person, database }))?.views ?? [])], ctx),
			keep: ({ person, database, view }, ctx) =>
				self.tx(async (tx) => {
					const others = ((await tx.get(rows, { person, database }))?.views ?? []).filter(
						(each) => each.name !== view.name,
					);
					if (others.length >= VIEWS_MAX)
						throw invalid("args", "beads: too many views", { message: messages.message("viewsFull", VIEWS_MAX) });
					const views = [...others, view].sort((a, b) => a.name.localeCompare(b.name));
					tx.put(rows, { person, database, views });
					return null;
				}, ctx),
			drop: ({ person, database, name }, ctx) =>
				self.tx(async (tx) => {
					const views = (await tx.get(rows, { person, database }))?.views ?? [];
					tx.put(rows, { person, database, views: views.filter((each) => each.name !== name) });
					return null;
				}, ctx),
		};
	});
}
