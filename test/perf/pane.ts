// Both browser workloads boot the same disposable plugin, project and session.
import { copyFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, type OpenedPage } from "@earendil-works/pi-roam/v1/testing";
export function copyPlugin(plugin: string) {
	const root = fileURLToPath(new URL("../../", import.meta.url));
	for (const file of readdirSync(root))
		if (/\.(tsx?|css)$|^(package|plugin)\.json$/.test(file)) copyFileSync(join(root, file), join(plugin, file));
}
export async function projectPath(page: OpenedPage, folder: string, view: "" | "/all") {
	const by = { kind: "person", person: page.as.person } as const;
	return page.server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const home = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Home", input: { folder: ids.folder(folder) }, by },
			ctx,
		);
		const session = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: home.workspace, name: "Benchmark", input: {}, by },
			ctx,
		);
		return `/w/${pi}/${home.workspace}/${session.workspace}/-/~side/ahanin.beads.issues${view}?app=pi.coding.app`;
	}, context);
}
