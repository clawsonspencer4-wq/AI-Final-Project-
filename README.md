# Second Vows

A marketplace for pre-loved wedding dresses: members can sell a dress, rent it out, or both.
The site holds every payment until the dress arrives, and keeps a 10% commission.

Payments and shipping are **simulated (test mode)**. No real card is ever charged.
All data in this project is made up.

Live site: **https://second-vows.vercel.app**

- What the site should do: [SPEC.md](SPEC.md)
- Why it's built this way: [DECISIONS.md](DECISIONS.md)
- Every server address (endpoint): [API.md](API.md)
- Rules for the AI that helps build it: [CLAUDE.md](CLAUDE.md)

## Where it runs

| Part | Where |
| --- | --- |
| The website (`web/`) | Vercel's CDN, built with `npm run build -w web` |
| The API (`server/`) | Vercel, as one function: [api/index.ts](api/index.ts) serves the Express app |
| The data | Postgres on Neon, added through the Vercel Marketplace |
| Listing photos | Vercel Blob (a public store) |
| Releasing held money | A Vercel cron job, once a day, calls `/api/cron/release-payouts` |
| MCP server for AI assistants | Vercel, as a second function: [api/mcp.ts](api/mcp.ts) at `/api/mcp` |

The build settings, address rewrites and cron schedule are all in [vercel.json](vercel.json).

## MCP server

`https://second-vows.vercel.app/api/mcp` lets an AI assistant search dresses and book rentals.
Every request needs `Authorization: Bearer <MCP_SERVER_TOKEN>`; anything else gets 401.
It acts as one made-up member, Casey M. (`casey@example.test`), through her API key: the API
finds the member from the key and checks what she may do itself.

| Tool | Kind | What it does |
| --- | --- | --- |
| `search_dresses` | reads only | Dresses by keyword, brand, size, buy or rent, and price: id, brand, size, prices, delivery, open rental dates. Never anything about the seller. |
| `book_rental` | changes data (destructive) | Rents a dress from `start_date` through `end_date` with shipping or pickup, through the website's rules. Refuses past dates, overlaps (409) and what the member isn't allowed to do (403). |

To connect the Claude app: **Settings → Connectors → Add custom connector**, URL
`https://second-vows.vercel.app/api/mcp`, sign-in method **API key**, sent as
**Authorization: Bearer**, with the `MCP_SERVER_TOKEN` value.

To change Casey's key: `npx vercel env rm SECOND_VOWS_API_KEY production`, then
`npx vercel env add SECOND_VOWS_API_KEY production`, then `npm run api-key -w api -- casey@example.test`
with the same new key, then `npx vercel --prod`.

There is one database: the laptop and the live site share it (the data is made up).
The tests use a separate Neon branch called `test`, because they empty every table.

## Run it on your laptop (Windows or Mac)

You need, once:

