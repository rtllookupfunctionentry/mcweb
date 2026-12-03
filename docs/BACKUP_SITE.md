# Backup site (2026-11-19)

The launcher has two addresses that serve the same site:

| Pages project    | Address                           |
|------------------|-----------------------------------|
| `mcweb`          | https://mcweb-8ek.pages.dev       |
| `backuplauncher` | https://backuplauncher.pages.dev  |

It's there for networks that block the main address.

Both projects get the same bindings from `wrangler.toml`:
- **D1:** `DB` = `mcweb-friends`
- **Durable Object:** `RT` = `mcweb-rt` Hub
- **Placement:** smart, compatibility date 2026-09-01

That means these are all shared between the two sites:
- accounts, friends, chat, parties, servers, statuses
- voice calls and TURN (the keys live in the mcweb-rt worker)
- the admin pages and Usage numbers (account-wide analytics)
- the Horizon server. The tunnel address is in the shared `settings` table, so `/horizon/socket` on either site goes to the same server.

The main project also has a `GOOGLE_CLIENT_SECRET` that no code reads, so the backup doesn't need it.

## Deploying

Always deploy to both sites:

    node tools/deploy-site.mjs            # node --check, stage-site, deploy mcweb + backuplauncher
    node tools/deploy-site.mjs --no-stage # deploy the dist/site already staged

If you deploy by hand from another staging folder, run `wrangler pages deploy <dir>` once with
`--project-name mcweb` and again with `--project-name backuplauncher --branch main`.
Run both from the mcweb root.

## What players notice

- **They sign in again on the backup.** The sign-in cookie belongs to each address, but it's the same account and data.
- **They load game files again there.** Game files and in-browser worlds are stored per address.
- **Blocks:** a filter that blocks every `*.pages.dev` site blocks both. A custom domain is the fix for that.
- **The laptop server and Horizon server** keep talking to the main address. They run at home, and the data is shared anyway.
