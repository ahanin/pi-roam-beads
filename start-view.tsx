// What the pane shows where there are no issues: bd not installed, how to set issues up, or how to get those the project's
// remote holds. Everything setup does to the project is said before the button that does it.
import { Button, Checkbox, Heading, Input, Radio, SelectionControlAndLabel, Text } from "@earendil-works/elanor-react";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useAction, useMessages, useMessageText } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import styles from "./beads.module.css";
import type { Live, Start } from "./contract.ts";
import type { BeadsHeld } from "./held.ts";
import { messages } from "./messages.ts";
import { Progress } from "./progress.tsx";
import { useRead } from "./use-issues.ts";

const INSTALL_PAGE = "https://github.com/gastownhall/beads#installation";

/** bd isn't on the machine: its own page, and a request to hand to the agent. */
export function Missing({ onRetry }: { readonly onRetry: () => void }) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.page} data-beads-missing="">
			<Text>{t("startMissing")}</Text>
			<div className={styles.actions}>
				<CopyRequest text={t("startRequest")} />
				<Button hierarchy="secondary" onClick={onRetry}>
					{t("tryAgain")}
				</Button>
			</div>
			<a href={INSTALL_PAGE} rel="noreferrer" target="_blank">
				{t("startInstall")}
			</a>
		</div>
	);
}

/** Copies a request the person can send the agent in the chat. */
export function CopyRequest({ text }: { readonly text: string }) {
	const { t } = useMessages(messages);
	const [copied, setCopied] = useState(false);
	return (
		<Button
			hierarchy="secondary"
			onClick={() => {
				void navigator.clipboard.writeText(text).then(
					() => setCopied(true),
					() => setCopied(false),
				);
			}}
		>
			{copied ? t("copied") : t("startCopyRequest")}
		</Button>
	);
}

type StartProps = {
	readonly beads: BeadsHeld;
	/** The project as the server knows it: a setup may be under way there, whoever started it. */
	readonly live: Live | undefined;
	readonly location: Location;
	/** Issues are there now. */
	readonly onDone: () => void;
};

/** Setting up issues where the conversation works. */
export function StartHere({ beads, live, location, onDone }: StartProps) {
	const { t } = useMessages(messages);
	const [asked, setAsked] = useState(0);
	const { value: start, error } = useRead(asked, (ctx) => beads.start({ at: location }, ctx));
	const again = () => setAsked((count) => count + 1);
	if (live?.running != null)
		return (
			<div className={styles.page} data-beads-setting-up="">
				<Progress running={live.running} />
			</div>
		);
	if (start === undefined)
		return (
			<div className={styles.page}>
				{error === undefined ? <Text className={styles.note}>{t("loading")}</Text> : <ErrorLine text={error} />}
				{error === undefined ? null : (
					<Button className={styles.start} hierarchy="secondary" onClick={again}>
						{t("tryAgain")}
					</Button>
				)}
			</div>
		);
	return <StartForm beads={beads} live={live} location={location} onAgain={again} onDone={onDone} start={start} />;
}

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