1. **Node.js** 22 or newer, from [nodejs.org](https://nodejs.org) (the LTS version).
   No local Postgres is needed.
2. Access to the Vercel project `second-vows` (ask its owner to add you).

Then, in a terminal:

```powershell
git clone <the repository's address>
cd second-vows
npm install
npx vercel login
npx vercel link --project second-vows
npx vercel env pull .env.local
```

When `vercel link` asks to connect the Git repository, answer **No** unless the project
owner says otherwise.

`.env.local` now holds the database and photo settings. Don't edit it or open it in front of
anyone; run `npx vercel env pull .env.local` again to refresh it. To see which settings it has,
names only:

```powershell
npm run env:names
```

Make a second file, `.env`, in the `second-vows` folder (not `.env.txt`) with two lines:

```
TEST_DATABASE_URL=<the Neon test branch's connection string>
SEED_PASSWORD=<the password for the made-up sample accounts>
```

To get the test branch's address: Vercel dashboard → **Storage** → `second-vows-db` →
**Open in Neon** → **Branches** → `test` → **Connect**. Check the **Branch** menu says `test`,
turn **Connection pooling** off, and copy the string. Never use the `main` branch here:
the tests refuse to run if `TEST_DATABASE_URL` points at the live database.

Start the site. Use two terminal tabs and leave both running:

```powershell
npm run dev:api
```

```powershell
npm run dev:web
```

Open **http://localhost:5173**. Log in as one of the sample members, for example
`amelie@example.test`, with the `SEED_PASSWORD`.

The API runs on port 3002 and the website on port 5173. On the laptop the "Simulate delivery"
button and `/api/simulate/...` work; on the live site they are off.

## Settings

| Name | What it does | Secret? | Where it is set |
| --- | --- | --- | --- |
| `DATABASE_URL` | The Neon database the app uses (pooled) | Yes | Vercel (by the Neon integration, all environments); `.env.local` by pull |
| `DATABASE_URL_UNPOOLED` | The same database, direct; used by migrate, seed and verify-seller | Yes | Same as above |
| `BLOB_READ_WRITE_TOKEN` | Lets the app save listing photos in Vercel Blob | Yes | Vercel (Blob store connected to the project, all environments); `.env.local` by pull |
| `CRON_SECRET` | The cron job sends it; the release route refuses requests without it | Yes | Vercel, Production only: `npx vercel env add CRON_SECRET production` |
| `MCP_SERVER_TOKEN` | The password every request to `/api/mcp` must send | Yes | Vercel, Production only: `npx vercel env add MCP_SERVER_TOKEN production` |
| `SECOND_VOWS_API_KEY` | Casey's API key; the MCP server sends it to the API to book as her (the database holds only its hash) | Yes | Vercel, Production only: `npx vercel env add SECOND_VOWS_API_KEY production` |
| `TEST_DATABASE_URL` | The Neon `test` branch the tests use | Yes | `.env` on your laptop |
| `SEED_PASSWORD` | Password for the made-up sample accounts | Yes | `.env` on your laptop |

The Neon and Blob add-ons also add other names (`PGHOST`, `POSTGRES_URL`, `AWS_...` and more).
The app doesn't read them. [.env.example](.env.example) lists the names with no values.
`.env` and `.env.local` are never committed or uploaded.

## Before saying a change is done

```powershell
npm run check
```

This checks the types, builds the website, and runs every test against the Neon `test` branch.
All tests must pass.

## Releasing to the live site

1. `npm run check` passes.
2. If the change adds tables or columns: `npm run migrate` (this changes the live database,
   so run it before the deploy that needs it). Migrations never run when the app starts.
3. `npx vercel --prod`
4. `npm run smoke -- https://second-vows.vercel.app` must end with `ALL SMOKE CHECKS PASSED`.

The smoke test checks the live site from outside: health, the page, listings, a photo, and that
the test-only, cron and MCP routes refuse requests without their secrets. It needs no settings and writes nothing.

Later, connecting GitHub (`npx vercel git connect`) makes every push to `main` deploy.
Migrations stay a separate step from the laptop.

## Useful commands

| Command | What it does |
| --- | --- |
| `npm run migrate` | Adds any new tables or columns. Safe to run again. |
| `npm run seed` | Adds the made-up sample members and dresses (photos go to Blob). Safe to run again. |
| `npm run verify-seller -w api -- someone@example.test` | Marks a member as a verified seller (until Stripe is connected). |
| `npm run check` | Typechecks, builds and tests everything. |
| `npm run env:names` | Lists the settings in `.env.local`, names only. |
| `npm run smoke -- <address>` | Checks the live site after a deploy. |
| `npm run api-key -w api -- someone@example.test` | Gives a member a new API key (typed hidden; only its hash is stored). |

## Folders

- `server/` – the API (Express + Postgres). Tests are in `server/test/`.
  Its npm workspace is still named `api`, so commands use `-w api`.
- `web/` – the website (React + Vite).
- `api/` – only Vercel's functions: `api/index.ts` (the API) and `api/mcp.ts` (the MCP server). Every file here becomes its own
  function on Vercel, so keep other code in `server/`.
- `scripts/` – the smoke test and the settings-names list.

## Working together

- Pull before you start: `git pull`
- Save your work with a short message: `git add -A` then `git commit -m "What you changed"`
- Share it: `git push`
- Change SPEC.md first when a feature changes, then the code.
