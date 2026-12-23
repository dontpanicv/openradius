// Draws the logo, every icon made of it and the pictures of the README, all from the numbers here: `npm run brand`.
//
// The mark is the name: a circle that is open, and its radius, which runs from the middle out through the gap to where
// you are.

import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { WORDMARK, WORDMARK_WIDTH } from "./wordmark.ts";

const PUBLIC = "src/shell/web/public";
const DOCS = "docs/assets";

const TEAL = "#12343b";
const CREAM = "#f6f1e7";
/** On dark, and on light where it needs more contrast. */
const CORAL = { onDark: "#ff8a5b", onLight: "#e4572e" };

/** The mark in a square of 64. */
const mark = (ring: string, radius: string) =>
	`<g fill="none" stroke-linecap="round">` +
	`<path stroke="${ring}" stroke-width="7" d="M32 14A18 18 0 1 0 50 32"/>` +
	`<path stroke="${radius}" stroke-width="6" d="M32 32 48.26 15.74"/></g>` +
	`<circle cx="48.26" cy="15.74" r="6.5" fill="${radius}"/>`;

const svg = (width: number, height: number, content: string, attributes = "") =>
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"${attributes}>${content}</svg>\n`;

/** The mark on its tile, `scale` times as large, the tile's corners `round`. */
const tile = (scale: number, round: number) => {
	const inset = (32 * (1 - scale)).toFixed(2);
	return svg(
		64,
		64,
		`<rect width="64" height="64" rx="${round}" fill="${TEAL}"/>` +
			`<g transform="translate(${inset} ${inset}) scale(${scale})">${mark(CREAM, CORAL.onDark)}</g>`,
	);
};

/** The mark with the name beside it, for a page that is `dark` or not. */
const logo = (dark: boolean) => {
	const [ink, radius] = dark ? [CREAM, CORAL.onDark] : [TEAL, CORAL.onLight];
	return svg(
		64 + 4 + WORDMARK_WIDTH + 6,
		64,
		`${mark(ink, radius)}<path fill="${ink}" transform="translate(68 46)" d="${WORDMARK}"/>`,
		` role="img" aria-label="OpenRadius"`,
	);
};

/** How it works, in one picture. */
const diagram = (dark: boolean) => {
	const ink = dark ? "#e8eef0" : "#1b2b30";
	const quiet = dark ? "#9fb3b8" : "#5a6d73";
	const line = dark ? "#3d5a62" : "#b9c8cc";
	const card = dark ? "#16262b" : "#ffffff";
	const coral = dark ? CORAL.onDark : CORAL.onLight;
	const font = `font-family="system-ui, -apple-system, Segoe UI, sans-serif"`;
	const box = (x: number, y: number, title: string, text: string) =>
		`<rect x="${x}" y="${y}" width="232" height="62" rx="12" fill="${card}" stroke="${line}" stroke-width="1.5"/>` +
		`<text x="${x + 18}" y="${y + 27}" fill="${ink}" font-size="16" font-weight="600">${title}</text>` +
		`<text x="${x + 18}" y="${y + 47}" fill="${quiet}" font-size="13">${text}</text>`;
	const arrow = (d: string, color: string, dash = "") =>
		`<path d="${d}" fill="none" stroke="${color}" stroke-width="2.25" stroke-linecap="round"${dash} marker-end="url(#${color === coral ? "coral" : "quiet"})"/>`;
	const head = (id: string, color: string) =>
		`<marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1 9 5 1 9" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></marker>`;
	const label = (x: number, y: number, text: string, anchor = "middle") =>
		`<text x="${x}" y="${y}" fill="${quiet}" font-size="13" text-anchor="${anchor}">${text}</text>`;
	const heading = (x: number, text: string) =>
		`<text x="${x}" y="28" fill="${quiet}" font-size="13" font-weight="600" letter-spacing="0.6">${text}</text>`;
	return svg(
		980,
		330,
		`<defs>${head("coral", coral)}${head("quiet", quiet)}</defs><g ${font}>` +
			heading(20, "WHERE YOU ARE") +
			box(20, 46, "A browser", "any computer, no install") +
			box(20, 134, "Your phone", "the same page, on the go") +
			box(20, 222, "Pi Roam for Mac", "as if the Pi were local") +
			`<rect x="390" y="66" width="200" height="198" rx="22" fill="${TEAL}"/>` +
			`<g transform="translate(442 82) scale(1.5)">${mark(CREAM, CORAL.onDark)}</g>` +
			`<text x="490" y="208" fill="${CREAM}" font-size="18" font-weight="600" text-anchor="middle">OpenRadius</text>` +
			`<text x="490" y="232" fill="#a9c0c4" font-size="13" text-anchor="middle">on a server of yours</text>` +
			heading(728, "WHERE THE WORK IS") +
			box(728, 46, "Your Pis", "agents, sessions, files") +
			box(728, 134, "Machines", "where agents run commands") +
			box(728, 222, "Dev servers", "of a Pi or a machine") +
			arrow("M256 77C320 77 330 130 382 140", quiet) +
			arrow("M256 165H382", quiet) +
			arrow("M256 253C320 253 330 200 382 190", quiet) +
			arrow("M724 77C660 77 650 130 598 140", coral) +
			arrow("M724 165H598", coral) +
			arrow("M724 253C660 253 650 200 598 190", coral) +
			label(320, 306, "https, signed in as you") +
			label(660, 306, "they connect outwards: no open ports") +
			`</g>`,
		` role="img" aria-label="Browsers, phones and the Mac app reach OpenRadius over https. Pis, machines and dev servers connect to it outwards."`,
	);
};

