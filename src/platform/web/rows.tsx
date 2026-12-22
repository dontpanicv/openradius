// A titled part of a page, and a list of things with a name, a line about each and what can be done with it.

import { Heading, Section, Stack, Text } from "@earendil-works/elanor-react";
import { Children, type ReactNode, useId } from "react";
import styles from "./rows.module.css";

export function Titled({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
	const id = useId();
	return (
		<Section.Root aria-labelledby={id}>
			<Section.Content>
				<Stack align="stretch">
					<Stack gap="xSmall">
						<Heading level={2} size={3} id={id}>
							{title}
						</Heading>
						{text === undefined ? null : <Text>{text}</Text>}
					</Stack>
					<Stack align="stretch">{children}</Stack>
				</Stack>
			</Section.Content>
		</Section.Root>
	);
}

/** The rows, or `empty` when there are none. */
export function Rows({ children, empty }: { children: ReactNode; empty: string }) {
	if (Children.count(children) === 0) return <Text>{empty}</Text>;
	return <ul className={styles.rows}>{children}</ul>;
}

export type RowProps = {
	readonly icon: ReactNode;
	readonly title: string;
	readonly text: string;
	/** Where the row leads (a link's props); none: it leads nowhere. */
	readonly link?: { readonly href: string };
	readonly actions?: ReactNode;
};

export function Row({ icon, title, text, link, actions }: RowProps) {
	const about = (
		<>
			<span className={styles.icon}>{icon}</span>
			<span className={styles.about}>
				<span className={styles.title}>{title}</span>
				<span className={styles.text}>{text}</span>
			</span>
		</>
	);
	return (
		<li className={styles.row}>
			{link === undefined ? (
				<div className={styles.main}>{about}</div>
			) : (
				<a className={styles.main} {...link}>
					{about}
				</a>
			)}
			{actions}
		</li>
	);
}
