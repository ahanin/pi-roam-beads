// `Beads { session }` on the server, for a person or an agent present in the session. Each call checks what the caller
// reaches on the machine at the session now: it runs `bd` there, so Use (an agent: Work) is needed, Read is refused.
import {
	type Admission,
	type AdmitSelf,
	allow,
	type Ctx,
	defineFacet,
	deny,
	type FolderPath,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import type { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, type ExecutionEnv, givesTo, placedFolder, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { commitOf, databaseOf, listIssues, showIssue } from "./bd.ts";
import { Beads } from "./contract.ts";
import { messages } from "./messages.ts";
import { Reader } from "./reader.ts";

export default defineFacet((host) => {
	// Shared by every session: who may read is checked at each call, before it.
	const reader = new Reader();
	host.serve(
		Beads,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			/** `at`'s machine and folder, once the caller may use them. */
			const placed = async (
				{ machine, folder }: LocationInput,
				ctx: Ctx,
			): Promise<{ readonly env: ExecutionEnv; readonly folder: FolderPath }> => {
				const reach = await placeReachNow(things, { workspace: session, machine }, caller, ctx);
				if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
				if (reach.kind === "read")
					throw forbidden("beads: needs Use on the machine", { message: messages.message("needsUse") });
				let on: MachineHost | undefined;
				try {
					on = await reachMachine(things, keep.value, session, machine, ctx);
				} catch (error) {
					ctx.abortSignal?.throwIfAborted();
					throw unreachable(String(error));
				}
				if (on === undefined) throw unreachable(`no machine ${machine}`);
				const full = await placedFolder(on.env, folder, ctx);
				if (!full.ok)
					throw invalid("args", `beads: no folder ${folder}`, { message: messages.message("noFolder", folder) });
				return { env: on.env, folder: full.value };
			};
			return {
				list: async ({ at, known, fresh }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					const snapshot = await reader.read(
						{
							machine: at.machine,
							folder,
							database: (context) => databaseOf(env, folder, context),
							commit: (context) => commitOf(env, folder, context),
							list: (context) => listIssues(env, folder, context),
						},
						fresh ?? false,
						ctx,
					);
					if (snapshot === undefined) return { kind: "none" };
					if (snapshot.version === known) return { kind: "same" };
					return { kind: "issues", ...snapshot };
				},
				show: async ({ at, id }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					return showIssue(env, folder, id, ctx);
				},
			};
		},
		{ admit: admitPresent },
	);
});

function unreachable(why: string) {
	return invalid("args", `beads: the machine can't be reached: ${why}`, { message: messages.message("unreachable") });
}

const NOT_HERE: Admission<never> = deny("beads: not present in this session", messages.message("notPresent"));
const PRESENT: Admission<Record<string, never>> = allow({});

/** The admission of a caller present in the session, live. */
function admitPresent(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? PRESENT : NOT_HERE));
}
