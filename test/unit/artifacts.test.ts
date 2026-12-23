// Artifacts: who may publish, change and see one, and what its page may do.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ArtifactPages } from "../../src/domains/artifacts/index.ts";
import { type App, startApp } from "../support/app.ts";
import { bodyOf, send } from "../support/http.ts";
import { callTool } from "../support/mcp.ts";

let app: App;
let ann: string;
let ben: string;

beforeAll(async () => {
	app = await startApp();
	ann = app.person("ann");
	ben = app.person("ben");
});

afterAll(() => app.stop());

type Artifact = { readonly id: string; readonly url: string; readonly latest_version: number; readonly title: string };

const call = (person: string, name: string, args: object = {}) =>
	callTool(app, app.tokens(person).access, `artifacts_${name}`, args);

async function publish(person: string, args: object = {}): Promise<Artifact> {
	const given = { title: "Report", content_type: "text/html", content: "<h1>One</h1>", ...args };
	return ((await call(person, "create", given)) as { artifact: Artifact }).artifact;
}

const titles = async (person: string) =>
	((await call(person, "list")) as { artifacts: Artifact[] }).artifacts.map(({ title }) => title);

/** What the address `url` answers. */
async function load(url: string, headers: Record<string, string> = {}) {
	const { origin, pathname, search } = new URL(url);
	const response = await send(app, origin, { path: pathname + search, headers });
	return { status: response.statusCode, headers: response.headers, body: String(await bodyOf(response)) };
}

describe("an artifact", () => {
	it("is its maker's until they share it, and theirs alone to change", async () => {
		const { id, url } = await publish(ann, { title: "Mine" });
		expect(url).toBe(`${app.shell}/artifact/${id}`);
		expect(await titles(ann)).toContain("Mine");
		expect(await titles(ben)).not.toContain("Mine");
		await expect(call(ben, "read", { slug: id })).rejects.toThrow("may not see it");
		await expect(call(ben, "content_read", { slug: id })).rejects.toThrow("may not see it");
		expect(app.get(ArtifactPages).open(ben, id)).toBeUndefined();
		await call(ann, "visibility_update", { slug: id, visibility: "organization" });
		expect(await call(ben, "content_read", { slug: id })).toMatchObject({ content: "<h1>One</h1>" });
		const more = { slug: id, content_type: "text/html", content: "x" };
		for (const [name, args] of [
			["versions_publish", more],
			["visibility_update", { slug: id, visibility: "private" }],
			["ttl_update", { slug: id, ttl_seconds: 60 }],
			["delete", { slug: id }],
		] as const) {
			await expect(call(ben, name, args)).rejects.toThrow("no such artifact of this person's");
		}
		await call(ann, "delete", { slug: id });
		expect(await titles(ben)).not.toContain("Mine");
	});

	it("keeps its link and its versions", async () => {
		const { id } = await publish(ann);
		for (let more = 0; more < 51; more++) {
			const next = { slug: id, content_type: "text/markdown", content: `text ${more}`, note: `change ${more}` };
			await call(ann, "versions_publish", next);
		}
		const { artifact, versions } = (await call(ann, "read", { slug: id })) as {
			artifact: Artifact;
			versions: { version: number; note: string }[];
		};
		expect(artifact).toMatchObject({ latest_version: 52, title: "Report" });
		expect(versions.map(({ version }) => version)).toEqual(Array.from({ length: 50 }, (_, at) => 52 - at));
		expect(await call(ann, "content_read", { slug: id, version: 3 })).toMatchObject({ content: "text 1" });
		await expect(call(ann, "content_read", { slug: id, version: 1 })).rejects.toThrow();
	});

	it("shows others its newest version alone: the ones before may have been private", async () => {
		const { id } = await publish(ann, { content: "draft" });
		await call(ann, "versions_publish", { slug: id, content_type: "text/html", content: "final" });
		await call(ann, "visibility_update", { slug: id, visibility: "organization" });
		expect(await call(ben, "content_read", { slug: id })).toMatchObject({ content: "final" });
		await expect(call(ben, "content_read", { slug: id, version: 1 })).rejects.toThrow();
		expect(((await call(ben, "read", { slug: id })) as { versions: unknown[] }).versions).toHaveLength(1);
		const old = app.get(ArtifactPages).open(ben, id, 1)!;
		expect((await load(old)).status).toBe(404);
		expect(await call(ann, "content_read", { slug: id, version: 1 })).toMatchObject({ content: "draft" });
	});

	it("has a size and a time to live", async () => {
		await expect(publish(ann, { content: "x".repeat(4 * 1024 * 1024 + 1) })).rejects.toThrow("Too large");
		await expect(publish(ann, { ttl_seconds: 366 * 24 * 60 * 60 })).rejects.toThrow();
		await expect(publish(ann, { content_type: "image/svg+xml" })).rejects.toThrow();
	});
});

