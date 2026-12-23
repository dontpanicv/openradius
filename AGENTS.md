# Working on OpenRadius

Read `docs/PLAN.md` (scope, design, milestones) and `docs/PROTOCOL.md` (what the clients call) first. Keep both true as
you learn: when the upstream code contradicts them, the code wins and the doc is fixed in the same commit.

## This repository is public

- Never commit secrets, tokens, real host names, private IP addresses, personal domains, user names or paths from
  someone's machine. Use `example.com`, `radius.example.com` and `*.tun.example.com`. The same goes for commit messages,
  test fixtures, logs and screenshots.
- Real settings live in ignored files only (`.env`, `*.local.*`). `.env.example` has placeholders.
- `npm run check` looks for secrets, private addresses and home folders. Put your own words (domains, computers, people)
  in `.private-words.local`, one per line, and it looks for those too. Read the staged diff all the same.

## Safety on the developer's machine

- A real Pi may be running here (default port 8799, data in `~/Library/Application Support/Pi`). Never stop, restart,
  sign in, reconfigure or point it at this server. The same goes for the installed Pi Roam app.
- Test Pis run with a throwaway `HOME`, a name and a port of their own, and are stopped and removed afterwards.
- Test machine agents run with `pi-env agent --state <temporary folder>`, enrolled with `pi-env enroll`. Don't run
  `pi-env install` without `--no-service`: it installs a login service.
- Don't deploy, or change DNS, proxies, certificates or other computers, unless the owner asks.

## Code

- The stack and the reasons for it are in `docs/PLAN.md`, "Design". Use an existing library where it fits.
- `npm run check` holds the rules that a tool can check: format, types, domain borders, design tokens, secrets and private
  names. It runs before each commit. Prefer a new lint rule to a new line here.
- The logo, the icons and the README's drawings come from `scripts/brand/build.ts`: change them there, then `npm run brand`.
- `npm test` runs the server against scripted hosts, `npm run test:e2e` against real Pis and browsers, `npm run test:mac`
  against the Mac app's own code (needs Xcode and the upstream checkout in `reference/pi`).
- A change of a `schema.ts` needs `npm run db:generate`. Never edit a migration that was pushed.
- All wire input is untrusted: validate it, bound its size, and give every wait a limit.
- Never log bearers, cookies, codes, grants, tickets, invite tokens or relayed content.
- A feature is done when a real client uses it (a real Pi, `pi-env`, a browser), not when a fake one does.
- Upstream (`earendil-works/pi`) is MIT licensed. Prefer writing our own; keep the notice with anything copied.

## Git

- Small commits on `main`, checks passing, pushed as you go.
