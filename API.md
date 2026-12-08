# API.md: the Second Vows API

- Requests and responses are JSON, except photo upload (multipart form).
- Dates are `YYYY-MM-DD`. Money is whole cents (`90000` = $900.00).
- Logged-in requests carry a session cookie, or a member's API key (see "API keys" below).
- Errors are `{error}` with a short message.
- Common errors: `400` bad or missing field, `401` not logged in,
  `403` logged in but not allowed, `404` not found.

## Status

```
GET  /api/status                         200 {ok: true}
GET  /api/health                         200 {status: "ok", database: "ok"}
                                         503 {status: "error", database: "unreachable"}
```

- `/api/status` says the server is running. `/api/health` also asks the database
  (`select 1`) and answers 503 when it can't be reached.

## Accounts (Stage 1)

```
POST /api/auth/signup   body {email, password, displayName}
  201 {id, email, displayName, verified}
  400 {error}                             missing field, or password under 8 characters
  409 {error}                             email already has an account
POST /api/auth/login    body {email, password}
  200 {id, email, displayName, verified}
  401 {error}                             wrong email or password
POST /api/auth/logout                     204
GET  /api/me                              200 {id, email, displayName, verified} | 401
GET  /api/users/:id                       200 {id, displayName, verified, listings: [Listing], reviews: []}
```

## Listings (Stage 1)

A Listing:

```
{id, sellerId, brand, size, description,
 salePrice | null,
 rentalPrice | null,          price for up to 7 days
 rentalPrice14 | null,        price for up to 14 days (optional)
 rentalPrice21 | null,        price for up to 21 days (optional)
 lateFeePerDay | null,        required when rentalPrice is set
 extraGapDays,                0-14 extra cleaning days after every rental (default 0)
 availableFrom | null, availableTo | null,
 shipping: boolean, pickup: boolean,
 sold: boolean,
 photos: [url], createdAt}
```

```
POST  /api/listings      body {brand, size, description, salePrice?, rentalPrice?,
                               rentalPrice14?, rentalPrice21?, lateFeePerDay?,
                               availableFrom?, availableTo?, extraGapDays?, shipping, pickup}
  201 Listing
  400 {error}    no sale or rental price; rental price without dates or late fee;
                 14- or 21-day price without a 7-day price;
                 availableFrom after availableTo; neither shipping nor pickup;
                 extraGapDays not a whole number from 0 to 14
  401 {error}
  403 {error}    seller not verified
PATCH /api/listings/:id  body: any Listing fields above
  200 Listing  |  400  |  401  |  403 not the owner  |  404
POST  /api/listings/:id/photos   multipart field "photos" (up to 10 total)
  201 Listing  |  400  |  401  |  403 not the owner  |  404
                 JPEG, PNG or WebP, each 4 MB or smaller. A request must stay under
                 4.5 MB (the host's limit), so the website shrinks each photo and
                 sends one per request. Photo URLs may be on another host (Vercel Blob).
GET   /api/listings?q=&brand=&size=&minPrice=&maxPrice=&mode=buy|rent
  200 [Listing]
GET   /api/listings/:id
  200 Listing + {seller: {id, displayName, verified}, booked: [{start, end}]}
                 booked = every day the dress is unavailable, gap days included
  404
```

- Sold listings are left out of `GET /api/listings` (they still appear on profiles and by id).
- `mode=buy` returns listings with a sale price; `mode=rent`, listings with a rental price.
- `minPrice`/`maxPrice` compare the sale price for `buy`, the rental price for `rent`,
  and either price when `mode` is missing.
- Ownership and verification are checked on the server, never only in the browser.

## Orders: buying and renting (Stage 2)

An Order:

```
{id, kind: "buy" | "rent", listingId,
 listing: {brand, size, photo | null},
 buyer: {id, displayName}, seller: {id, displayName},
 start | null, end | null,              rentals only; both dates are booked
 delivery: "shipping" | "pickup",
 itemPrice, shippingPrice, serviceFee, total,   what the buyer paid
 commission, sellerPayout,              10% of itemPrice, and the rest
 status: "paid" | "shipped" | "delivered" | "disputed" | "completed",
 deliveredAt | null, releaseAt | null,  releaseAt = deliveredAt + 3 days
 returnedOn | null, lateFee,            rentals only
 problem | null,
 pickupCode | null,                     shown only to the buyer of a pickup order
 createdAt}
```

```
GET  /api/orders/quote?listingId=&kind=&delivery=&start=&end=
  200 {itemPrice, shippingPrice, serviceFee, total}
  400 | 404 | 409                        same rules as POST /api/orders
POST /api/orders   body {listingId, kind, delivery, start?, end?}
  201 Order                              payment taken and held by the site
  400 {error}   missing field; dates invalid, in the past, or outside availability;
                longer than the longest rental tier; delivery option not offered;
                kind not offered by the listing
  401 {error}
  403 {error}   buying or renting your own listing
  404 {error}   listing not found
  409 {error}   dates overlap a booking; dress already sold;
                buying a dress that has upcoming rentals
GET  /api/orders                         200 {buying: [Order], selling: [Order]}
POST /api/orders/:id/shipped             seller; status paid -> shipped
POST /api/orders/:id/pickup              seller; body {code}; status paid -> delivered
POST /api/orders/:id/problem             buyer; body {reason}; delivered -> disputed,
                                         only before releaseAt
POST /api/orders/:id/returned            seller; rentals; body {returnedOn};
                                         sets returnedOn and charges the late fee
  each: 200 Order | 400 bad body or wrong code | 401 | 403 not your role on this order
        | 404 | 409 not allowed in the current status
```

