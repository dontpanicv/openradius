# Roadmap

What comes after the milestones in [PLAN.md](PLAN.md). **Done: the first
version of each.**

Suggested order: MCP tools come first because web search and artifacts reach agents through them. Backup stands alone.

| # | Item | Needs | Size |
|---|---|---|---|
| 1 | MCP tools | Milestone 1 | Small |
| 2 | Web search | MCP tools, a search provider | Small |
| 3 | Artifacts | MCP tools, the shell | Large |
| 4 | Backup | Milestone 1, backups usable in Pi Roam | Medium |

## 1. MCP tools

**What it brings:** agents can use this server: list Pis and machines, see what is online, and later search the web and
publish artifacts.

**What clients expect:** Pi Roam adds an MCP server at `<gateway>/mcp` by itself, using the Pi's sign-in, while "Add Radius
tools to Pi" is on (`apps/roam/plugins/radius/mcp-sync.ts`). It speaks Streamable HTTP.

**First version:** read-only tools for the directory.

**Decided**
- Agents only read. Removing, inviting and opening a Pi stay with people: an answer that opens a Pi would be a key to it.
- Only a Pi's sign-in is accepted. Other MCP clients would need a sign-in with narrower permissions.

## 2. Web search

**What it brings:** agents can search the web without a search account set up in each Pi.

**What clients expect:** Radius offers `POST /v1/search` and the same operation as an MCP tool. Pi uses the MCP tool.

**Decided**
- The provider is a SearXNG of the owner's: no account and no costs. It is off until its address is set.
- Each person's agents get 60 searches in 10 minutes, and the answers are cut to size.

## 3. Artifacts

**What it brings:** an agent publishes a report, page or small site and gets a link to share, with earlier versions kept.

**What clients expect:** Radius's public API (`https://radius.pi.dev/v1/openapi.json`) has routes to publish, list, read
and delete artifacts, upload folders, and set visibility and expiry. Agents reach them through MCP.

**First version, done:** single HTML and Markdown documents, private, for everyone with an account here, or for anyone with the link, with versions and
a day they are deleted. Agents use Radius's tool names; the web app shows them.
**Later:** folders, then viewers for diagrams, data, recordings and Pi sessions.

**Decided**
- Each artifact has an origin of its own, `art--<id>` under the tunnel's name, so it needs no other DNS or certificate. The
  origin has no cookies: the web app opens a page with a ticket that lasts a minute, in a sandbox without an origin.
- Scripts run, and may load libraries from https addresses, but make no requests. Markdown runs no scripts.
- They lie in the database, so its backup holds them. One has up to 4 MB and 50 versions, one person's together 250 MB.
- A public one opens at its own origin without signing in. Its address has 96 random bits, is listed nowhere, and search
  engines are told to leave it out. It takes effect only as far as the server is reachable.
- Others see an artifact's newest version alone: the ones before may have been private.
- A removed member's artifacts go with the account.

## 4. Backup

**What it brings:** Pis back up their sessions and data here, and a new Pi can be restored from it.

**What clients expect:** Pi Roam's Radius backup target uses `/v1/servers/{server}/sync/sessions`: batches, snapshots and
metadata, with conflict answers the client depends on (`apps/roam/plugins/backup/radius-remote.ts`). Slots belong to the
person and organization, so a replacement Pi can find them.

**First version, done:** stored on the server's disk, by Chord's own store for a folder (`FileSystemSyncRemote`), so the
rules are Pi Roam's. Tested by losing a real Pi and making a new one with `pi-roam restore --radius`.
**Later:** S3-compatible storage, retention rules, and a check that restores work.

**Decided**
- Backups belong to the person, not to a Pi: a new Pi finds what a lost one left. They go with the account.
- One person's take up to 50 GB unless the owner sets another limit, and 2 GB of the disk stay free.

**Known**
- Pi Roam 1.11 calls backups "coming soon": only `pi.json` turns them on. The protocol may still change; the weekly run
  against the newest Pi Roam shows it.
- A backup holds what people and agents wrote in plain text. Saved logins in it are locked with the recovery key, which it
  does not hold.
- Snapshots, which shorten a long history, are not made here, nor by Radius. A session's backup only grows.

## Not planned

Models and inference, billing, and hosting for strangers.
