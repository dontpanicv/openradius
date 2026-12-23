# Security

## What this server can do

It ends TLS, and it decides who may open a Pi. So **whoever controls it, or its proxy, can read and do everything in every
connected Pi**, including running commands on machines. Traffic isn't end-to-end encrypted: the clients have no such mode.

Treat the computer like an SSH bastion: few people, few programs, automatic security updates, an encrypted disk.

## Who is trusted with what

| Who | Can | Can't |
|---|---|---|
| The server's owner | Everything above; add and remove people | |
| A person with an account | Connect their own Pis and machines; open Pis whose owner gave them a role | See or open anyone else's Pi or machine |
| A guest by invite link | What their role in that one Pi allows | Anything at another Pi, or here |
| Anyone with a public dev server link | That dev server, while the link is open | The Pi or machine it runs on |
| Anyone with a public artifact's link | Its newest version, while it is public | Who made it, older versions, or anything else here |
| A Pi | Say who may open it; see the names of the people here | Act as a person, or reach another Pi without that person's own right to it |
| A machine | Offer itself to its owner's Pis | Use its token for anything else |

What a person may do *inside* a Pi is up to the Pi. This server only tells it, truthfully, who is asking.

## What is defended, and how

- **A page of one Pi against the others and the web app.** Each Pi and each dev server has an origin of its own, with
  cookies for that host only. Requests are judged by where they come from (`Origin`, `Sec-Fetch-Site`), since origins under
  one domain count as the same site for cookies. Only the web app may frame a Pi.
- **Stolen or guessed codes and links.** They are random, short-lived and work once; codes that people type have attempt
  limits. An invite link lasts as long as the Pi says.
- **Accounts nobody meant to give.** They are made by one-time links alone, or, with Google set up, for the listed and
  verified addresses alone, asked again at each sign-in. Google's own tokens are not kept.
- **A stolen refresh token.** It is exchanged each hour. When both the thief and the Pi use it, that sign-in ends.
- **A stolen database.** Tokens and links are stored as hashes. Browser sessions are not: they are signed with a secret
  that is in the same file. Remove the file's reader first, then sign everyone out by deleting `data/` or the accounts.
- **Access that was taken back.** Removing a person, a Pi, a machine or a guest closes what they have open at once.
- **A page an agent published.** An artifact is shown on an origin of its own, without cookies, in a sandbox. It can run
  scripts and load files from https addresses, but not read the web app or a Pi, or send requests by script.
- **A flood.** Sizes, waiting times and numbers of connections are bounded; a slow reader costs its window and no more.
- **Headers that lie.** Those a visitor sends about who they are, are dropped before a request reaches a Pi.

## What is not

- **Guests in a Pi use its owner's tools.** Someone you let work in a session can have its agent read your private artifacts
  and the names of your Pis. Turn off "Add Radius tools to Pi" where that matters.
- A denial of service from the internet. Put a private network or a filtering proxy in front.
- A malicious Pi whose owner you gave an account: its pages can try to trick you, as any website can.
- Your passkeys, and the devices they are on.

## What it keeps

Accounts, passkeys, hashes of tokens, names of Pis and machines, who has access, and what agents published here. **Nothing that passes through a Pi is
stored or logged.**

A Pi whose backups are turned on also keeps its sessions here: **what people and agents wrote in them, in plain text**.
Saved logins in a backup are locked with that Pi's recovery key.

## Reporting a problem

Use "Report a vulnerability" under this repository's Security tab. If it isn't there, open an issue that says only that you
found something, without details.