- Gap days: a shipped rental also blocks 4 days before `start` and 4 + extraGapDays days after `end`.
  A pickup rental blocks 1 + extraGapDays days after `end`. A booking whose blocked days overlap
  another booking's blocked days is refused with 409.
- The rental price is the smallest tier that covers the booking (days counted including both ends).
- Late fee = days after `end` until `returnedOn` x `lateFeePerDay`. The seller gets it minus 10%.
- serviceFee = 5% of (itemPrice + shippingPrice), rounded to the nearest cent, paid by the buyer.
  total = itemPrice + shippingPrice + serviceFee. Commission and sellerPayout don't include it.
  Late fees have no service fee.
- Shipping is charged once each way for rentals (outbound and return label), once for sales,
  and not at all for local pickup.
- The server releases held money for delivered orders whose `releaseAt` has passed with
  no problem reported: status becomes `completed` and the seller is paid. On the laptop
  this runs every few minutes; on Vercel a cron job calls the route below once a day.
- A disputed order stays held until the admin decides (admin view is a later step).

### Scheduled release (cron)

```
GET /api/cron/release-payouts
  header Authorization: Bearer <CRON_SECRET>   sent by Vercel's cron job
  200 {released}                         how many orders were released
  401 {error}                            missing or wrong secret, or CRON_SECRET not set
```

### Simulation (not available in production)

Stands in for Shippo's delivery tracking until Shippo is connected.

```
POST /api/simulate/orders/:id/delivered  status shipped -> delivered    200 Order | 404 | 409
```

- Off (404) when `NODE_ENV` is `production` or `VERCEL_ENV` is `production` or `preview`.
  On the live site only pickup orders can reach `delivered` until Shippo is connected.

## Messages (Stage 2)

A conversation is between one member and the seller, about one listing.
There is at most one conversation per (listing, member) pair.

```
Conversation:
{id, listing: {id, brand, photo | null},
 other: {id, displayName},              the person you are talking to
 lastMessage: {body, senderId, createdAt} | null,
 unread,                                messages from the other person you haven't opened
 updatedAt}

Message: {id, conversationId, senderId, body, createdAt}
```

```
POST /api/conversations        body {listingId, buyerId?}
  200 Conversation             it already existed
  201 Conversation             new
  400 {error}                  missing listingId
  401 {error}
  403 {error}                  messaging about your own listing without buyerId;
                               seller naming a buyerId with no order on this listing
  404 {error}                  listing not found
GET  /api/conversations        200 [Conversation]   most recent activity first
GET  /api/conversations/:id/messages
  200 {conversation: Conversation, messages: [Message]}   oldest first; marks them read
  401 | 403 not in this conversation | 404
POST /api/conversations/:id/messages   body {body}
  201 Message
  400 {error}                  empty, or over 2,000 characters
  401 | 403 not in this conversation | 404
```

- Any member can start a conversation about someone else's listing.
- A seller starts one with a buyer (`buyerId`) only if that buyer has an order for the listing,
  for example to arrange a pickup.
- The inbox refreshes by polling (see DECISIONS.md).

## API keys

A program (the MCP server) acts as one member by sending that member's API key:

```
Authorization: Bearer <api key>
```

- The server hashes the key (SHA-256) and looks up the member; only the hash is stored.
  The member is then treated exactly like a logged-in member, and every role check runs as usual.
- An unknown key: `401 {error}`.
- A key may only be used for these routes; anything else with a key: `403 {error}`.
  ```
  GET  /api/me
  GET  /api/orders
  GET  /api/orders/quote
  POST /api/orders
  ```
- A session cookie wins if a request has both.
- Keys are made on the laptop: `npm run api-key -w api -- <email>` asks for the key (hidden),
  needs at least 32 characters, and replaces that member's previous key.

## MCP server

```
POST /api/mcp     MCP over streamable HTTP (stateless, JSON responses)
  header Authorization: Bearer <MCP_SERVER_TOKEN>
  401 {error}     missing or wrong password, or MCP_SERVER_TOKEN not set
```

Its own function (`api/mcp.ts`), not part of the Express app. It calls this API:
`search_dresses` uses `GET /api/listings` and `GET /api/listings/:id` (no key);
`book_rental` uses `POST /api/orders` with the member key in `SECOND_VOWS_API_KEY`.

## Later in Stage 2

Stripe identity and payouts, Shippo labels and tracking, reviews, and admin.
Each is added here before it is built.

## Ports

- The API listens on port 3002. (Not 3001: Equipment Desk uses that, and both may run at once.)
- The web page runs on Vite's port, 5173.
