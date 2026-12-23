# Plan

## Goal

A small server one person can run at home that gives Pi Roam what Radius Roaming gives it, on their own infrastructure
and domain. Unmodified Pi Roam servers, the Pi Roam desktop app and `pi-env` agents must work with it.

**In scope:** sign-in, directory, relay, web addresses for each Pi, machines, dev server links, invites, member accounts.

**Built after this plan:** MCP tools, web search, artifacts and backups. [ROADMAP.md](ROADMAP.md) has what was decided.

**Out of scope:** models and inference, billing, hosting for strangers. `/v1/config` answers with no models only if a
client needs an answer.

## Facts found so far

Checked against `earendil-works/pi` at `0e3a2b51a152dfcd348be1abfb057ecfe44f9ac8` (Pi Roam 1.10/1.11). Verify before
relying on them.

- `PI_ROAM_RADIUS_GATEWAY` sets a Pi's gateway: an `https:` origin, or `http:` on loopback. `PI_ROAM_RADIUS_SHELL` sets
  the web app ("shell") that may frame a Pi's page. `pi-env` takes `--gateway`.
- The Mac app holds no Radius sign-in. It asks its local default Pi (`radius-pis`, `radius-open`) and accepts any `https:`
  address, or `http:` on loopback. That Pi must be signed in to this server.
- `pi-env` trusts Mozilla's root certificates only, not the system's. A private certificate authority will not work.
- Pi Roam speaks `pi-server.host.v6` only. `pi-env` speaks `pi-server.host.v5` only. Both are needed.
- A control message of 16 KiB or more ends the host's socket, so one bad message can drop a whole Pi.
- A removed Pi keeps saying it is signed in until its access token runs out (an hour), though it is refused at once.
- With "Add Radius models" on, a Pi works normally here, but its Radius provider says "No models available". Turning it off
  is tidier. "Add Radius tools" gives its agents the tools at `/mcp`.
- WebKit takes no two `*.localhost` names for the same site, so Safari can't show a Pi on localhost names.
- Radius's server source was not found in public. The clients, their tests and their docs are the specification.

## Design

Change it when there is a good reason, and write the reason here.

- **One Node process**, run as TypeScript. Relay state is in memory; accounts, tokens, servers and views are in SQLite.
  Secrets are stored as hashes wherever only a comparison is needed (Better Auth keeps its session tokens as they are).
- **Behind a TLS proxy** such as Caddy. The server listens on loopback by default.
- **Three kinds of host name**, told apart in `src/front-door.ts`:
  - gateway (`radius.example.com`): API, OAuth, relay sockets
  - shell (`app.example.com`): sign-in, list, a Pi's page. Must work well on a phone.
  - tunnel (`*.tun.example.com`): one origin per Pi, plus forwards `fwd--<label>--<id>` (owner) and
    `pub--<label>--<id>` (public). A label is 32 random hex digits, so one wildcard certificate covers all.
- **Shell and tunnel share a registrable domain** (`example.com`). The shell frames a Pi's page, and Safari gives a frame
  of another site no cookies. The price: tunnel pages are same-site with the shell, so `SameSite` protects nothing
  between them. Instead every cookie is `__Host-`, the shell takes calls from its own origin only, and the relay refuses
  requests one tunnel origin sends to another.
- **Sign-in for people:** passkeys, with a one-time link for the first owner and for new devices, or Google for listed
  addresses. No password.
- **A machine's token** connects that machine and opens nothing else: whoever takes over a machine does not get at the
  account's other machines and Pis. A Pi's token can do all its owner can.
- **One organization**, one owner, and members the owner adds.

### Stack

The owner chose it: existing libraries where they fit, the same web stack as Pi Roam.

| Part | With |
|---|---|
| Services, API routes, validation | Effect 4 |
| Tables, queries, migrations | Drizzle on Node's own SQLite |
| People: sessions, passkeys | Better Auth |
| The web app's API, live | Chord, as Pi Roam |
| The web app | React, Elanor, CSS modules, esbuild, as Pi Roam |

