// The plugin's one setting on the server: whether people may change issues, setup and sharing from the pane.
import {
	bool,
	eq,
	type FacetHost,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	str,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { SettingsKind } from "./contract.ts";
import { beadsPlugin } from "./plugin.ts";

/** The setting, one row for the Pi; without one, changes are on. */
export const SettingsStore = beadsPlugin.local("settings-store", {
	version: 1,
	params: {},
	members: {
		rows: queries(obj({ changes: bool() }), { one: obj({}) }),
		changes: method(obj({}), bool()),
		set: method(obj({ changes: bool() })),
	},
});

const Rows = beadsPlugin.table("settings", {
	version: 1,
	columns: { one: str(), changes: bool() },
	key: ["one"],
});

export function serveSettings(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(SettingsStore, (_params, self) => {
		const rows = self.table(Rows);
		return {
			rows: self.queries(
				rows,
				{ map: ({ changes }) => ({ changes }), reads: ["changes"] },
				{ one: (_args: Record<string, never>) => query(Rows).where((row) => eq(row.one, "pi")) },
			),
			changes: (_args, ctx) => self.tx(async (tx) => (await tx.get(rows, { one: "pi" }))?.changes ?? true, ctx),
			set: ({ changes }, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, { one: "pi", changes });
					return null;
				}, ctx),
		};
	});
	thingServer(host, SettingsKind, {
		implement: ({ self }) => {
			const store = self.get(SettingsStore, {});
			return {
				changes: () =>
					self.derive(
						[self.liveQuery(store.rows.one, {}, { first: 1 })],
						([{ rows }]) => rows[0]?.changes ?? true,
					),
				setChanges: ({ on }, ctx) => store.set({ changes: on }, ctx),
			};
		},
	});
}
