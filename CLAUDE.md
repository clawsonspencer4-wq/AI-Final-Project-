# Rules for the AI

- Read SPEC.md, DECISIONS.md and API.md at the start of every session.
- Stack: TypeScript; React + Vite in web/, Express in server/, Postgres.
  Stripe Connect for payments, Shippo for shipping. Don't add other frameworks.
- Build in the stages in SPEC.md. Finish and check one stage before starting the next.
- Do only what the current request asks. Do not add features
  that are not in SPEC.md.
- Follow API.md exactly: the same paths, fields and status codes.
- Money is whole cents. A rental booking includes its end date.
- Payments are simulated until Stripe test keys are in .env.
- Payments and shipping run in test mode only until I say otherwise.
- Never change an existing test to make it pass without telling me why.
- Run the checks before saying a task is done, and show the result.
- Use only made-up data. Never put a password or key in a file; keys go in
  a .env file that is not committed.
