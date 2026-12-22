# Working on OpenRadius

Read `docs/PLAN.md` (scope, design, milestones) and `docs/PROTOCOL.md` (what the clients call) first. Keep both true as
you learn: when the upstream code contradicts them, the code wins and the doc is fixed in the same commit.

## This repository is public

- Never commit secrets, tokens, real host names, private IP addresses, personal domains, user names or paths from
  someone's machine. Use `example.com`, `radius.example.com` and `*.tun.example.com`. The same goes for commit messages,
  test fixtures, logs and screenshots.
- Real settings live in ignored files only (`.env`, `*.local.*`). `.env.example` has placeholders.
- Before each commit, read the staged diff for the above.

## Safety on the developer's machine

- A real Pi may be running here (default port 8799, data in `~/Library/Application Support/Pi`). Never stop, restart,
  sign in, reconfigure or point it at this server. The same goes for the installed Pi Roam app.
- Test Pis run with a throwaway `HOME`, a name and a port of their own, and are stopped and removed afterwards.
- Test machine agents run with `pi-env agent --state <temporary folder>`, enrolled with `pi-env enroll`. Don't run
  `pi-env install` without `--no-service`: it installs a login service.
- Don't deploy, or change DNS, proxies, certificates or other computers, unless the owner asks.

## Code

- TypeScript on Node, run natively without a build step. Few dependencies, each with a reason.
- All wire input is untrusted: validate it, bound its size, and give every wait a limit.
- Never log bearers, cookies, codes, grants, tickets, invite tokens or relayed content.
- A feature is done when a real client uses it (a real Pi, `pi-env`, a browser), not when a fake one does.
- Upstream (`earendil-works/pi`) is MIT licensed. Prefer writing our own; keep the notice with anything copied.

## Git

- Small commits on `main`, checks passing, pushed as you go.
