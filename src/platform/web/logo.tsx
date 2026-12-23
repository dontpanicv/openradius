import styles from "./logo.module.css";

/** The mark (`scripts/brand/build.ts` draws it everywhere else): its ring in the text's colour. Said by the text beside it. */
export function Mark() {
	return (
		<svg className={styles.mark} viewBox="8 7 49 49" aria-hidden="true">
			<path className={styles.ring} d="M32 14A18 18 0 1 0 50 32" />
			<path className={styles.radius} d="M32 32 48.26 15.74" />
			<circle className={styles.tip} cx="48.26" cy="15.74" r="6.5" />
		</svg>
	);
}
