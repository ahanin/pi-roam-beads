// A setup or a sync under way: its step, for how long, and whose it is.
import { Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./beads.module.css";
import type { Running, Step } from "./contract.ts";
import { messages } from "./messages.ts";
import { useNow } from "./use-issues.ts";

const STEPS = {
	setUp: "stepSetUp",
	ask: "stepAsk",
	compare: "stepCompare",
	get: "stepGet",
	check: "stepCheck",
	send: "stepSend",
	read: "stepRead",
} as const satisfies Record<Step, string>;

export function Progress({ running }: { readonly running: Running }) {
	const { t } = useMessages(messages);
	const now = useNow(1_000);
	const seconds = Math.max(0, Math.round((now - running.since) / 1_000));
	return (
		<div className={styles.part} data-beads-running={running.step}>
			{/* Read out at each step, not at each second. */}
			<output className={styles.unseen}>{t(STEPS[running.step])}</output>
			<Text aria-hidden="true">{t("running", t(STEPS[running.step]), seconds, running.by)}</Text>
			<Text className={styles.line}>{t("leaveHint")}</Text>
		</div>
	);
}
