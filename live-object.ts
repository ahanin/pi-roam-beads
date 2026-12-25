// `LiveProject` on the server: a project's live state, followed from `Projects` for as long as a page holds it, by a caller
// who may use the machine there.
import { allow, deny, type FacetHost, type FollowObserver, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal } from "@earendil-works/pi-roam/v1/server";
import { placeAccess } from "@earendil-works/pi-roam/v1/server/files";
import { type Live, LiveProject } from "./contract.ts";
import type { Projects } from "./live.ts";
import { messages } from "./messages.ts";

const MAY = allow({});
const MAY_NOT = deny("beads: needs Use on the machine", messages.message("needsUse"));

export function serveLive(host: FacetHost<PiRoamPrincipal>, projects: Projects): void {
	host.serve(
		LiveProject,
		({ machine, folder }, _principal, _admitted, self) => ({
			now: self.follow(async (observer: FollowObserver<Live>, ctx) => {
				const place = { machine, folder };
				const detach = projects.watch(place, (value) =>
					observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, ctx),
				);
				return { value: projects.of(place), detach };
			}),
		}),
		{
			admit: ({ session, machine }, principal, self) =>
				self.derive(
					[placeAccess({ workspace: session, machine }, callerOfPrincipal(principal), self)],
					([access]) => (access.kind === "use" ? MAY : MAY_NOT),
				),
		},
	);
}
