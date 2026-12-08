# DECISIONS.md — Second Vows

## TypeScript; React + Vite in web/, Express in server/
Reason: same stack as Equipment Desk, so it is familiar and readable.
Stripe and Shippo send webhooks, which need a server.
Revisit if: the site needs pages that search engines index well (then consider server rendering).

## Postgres instead of SQLite
Reason: a marketplace has many users writing at once and handles money.
Postgres handles that and is offered by every common host. Starting with it
avoids moving the data later.
Where: Neon, added through the Vercel Marketplace. The laptop uses the same Neon
database as the live site (no local Postgres needed; the data is made up).
The tests use a separate Neon branch, `test`, because they empty every table.
Migrations run from the laptop as their own step, never when the app starts.
Revisit if: hosting cost matters more than concurrency for a long time,
or the laptop needs its own database (then use a Neon `dev` branch).

## Money stored in whole cents (integers)
Reason: decimal amounts in floating point cause rounding errors.
$1,000.00 is stored as 100000.

## Stripe Connect (Express accounts), "separate charges and transfers"
Reason: the site charges the buyer, keeps the money in its own Stripe balance,
and transfers the seller's share (minus 10%) only after delivery and inspection.
A held card authorisation expires after about 7 days, so we charge right away instead.
Revisit if: Stripe's rules on how long funds may be held change.

## The buyer pays a 5% service fee at checkout
Reason: card fees are roughly 3% + 30 cents per payment. A buyer fee covers them
and keeps a little extra, so the 10% commission stays whole. Sellers' payouts
don't change. Applied once at checkout only, not to late fees.
Revisit if: buyers say checkout feels expensive, or card fees change.

## Identity verification comes from Stripe Connect onboarding
Reason: Stripe already verifies identity before it pays anyone out.
A seller is "verified" when Stripe says their account can receive payouts.
No separate identity tool is needed.
Until Stage 2, "verified" is a database flag that seed data can set.

## Payments go through one small interface, simulated until Stripe keys exist
Reason: the rules that matter (who pays what, when money is held and released,
commission, late fees) live in our code and are tested. Stripe is one
implementation of the interface; a simulator is the other, used in tests and
until test keys are in .env. The simulator never touches real money.
Revisit if: Stripe's flow needs something the interface can't express.

## The no-overlap rule is enforced by the database
Reason: an exclusion constraint on (listing, blocked date range including both ends)
makes two simultaneous bookings for the same dates impossible, even if both
requests arrive at the same moment. The server also checks first so it can
return a friendly 409.

## Gap days are stored on each order
Reason: each order saves the first and last day it blocks (rental dates plus
shipping and cleaning days), and the database's no-overlap rule uses those.
A seller changing their extra cleaning days later doesn't move existing bookings.
Gaps are 4 days each side for shipping and 1 day after a pickup, plus the
seller's extra days.
Revisit if: real shipping times from Shippo should set the gap instead.

## Shippo for rates and labels
Reason: one API for rates at checkout, outbound labels, return labels, and
tracking webhooks that tell us a dress was delivered.

## Photos in Vercel Blob; a local folder for tests
Reason: many large photos per listing don't belong in the database, and Vercel
throws away files written to its disk. Blob is on the same host and is set up
with one connected store. Photos go through one small interface (like payments):
Blob when BLOB_READ_WRITE_TOKEN is set, a folder served at /uploads otherwise.
Vercel refuses request bodies over 4.5 MB, so the website shrinks each photo
and sends one per request; the server accepts up to 4 MB per photo.
Revisit if: photos need to be larger (then upload from the browser straight to
Blob), or storage cost grows.

## Email + password with session cookies
Reason: simplest sign-in that keeps the password off the browser after login.
Passwords are stored only as hashes.
Revisit if: members ask for Google sign-in.

## Messages refresh by polling
Reason: enough for questions between buyer and seller. Avoids a real-time server.
Revisit if: conversations feel slow.

## Look and feel
- Background: warm ivory
- Accents: soft blush pink
- Text and buttons: deep mocha brown
Exact colours and fonts are set once as design tokens in web/ and reused everywhere.

## MCP server: one stateless function, acting as one member through an API key
Reason: an AI assistant should use the same rules as the website, so the MCP server
(api/mcp.ts) calls our own API over HTTP instead of the database. It is stateless
(a new server per request), which suits functions that start and stop.
Two locks: a password for the MCP server itself (MCP_SERVER_TOKEN), and a member's
API key that the API turns into a member. Roles are always checked by the API,
never taken from what the assistant says.
Keys are stored only as SHA-256 hashes (keys are long and random, so a slow password
hash isn't needed) and may only place and view that member's orders, so a leaked
key can't create listings or read messages.
The assistant acts as Casey M., a made-up seed member who sells nothing.
Revisit if: several people need their own assistant access (then each member makes
their own key on the website).
