# Roadmap

Ideas for after the milestones in [PLAN.md](PLAN.md). **Nothing here is being built yet.** Each item starts only when the
owner asks for it, and gets a design of its own first.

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

**To decide**
- Which changes agents may make. Removing machines, inviting people and changing access should stay with people.
- Whether other MCP clients may connect, which needs separate sign-in and narrower permissions.

## 2. Web search

**What it brings:** agents can search the web without a search account set up in each Pi.

**What clients expect:** Radius offers `POST /v1/search` and the same operation as an MCP tool. Pi uses the MCP tool.

**First version:** one search provider behind a small interface, off by default, with the key kept on the server and limits
on use.

**To decide**
- The provider: a paid API or a self-hosted engine such as SearXNG.
- Privacy: queries can contain private details and leave the network with an outside provider.
- Results are untrusted text that agents read, so they need size limits and clear marking.

## 3. Artifacts

**What it brings:** an agent publishes a report, page or small site and gets a link to share, with earlier versions kept.

**What clients expect:** Radius's public API (`https://radius.pi.dev/v1/openapi.json`) has routes to publish, list, read
and delete artifacts, upload folders, and set visibility and expiry. Agents reach them through MCP.

**First version:** single HTML and Markdown files, private or members only, with versions and an expiry date.
**Later:** folders, public links, then viewers for diagrams, data, recordings and Pi sessions.

**To decide**
- Isolation: artifacts run untrusted scripts, so they need an origin apart from the shell, the gateway and every Pi.
- Whether public links are allowed at all, since they need part of the server exposed to the internet.
- Storage limits, and what happens to a removed member's artifacts.

## 4. Backup

**What it brings:** Pis back up their sessions and data here, and a new Pi can be restored from it.

**What clients expect:** Pi Roam's Radius backup target uses `/v1/servers/{server}/sync/sessions`: batches, snapshots and
metadata, with conflict answers the client depends on (`apps/roam/plugins/backup/radius-remote.ts`). Slots belong to the
person and organization, so a replacement Pi can find them.

**First version:** store and restore on the server's own disk, tested by restoring a real Pi into an empty one.
**Later:** S3-compatible storage, retention rules, and a check that restores work.

**To decide**
- Timing: Pi Roam 1.10 marks backups "coming soon" and its switch can't be turned on in Settings. The protocol may change.
- Encryption: find out what a backup holds in plain text. A backup doesn't include the key to a Pi's saved logins, so the
  owner must keep the recovery key.
- Where it lives: a backup on the same computer as the Pi doesn't survive losing that computer.
- Until this exists, a Pi can already back up to a folder on one of its machines once Pi Roam enables backups.

## Not planned

Models and inference, billing, and hosting for strangers.
