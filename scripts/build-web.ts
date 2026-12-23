// Builds the web app into `dist/web`: one script and one stylesheet, named after their content, and the page that
// loads them.

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { build } from "esbuild";

const SOURCE = "src/shell/web";
const OUT = "dist/web";

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(`${SOURCE}/public`, OUT, { recursive: true });

const { metafile } = await build({
	entryPoints: [`${SOURCE}/main.tsx`],
	outdir: `${OUT}/assets`,
	// How files name each other: from the start, since pages are at any depth.
	publicPath: "/assets",
	entryNames: "[name]-[hash]",
	assetNames: "[name]-[hash]",
	bundle: true,
	format: "esm",
	// What Elanor supports.
	target: ["chrome125", "firefox126", "safari17.5"],
	jsx: "automatic",
	minify: true,
	metafile: true,
	define: { "process.env.NODE_ENV": '"production"' },
	loader: { ".woff2": "file", ".svg": "file" },
	logLevel: "warning",
});

const built = Object.entries(metafile.outputs).find(([, { entryPoint }]) => entryPoint === `${SOURCE}/main.tsx`);
if (built?.[1].cssBundle === undefined) throw new Error("the build made no stylesheet");
const html = readFileSync(`${SOURCE}/index.html`, "utf8")
	.replace("<!-- styles -->", `<link rel="stylesheet" href="/assets/${basename(built[1].cssBundle)}" />`)
	.replace("<!-- script -->", `<script type="module" src="/assets/${basename(built[0])}"></script>`);
writeFileSync(`${OUT}/index.html`, html);
