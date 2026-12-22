// Searches with a SearXNG of the owner's (https://docs.searxng.org): it asks the engines its settings name, without an
// account anywhere. Its settings must allow the format `json`.

import { Data, Effect, Option, Schema } from "effect";

export type Result = {
	readonly url: string;
	readonly title: string;
	/** An excerpt. */
	readonly text: string;
	readonly publishDate?: string;
};

/** A search that brought nothing back, in words for the agent. */
export class SearchError extends Data.TaggedError("SearchError")<{ readonly message: string }> {}

/** The most bytes of an answer: about a hundred results. */
const ANSWER_MAX = 2 * 1024 * 1024;
const TEXT_MAX = 1_000;
const TITLE_MAX = 300;
const URL_MAX = 2_000;
const TIMEOUT = "15 seconds";

const Answer = Schema.fromJsonString(
	Schema.Struct({
		results: Schema.Array(
			Schema.Struct({
				url: Schema.String,
				title: Schema.NullishOr(Schema.String),
				content: Schema.optional(Schema.NullishOr(Schema.String)),
				publishedDate: Schema.optional(Schema.NullishOr(Schema.String)),
			}),
		),
	}),
);

/** The first `count` web pages the SearXNG at `base` finds for `query`. */
export const search = (base: string, query: string, count: number): Effect.Effect<readonly Result[], SearchError> =>
	Effect.tryPromise({
		try: async (signal) => {
			const url = new URL(`${base.replace(/\/$/, "")}/search`);
			url.search = String(new URLSearchParams({ q: query, format: "json" }));
			const response = await fetch(url, { signal, redirect: "error" });
			if (response.status === 403) throw new Error("SearXNG refused: its settings must allow the format json");
			if (!response.ok) throw new Error(`SearXNG answered with status ${response.status}`);
			return readBounded(response);
		},
		// Never what `fetch` says: that names the address of the owner's own network.
		catch: (error) =>
			new SearchError({
				message:
					error instanceof Error && error.message.startsWith("SearXNG") ? error.message : "SearXNG can't be reached",
			}),
	}).pipe(
		Effect.flatMap((text) =>
			Option.match(Schema.decodeOption(Answer)(text), {
				onNone: () => Effect.fail(new SearchError({ message: "SearXNG gave an answer that can't be read" })),
				onSome: ({ results }) => Effect.succeed(results.filter(isPage).slice(0, count).map(result)),
			}),
		),
		Effect.timeoutOrElse({
			duration: TIMEOUT,
			orElse: () => Effect.fail(new SearchError({ message: "SearXNG took too long" })),
		}),
	);

type Raw = (typeof Answer.Type)["results"][number];

function isPage({ url }: Raw): boolean {
	return url.length <= URL_MAX && /^https?:\/\//.test(url) && URL.canParse(url);
}

const result = ({ url, title, content, publishedDate }: Raw): Result => ({
	url,
	title: (title || url).slice(0, TITLE_MAX),
	text: (content ?? "").slice(0, TEXT_MAX),
	...(publishedDate ? { publishDate: publishedDate.slice(0, 40) } : {}),
});

async function readBounded(response: Response): Promise<string> {
	const decoder = new TextDecoder();
	let [text, size] = ["", 0];
	for await (const part of response.body ?? []) {
		size += part.byteLength;
		if (size > ANSWER_MAX) throw new Error("SearXNG gave an answer that is too long");
		text += decoder.decode(part, { stream: true });
	}
	return text + decoder.decode();
}
