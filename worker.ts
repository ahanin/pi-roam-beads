// The plugin on a session's worker: what the agent reads of a mentioned issue. It is read as the agent, with `bd` on the
// issue's machine, so an agent that may not work there gets the ids alone.
import { type Context, defineFacet, type FacetSelf } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { type Budget, type ExpandAt, type Expanded, mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { bd, READING } from "./bd.ts";
import { briefOf } from "./brief.ts";
import { IssueMention, type IssueSubject } from "./mention.ts";

export default defineFacet((_host, self: FacetSelf) => {
	mentionExpander(self, IssueMention, {
		ids: ({ machine, folder, id }) => [
			["machine", machine],
			["folder", folder],
			["issue", id],
		],
		available: async (subject, at, ctx) => ({
			kind: (await envOf(subject, at, ctx)) === undefined ? "unavailable" : "readable",
		}),
		expand: async (subject, at, budget, ctx) => {
			const env = await envOf(subject, at, ctx);
			return env === undefined
				? { kind: "unavailable", reason: "you may not work on the issue's machine" }
				: expandIssue(subject, env, budget, ctx);
		},
	});
});

/** The agent's environment on the issue's machine; none where it may not work. */
async function envOf(
	{ machine, folder }: IssueSubject,
	at: ExpandAt,
	context: Context,
): Promise<ExecutionEnv | undefined> {
	const tools = await at.tools(context);
	return tools?.location.machine === machine ? tools.env : at.envAt({ machine, folder }, context);
}

/** What the agent reads of `subject` through `env`, within `budget`. */
export async function expandIssue(
	{ folder, id }: IssueSubject,
	env: ExecutionEnv,
	budget: Budget,
	context: Context,
): Promise<Expanded> {
	const out = await bd(env, folder, [...READING, "show", id, "--include-comments", "--json"], context);
	const brief = out.exitCode === 0 ? briefOf(out.stdout, budget) : undefined;
	if (brief === undefined) return { kind: "failed", reason: `bd has no issue ${id} in ${folder}` };
	return {
		kind: "expanded",
		attributes: brief.attributes,
		content: [{ type: "text", text: brief.text }],
		...(brief.cut ? { cut: `the rest of its texts; \`bd show ${id}\` in its folder gives them` } : {}),
	};
}