describe("an artifact's page", () => {
	const open = (person: string, id: string) => app.get(ArtifactPages).open(person, id)!;

	it("opens by a ticket for one artifact, and by nothing else", async () => {
		const [one, other] = [await publish(ann), await publish(ann, { content: "<h1>Two</h1>" })];
		const url = open(ann, one.id);
		expect(await load(url)).toMatchObject({ status: 200, body: "<h1>One</h1>" });
		expect((await load(url)).status).toBe(404);
		expect((await load(open(ann, one.id).replace(one.id, other.id))).status).toBe(404);
		const bare = new URL("/", url).href;
		expect((await load(bare)).status).toBe(404);
		expect((await load(bare, { "sec-fetch-dest": "document" })).headers.location).toBe(one.url);
		expect((await load(new URL("/__grant?token=x&path=/", url).href)).status).toBe(404);
		// Access that ends takes the tickets along.
		const shared = await publish(ann, { visibility: "organization" });
		const bens = open(ben, shared.id);
		await call(ann, "visibility_update", { slug: shared.id, visibility: "private" });
		expect((await load(bens)).status).toBe(404);
	});

	it("opens for anyone while it is public, in its newest version", async () => {
		const made = await publish(ann, { content: "draft" });
		await call(ann, "versions_publish", { slug: made.id, content_type: "text/html", content: "<h1>For all</h1>" });
		const change = async (visibility: string) =>
			((await call(ann, "visibility_update", { slug: made.id, visibility })) as { artifact: Artifact }).artifact.url;
		const link = await change("public");
		expect(new URL(link).pathname).toBe("/");
		expect(new URL(link).host).toMatch(new RegExp(`^art--${made.id}\\.`));
		const seen = await load(link, { "sec-fetch-dest": "document" });
		expect(seen).toMatchObject({ status: 200, body: "<h1>For all</h1>" });
		expect(seen.headers["x-robots-tag"]).toContain("noindex");
		expect(String(seen.headers["content-security-policy"])).toMatch(/sandbox allow-scripts(?!.*allow-same-origin)/);
		expect((await load(`${link}other`)).status).toBe(404);
		expect((await load(link.replace(made.id, "0".repeat(24)))).status).toBe(404);
		expect(await change("organization")).toBe(made.url);
		expect((await load(link)).status).toBe(404);
		await change("public");
		await call(ann, "delete", { slug: made.id });
		expect((await load(link)).status).toBe(404);
	});

	it("has its title when it is public, whatever is in that", async () => {
		const args = {
			visibility: "public",
			title: "A </title><script>x</script>",
			content_type: "text/markdown",
			content: "hi",
		};
		const { url } = await publish(ann, args);
		expect((await load(url)).body).toContain("<title>A &lt;/title&gt;&lt;script&gt;x&lt;/script&gt;</title>");
	});

	it("runs in a sandbox that only the web app frames", async () => {
		const { headers } = await load(open(ann, (await publish(ann)).id));
		const policy = String(headers["content-security-policy"]).split("; ");
		expect(policy).toContain(`frame-ancestors ${app.shell}`);
		expect(policy).toContain("connect-src data: blob:");
		const sandbox = policy.find((rule) => rule.startsWith("sandbox"));
		expect(sandbox).not.toMatch(/allow-(same-origin|top-navigation)/);
		expect(headers["set-cookie"]).toBeUndefined();
	});

	it("shows Markdown without running what is in it", async () => {
		const content = "# Hi\n\n</script><script>alert(1)</script>";
		const { headers, body } = await load(
			open(ann, (await publish(ann, { content_type: "text/markdown", content })).id),
		);
		expect(body).not.toContain("alert(1)</script>");
		expect(String(headers["content-security-policy"])).not.toMatch(/script-src[^;]*(unsafe|https:)/);
	});
});
