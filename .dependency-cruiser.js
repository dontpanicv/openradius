// The architecture as rules: one process, cut into domains that meet only at their faces.
//
// A domain (`src/domains/<name>/`) shows the rest of the code up to four files: `index.ts` (its server side), `web.ts`
// (its pages and parts), `contract.ts` (its objects, for both) and `schema.ts` (its tables, for foreign keys).

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
	forbidden: [
		{
			name: "domains-meet-at-their-faces",
			comment: "Import another domain's index.ts, web.ts, contract.ts or schema.ts, never a file behind them.",
			severity: "error",
			from: { path: "^src/domains/([^/]+)/" },
			to: {
				path: "^src/domains/",
				pathNot: ["^src/domains/$1/", "^src/domains/[^/]+/(index|web|contract|schema)\\.ts$"],
			},
		},
		{
			name: "app-uses-faces",
			comment: "The composition (main, front door, shell) uses domains through the same faces.",
			severity: "error",
			from: { path: "^src/", pathNot: "^src/domains/" },
			to: { path: "^src/domains/", pathNot: "^src/domains/[^/]+/(index|web|contract)\\.ts$" },
		},
		{
			name: "platform-knows-no-domain",
			comment: "src/platform is what every domain stands on: it imports none of them.",
			severity: "error",
			from: { path: "^src/platform/" },
			to: { path: "^src/(domains|shell|app|main|front-door)" },
		},
		{
			name: "domains-know-no-app",
			severity: "error",
			from: { path: "^src/domains/" },
			to: { path: "^src/(shell|app|main|front-door)" },
		},
		{
			name: "browser-code-stays-in-the-browser",
			comment: "A web file reaches the server through a contract, not by importing it.",
			severity: "error",
			from: { path: "(^|/)web(/|\\.ts$)" },
			to: {
				path: "^src/",
				pathNot: ["(^|/)web(/|\\.ts$)", "/contract\\.ts$", "^src/platform/(chord|route)\\.ts$"],
				dependencyTypesNot: ["type-only"],
			},
		},
		{
			name: "server-code-imports-no-page",
			severity: "error",
			from: { path: "^src/", pathNot: "(^|/)web(/|\\.ts$)" },
			to: { path: "(^|/)web(/|\\.ts$)" },
		},
		{ name: "no-cycles", severity: "error", from: {}, to: { circular: true } },
		{ name: "no-orphans", severity: "error", from: { orphan: true, pathNot: "\\.d\\.ts$" }, to: {} },
		{
			name: "declared-packages-only",
			severity: "error",
			from: { path: "^src/" },
			to: { dependencyTypes: ["npm-no-pkg", "npm-unknown", "unknown", "undetermined"] },
		},
		{
			name: "server-runs-on-dependencies",
			comment: "What the running server imports is in dependencies; the web app is built from devDependencies.",
			severity: "error",
			from: { path: "^src/", pathNot: "(^|/)web(/|\\.ts$)" },
			to: { dependencyTypes: ["npm-dev"], dependencyTypesNot: ["type-only"] },
		},
	],
	options: {
		doNotFollow: { path: "node_modules" },
		tsPreCompilationDeps: true,
		tsConfig: { fileName: "tsconfig.json" },
		enhancedResolveOptions: { exportsFields: ["exports"], conditionNames: ["import", "default", "types"] },
	},
};
