# Second Vows

A marketplace for pre-loved wedding dresses: members can sell a dress, rent it out, or both.
The site holds every payment until the dress arrives, and keeps a 10% commission.

Payments and shipping are **simulated (test mode)**. No real card is ever charged.
All data in this project is made up.

- What the site should do: [SPEC.md](SPEC.md)
- Why it's built this way: [DECISIONS.md](DECISIONS.md)
- Every server address (endpoint): [API.md](API.md)
- Rules for the AI that helps build it: [CLAUDE.md](CLAUDE.md)

## Run it on your Mac

You need, once:

1. **Node.js** 22 or newer, from [nodejs.org](https://nodejs.org) (the LTS version).
2. **Postgres.app**, from [postgresapp.com](https://postgresapp.com). Open it and click
   **Initialize** so the server is running (you'll see an elephant in the menu bar).
3. **Two databases.** In Postgres.app, double-click the database with your Mac username
   to open a terminal, then type:

   ```sql
   CREATE DATABASE second_vows;
   CREATE DATABASE second_vows_test;
   ```

   Type `\q` to leave.

Then, in Terminal:

```bash
git clone <the repository's address>
cd second-vows
npm install
cp .env.example .env
```

Open `.env` in a text editor and fill it in:

- `DATABASE_URL` and `TEST_DATABASE_URL`: replace `YOUR_MAC_USERNAME` with your Mac
  username (type `whoami` in Terminal to see it).
- `SEED_PASSWORD`: make up a password. It's the password for the made-up sample accounts.

`.env` stays on your computer. It is never uploaded to GitHub, so don't share it.

Create the tables and the sample dresses:

```bash
npm run migrate
npm run seed
```

Start the site. Use two Terminal tabs and leave both running:

```bash
npm run dev:api
```

```bash
npm run dev:web
```

Open **http://localhost:5173**. Log in as one of the sample members, for example
`amelie@example.test`, with the `SEED_PASSWORD` you chose.

The API runs on port 3002 and the website on port 5173.

## Before saying a change is done

```bash
npm run check
```

This checks the types in both halves, builds the website, and runs every test.
All tests must pass.

## Useful commands

| Command | What it does |
| --- | --- |
| `npm run migrate` | Adds any new tables or columns. Safe to run again. |
| `npm run seed` | Adds the made-up sample members and dresses. |
| `npm run verify-seller -w api -- someone@example.test` | Marks a member as a verified seller (until Stripe is connected). |
| `npm run check` | Typechecks, builds and tests everything. |

## Folders

- `api/` – the server (Express + Postgres). Tests are in `api/test/`.
- `web/` – the website (React + Vite).

## Working together

- Pull before you start: `git pull`
- Save your work with a short message: `git add -A` then `git commit -m "What you changed"`
- Share it: `git push`
- Change SPEC.md first when a feature changes, then the code.