/** What a link to the repository shows. */
const social = () =>
	svg(
		1280,
		640,
		`<rect width="1280" height="640" fill="${TEAL}"/>` +
			`<g opacity="0.07" transform="translate(690 -120) scale(13)">${mark(CREAM, CREAM)}</g>` +
			`<g transform="translate(96 150) scale(2.6)">${mark(CREAM, CORAL.onDark)}<path fill="${CREAM}" transform="translate(68 46)" d="${WORDMARK}"/></g>` +
			`<g fill="${CREAM}" font-family="system-ui, sans-serif"><text x="123" y="418" font-size="42" font-weight="600">Reach your Pis from anywhere,</text>` +
			`<text x="123" y="472" font-size="42" font-weight="600">through a server of your own.</text>` +
			`<text x="123" y="540" font-size="26" fill="#a9c0c4">Self-hosted, open source, for Pi Roam. Unofficial.</text></g>`,
	);

/** An .ico that holds one PNG of 32 pixels: for browsers and tools that ask for no other. */
const ico = (png: Buffer) => {
	const head = Buffer.alloc(22);
	head.writeUInt16LE(1, 2);
	head.writeUInt16LE(1, 4);
	head.writeUInt8(32, 6);
	head.writeUInt8(32, 7);
	head.writeUInt16LE(1, 10);
	head.writeUInt16LE(32, 12);
	head.writeUInt32LE(png.byteLength, 14);
	head.writeUInt32LE(head.byteLength, 18);
	return Buffer.concat([head, png]);
};

mkdirSync(DOCS, { recursive: true });
writeFileSync(`${PUBLIC}/icon.svg`, tile(1.12, 14));
writeFileSync(`${DOCS}/icon.svg`, tile(1, 14));
for (const [name, dark] of [
	["light", false],
	["dark", true],
] as const) {
	writeFileSync(`${DOCS}/logo-${name}.svg`, logo(dark));
	writeFileSync(`${DOCS}/how-it-works-${name}.svg`, diagram(dark));
}

const browser = await chromium.launch();
const paint = async (picture: string, width: number, height: number): Promise<Buffer> => {
	const page = await browser.newPage({ viewport: { width, height } });
	await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw;height:100vh}</style>${picture}`);
	const png = await page.screenshot({ omitBackground: true });
	await page.close();
	return png;
};
// A phone cuts the corners itself: these fill their square. A maskable one may be cut to a circle.
writeFileSync(`${PUBLIC}/apple-touch-icon.png`, await paint(tile(1, 0), 180, 180));
writeFileSync(`${PUBLIC}/icon-192.png`, await paint(tile(1, 14), 192, 192));
writeFileSync(`${PUBLIC}/icon-512.png`, await paint(tile(1, 14), 512, 512));
writeFileSync(`${PUBLIC}/icon-maskable-512.png`, await paint(tile(0.84, 0), 512, 512));
writeFileSync(`${PUBLIC}/favicon.ico`, ico(await paint(tile(1.12, 14), 32, 32)));
writeFileSync(`${DOCS}/social.png`, await paint(social(), 1280, 640));
await browser.close();
