# Second Vows (working name)

## Purpose
A marketplace where people sell or rent out wedding dresses, and others
buy or rent them. All payments go through the site, so neither side has
to trust a stranger with money.

## Users
- Members: anyone with an account. Every member can buy, rent, and sell.
- Sellers: members who have verified their identity. Only they can publish listings.
- Admin: the site owner. Sees every transaction and settles disputes.

## Features

### Stage 1: accounts, listings, browsing
1. Sign up, log in, log out with email and password.
2. Profile page: the member's listings, reviews, and verification status.
3. Create and edit a listing with photos (1 to 10), brand, size, description,
   sale price (optional), rental price (optional), rental availability dates,
   and delivery options (shipping, local pickup, or both).
   A listing needs at least one of sale price or rental price.
   A listing with a rental price needs availability dates.
4. Only the owner can edit a listing.
5. Browse and search listings by text, with filters for brand, size,
   price range, and buy vs rent.
6. Listing detail page with photos, seller, prices, delivery options,
   and a calendar showing booked rental dates.

### Stage 2: payments, shipping, messaging
7. Sellers verify identity (through Stripe Connect onboarding) before they
   can publish a listing.
8. Checkout for buying: the buyer pays the item price plus shipping plus a 5% service fee.
   The site holds the money.
9. Checkout for renting: the renter picks dates. Booked dates are blocked.
   A booking that overlaps an existing booking on the same listing is refused.
   A booking includes its end date.
   Rental prices come in tiers the seller sets: up to 7 days (required),
   up to 14 days (optional), up to 21 days (optional). The renter pays the
   smallest tier that covers the booking. Longer than the longest offered tier is refused.
   The seller also sets a late fee per day. Each day the dress comes back after
   the booking's end date costs the renter one late fee.
   A sold dress cannot be rented, and a dress with upcoming rentals cannot be bought.
   Gap days: the rental dates are the days the renter has the dress. The site also
   blocks days around each rental for shipping and cleaning:
   - shipped rental: 4 days before (shipping to the renter) and 4 days after
     (return shipping and cleaning);
   - pickup rental: 1 day after (cleaning).
   A seller can add up to 14 extra cleaning days after every rental of a dress.
   Two rentals of the same dress are refused if their blocked days overlap.
   The calendar shows blocked days as unavailable.
10. The site keeps 10% of the item price, rental price, and late fees. Shipping is not commissioned.
    The buyer also pays a service fee at checkout: 5% of the item price plus shipping,
    rounded to the nearest cent. It covers card fees. The seller's payout does not change.
    Late fees have no service fee.
11. Money is released to the seller after the dress is delivered and the
    buyer's inspection window ends with no problem reported.
12. A prepaid shipping label is made for the seller on every order.
    A prepaid return label is included with every rental.
13. Local pickup: the buyer shows a one-time code; the seller enters it
    to confirm the handoff.
14. Messages between members, tied to a listing.
15. Reviews after a completed order, shown on the seller's profile.
16. Orders and rentals dashboard for buyers and sellers.
17. Admin view: all transactions, open disputes, refund or release a payment.

### MCP server (for AI assistants)
18. An MCP server at `/api/mcp` lets an AI assistant (for example the Claude app) search dresses
    and book rentals. It needs its own password (`Authorization: Bearer`) on every request.
19. It acts as one member, through that member's API key. The API finds the member from the key
    and checks what they may do itself; it never trusts a role the assistant claims.
    Only a hash of each key is stored. A key can only place and view that member's orders.
20. Tools: `search_dresses` (reads only: public listing details and open rental dates, never
    a seller's private details) and `book_rental` (books a rental through the same rules as the website).

## Out of Scope (Version 1)
- Countries other than the US; currencies other than USD
- Sign in with Google or other providers
- Real-time chat (messages refresh, they do not stream)
- Offers, bidding, or price negotiation inside the site
- Mobile apps (the website must work on phones)
- Email or text notifications
- Seller reviews (feature 15), rental extensions, and a public message board: cut for version 1, first to add once real rentals are happening

## Done Means

### Stage 1
- Signing up with an email that already has an account is refused.
- A listing with neither a sale price nor a rental price is refused and nothing is saved.
- A listing with a rental price but no availability dates is refused.
- A member who edits another member's listing sees an error. The listing stays unchanged.
- Someone who is not logged in can browse and view listings but cannot create one.
- Filtering by "rent" shows only listings with a rental price.
- Filtering by max price $800 hides a listing priced $900.

### Stage 2
- A member who has not verified identity cannot publish a listing.
- Dress booked June 4-6 for pickup. Booking June 3-5 is refused and nothing is saved.
- Dress booked June 4-6 for pickup. Booking June 6-8 is refused, because a booking includes its end date.
- Dress booked June 4-6 for pickup. Pickup booking June 7-9 is refused (June 7 is the cleaning day);
  pickup booking June 8-10 succeeds.
- Dress booked June 4-6 with shipping (blocked May 31 - June 10). A shipped booking for June 14-16
  is refused (its shipping days start June 10); June 15-17 succeeds.
- A seller who adds 2 extra cleaning days: after a pickup rental June 4-6, pickup June 10 is the
  first day that can be booked.
- A $1,000 sale with $25 shipping charges the buyer $1,076.25 ($51.25 service fee) and pays the seller $900.
- A $150 rental with pickup charges the renter $157.50. A late fee has no service fee.
- No money reaches the seller before delivery plus the inspection window.
- If the buyer reports a problem inside the window, the payment stays held until the admin decides.
- 7-day price $150, 14-day price $250. A 5-day rental costs $150; a 10-day rental costs $250.
- A dress with no 21-day price refuses a 16-day rental.
- Late fee $20 a day, booking ends June 6, dress back June 9: the renter pays $60
  and the seller receives $54.
- Two people trying to book the same dates at the same moment: only one succeeds.

### MCP server
- A request to `/api/mcp` without the right password gets 401.
- An unknown API key gets 401. A key used for anything but orders gets 403.
- `book_rental` refuses a start date in the past, and nothing is saved.
- `book_rental` for dates that overlap a booking passes back the 409 refusal, and nothing is saved.
- `book_rental` with the key of the dress's own seller gets 403, and nothing is saved.
- `search_dresses` never returns a seller's email or id.

## Defaults (chosen for you, change any of them)
- Inspection window: 3 days after delivery, then the payment is released automatically.
- Rental payout: the seller is paid after the dress reaches the renter (same rule as sales).
- Sizes: US dress sizes 0 to 30. Brand is free text.
- Prices are stored in whole cents.
- Gap days: 4 before and 4 after a shipped rental, 1 after a pickup rental (see feature 9).
- The renter pays shipping both ways at checkout (outbound plus the prepaid return label).
  Local pickup has no shipping cost and no return label.
- Until Shippo is connected, shipping is a flat $25 each way.
- Until Stripe is connected, payments are simulated: no real card is charged.

## Open Questions
1. Should rentals take a refundable security deposit for damage? (Owner: you)
2. Is the plan a real launch, or a prototype for now? Everything runs in
   Stripe and Shippo test mode until you decide. (Owner: you)
3. Is the admin just you, or several people? (Owner: you)