Where a library was not used:

- **Tokens of Pis and machines** are issued by `src/domains/tokens`, not by Better Auth's OAuth provider. All of a person's
  Pis are one OAuth client, and that provider answers a replayed refresh token by deleting all tokens of the client and
  person: one Pi restored from a backup would sign out every other. Here a replay ends its own sign-in only.
- **The relayed bytes** (`src/domains/relay/*-channel.ts`, `host-link.ts`) are plain callbacks, not effects: every byte of
  every page passes there.

### Code

A modular monolith in vertical slices. `src/domains/<name>/` holds all of one domain: tables, service, routes, Chord
objects and pages. Others use it only through `index.ts` (server), `web.ts` (pages), `contract.ts` (objects, both sides)
and `schema.ts` (foreign keys). `src/platform` is shared and knows no domain. The linter enforces this
(`.dependency-cruiser.js`).

| Domain | Is |
|---|---|
| `accounts` | people, their sessions, passkeys and one-time links |
| `tokens` | access and refresh tokens of Pis and machines |
| `connecting` | how Pis and machines sign in, and their approval |
| `roster` | the API's routes about people |
| `directory` | Pis and machines, whom they let in, who is online |
| `relay` | connected hosts and their channels |
| `viewing` | grants, view cookies, tunnel origins, a Pi's page in the shell |

## Security requirements

- Relayed content is untrusted and stays on tunnel origins. Gateway and shell cookies are host-only and never reach it.
- View cookies are bound to one origin, expire, and stop working when access ends. Grants are single use and last about
  a minute.
- All forwards share one parent domain, so they are same-site with each other. Follow `pi-env`'s origin rules
  (`packages/env/docs/agent.md`, "Forward proxy") and test cross-origin attacks between forwards.
- Tokens are bound to their server ID and owner. A host can't take over another account's server ID.
- Refresh tokens rotate, and reuse is detected without locking out a client whose answer was lost.
- The Pi decides who has access. Its access report replaces the whole set, and removed people lose access at once.
- Limits on sockets, channels, unacknowledged bytes, header and message sizes, and on attempts at codes and links.
- Backpressure from end to end: a slow reader must not grow memory.
- Exposing only join links and public forwards to the internet must be possible while the rest stays private.
- A written threat model, including what someone who takes over the server can do.

## Milestones

Each ends with an automated test against the real client, updated docs and a pushed commit. **Done: 0 to 7** (2 but for the
owner trying the real app).

0. **Foundation.** Project setup, checks in CI, configuration. A test harness that starts a real Pi in a throwaway home
   against this server on loopback.
1. **Open a Pi in a browser.** Owner sign-in, OAuth (browser and device code), refresh and revoke, host link v6, HTTP and
   WebSocket channels with credit, view cookies, and the shell's list and Pi page. *Done when a real Pi's session works
   through the relay on desktop and phone-sized screens, and recovers after either side restarts.*
2. **Desktop app.** Listing, grants, cookie exchange and renewal, `/pi/forward`, `/__leave`, renaming. *Done when the
   app's exact sequence passes, and the owner has tried the real app.*
3. **Machines.** Enrollment codes, install commands, host link v5, client channels, removal. *Done when a session's agent
   runs commands on a real `pi-env` agent through the relay.*
4. **Dev server links.** Private and public forwards for a Pi's own device and for machines, including WebSockets (hot
   reload). *Done when an agent's forward opens from the shell, and closing it stops access.*
5. **Invites without an account.** Join links, joining and guest principals, admission, access reports, revoking. *Done
   when an invited person joins, comes back later, and is locked out once removed.*
6. **Members.** Member accounts, roster and groups, "Shared with you", joining by link with an account.
7. **Release.** Threat model, limits tested under load, setup guide with example proxy and service files, backup and
   restore, upgrade notes, and a scheduled check against new Pi Roam releases ([SETUP.md](SETUP.md),
   [SECURITY.md](SECURITY.md)).