function StartForm({
	beads,
	live,
	location,
	onDone,
	onAgain,
	start,
}: StartProps & { readonly start: Start; readonly onAgain: () => void }) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [audience, setAudience] = useState<"everyone" | "me">("everyone");
	const [agents, setAgents] = useState(true);
	const [name, setName] = useState(start.name);
	const worded = useMessageText();
	const failed = live?.outcome?.failed;
	const lastFailure = failed == null ? undefined : worded(failed);
	const nameId = useId();
	const nameLine = useId();
	// Their settings came with the project, or its remote holds them: nothing is left to choose but for whom.
	const joins = start.configured || start.holds === "issues";
	const everyone = audience === "everyone";
	const unknown = start.holds === "unknown";
	const stop =
		start.place === "home"
			? t("startHome")
			: start.place === "worktree"
				? t("startWorktree")
				: start.swept.length > 0 && everyone && !start.configured
					? t("startSwept", start.swept.join(", "))
					: undefined;
	const submit = async () => {
		const result = await action.run((ctx) =>
			beads.setUp(
				{ at: location, audience, agents: everyone && agents, name: joins ? start.name : name, unseen: unknown },
				ctx,
			),
		);
		if (result.kind === "done") onDone();
	};
	return (
		<form
			className={styles.page}
			data-beads-start={joins ? "join" : "new"}
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<Heading level={2}>{joins ? t("startThere") : t("startNone")}</Heading>
			<Text>
				{!joins ? t("startNoneLine") : start.remote === "" ? null : t("startThereLine", start.remote)}
				<span className={styles.line}>{t("startWhere", start.root)}</span>
			</Text>
			{!start.mayChange ? (
				<Text className={styles.note}>{t("readOnlyHere")}</Text>
			) : (
				<>
					{start.configured || start.place !== "ok" ? null : (
						<Radio.Group
							aria-label={t("startWho")}
							className={styles.part}
							onValueChange={(value) => setAudience(value === "me" ? "me" : "everyone")}
							value={audience}
						>
							<h3 className={styles.heading}>{t("startWho")}</h3>
							{(["everyone", "me"] as const).map((each) => (
								<SelectionControlAndLabel
									control={
										<Radio.Root data-beads-audience={each} value={each}>
											<Radio.Indicator />
										</Radio.Root>
									}
									key={each}
								>
									{each === "everyone" ? t("startEveryone") : t("startMe")}
									<span className={styles.line}>
										{each === "everyone" ? t("startEveryoneLine") : t("startMeLine")}
									</span>
								</SelectionControlAndLabel>
							))}
						</Radio.Group>
					)}
					{start.configured || start.place !== "ok" || !everyone ? null : (
						<SelectionControlAndLabel
							control={
								<Checkbox.Root checked={agents} data-beads-agents="" onCheckedChange={(on) => setAgents(on)}>
									<Checkbox.Indicator />
								</Checkbox.Root>
							}
						>
							{t("startAgents")}
							<span className={styles.line}>{t("startAgentsLine")}</span>
							{agents && start.present.length > 0 ? (
								<span className={styles.line}>{t("startPresent", start.present.join(", "))}</span>
							) : null}
						</SelectionControlAndLabel>
					)}
					{joins || start.place !== "ok" ? null : (
						<div className={styles.part}>
							<label className={styles.heading} htmlFor={nameId}>
								{t("startName")}
							</label>
							<Input
								aria-describedby={nameLine}
								aria-invalid={!NAME.test(name)}
								autoCapitalize="none"
								id={nameId}
								maxLength={40}
								onChange={(event) => setName(event.currentTarget.value)}
								spellCheck={false}
								value={name}
							/>
							<span className={styles.line} id={nameLine}>
								{NAME.test(name) ? t("startNameLine", name) : t("startNameInvalid")}
							</span>
						</div>
					)}
					{stop === undefined ? null : (
						<div className={styles.notice} data-beads-stop="">
							{stop}
						</div>
					)}
					{unknown && stop === undefined ? (
						<div className={styles.notice} data-beads-unknown="">
							{t("startUnknown", start.remote)}
						</div>
					) : null}
					{stop !== undefined ? null : (
						<Text className={styles.line}>
							{start.git ? null : `${t("startMakesGit")} `}
							{t("startHooks")}
						</Text>
					)}
					<ErrorLine text={action.error ?? lastFailure} />
					<div className={styles.actions}>
						{stop !== undefined ? null : (
							<Button
								data-beads-set-up=""
								disabled={!joins && !NAME.test(name)}
								hierarchy={unknown ? "secondary" : "primary"}
								pending={action.pending}
								type="submit"
							>
								{action.pending
									? t("startWorking")
									: unknown
										? t("startAnyway")
										: joins
											? t("startGet")
											: t("startButton")}
							</Button>
						)}
						{stop === undefined && !unknown ? null : (
							<Button hierarchy={unknown ? "primary" : "secondary"} onClick={onAgain}>
								{t("tryAgain")}
							</Button>
						)}
					</div>
				</>
			)}
		</form>
	);
}
