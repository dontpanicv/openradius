// A page with one thing to do: signing in, approving a Pi, a problem.

import { Heading, Stack, Text } from "@earendil-works/elanor-react";
import type { ReactNode } from "react";
import styles from "./centered.module.css";
import { Mark } from "./logo.tsx";

export function Centered({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) {
	return (
		<main className={styles.page}>
			<div className={styles.column}>
				<Stack gap="large" align="stretch">
					<Mark />
					<Stack gap="small">
						<Heading level={1} size={2}>
							{title}
						</Heading>
						{text === undefined ? null : <Text>{text}</Text>}
					</Stack>
					{children}
				</Stack>
			</div>
		</main>
	);
}
