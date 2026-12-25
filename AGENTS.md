# For coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Kanban board on Catalyst by Zoho. One Advanced I/O function that also serves the page, two Data Store tables.

## Layout

- `functions/board_api/board.json`: columns and limits
- `functions/board_api/lib/rank.js`: a rank between two others, no I/O
- `functions/board_api/lib/board.js`: use cases. `change()` is the only way to add a row
- `functions/board_api/lib/people.js`: access keys, admin key, list of people
- `functions/board_api/lib/store.js`: the only file with Catalyst SDK calls
- `functions/board_api/lib/app.js`: routes, body parsing, error answers
- `functions/board_api/page/`: the page, put into one HTML answer by `lib/page.js`
- `dev/`: fake Catalyst API, local server, key maker, race check. Never deployed

## Commands

- `npm run setup`: install the function
- `npm test`: 25 tests
- `npm run dev`: local app with made-up people on `http://127.0.0.1:3000`
- `npm run key`: a new admin key and its hash
- `ADMIN_KEY=... npm run race -- URL`: adds test cards to a deployment and archives them. Ask the user first
- `catalyst deploy --only functions:board_api`: ask the user first

## Catalyst facts this code relies on

- Use `@zcatalyst/auth` 1.0.1 and `@zcatalyst/datastore` 1.0.0, exact versions, Node 22 or later, stack `node24`. On Node 20 an unpinned install silently gives 0.0.x.
- Do not add `zcatalyst-sdk-node` or Web SDK v4. They have been [deprecated since 1 October 2026](https://docs.catalyst.zoho.com/en/announcements/2026/js-sdk-launch/).
- Pass `scope` to every `zcAuth.init`, and the app to every service class: `new Datastore(app)`. Always pass the app to the service class, so calls run with the scope you chose.
- `executeZCQLQuery` is a method of `Datastore` and returns rows wrapped as `{ TableName: { ... } }`. Numbers come back as text.
- Failed calls reject with a plain object `{ statusCode, code, message }`, not an `Error`. Log these fields only. An SDK error can hold request headers.
- The SDK repeats a request after a connection error, so an insert can report a duplicate of itself. Compare `row_token`.
- A missing table and a missing row both give `INVALID_ID`. Do not read it as "not found".
- A conditional UPDATE is not a lock. Use an insert into a unique column.
- ZCQL `=` ignores upper and lower case, unique columns do not. IDs are lower case only for that reason.
- `LIMIT offset,count` counts from 1 and gives up to 300 rows by default. A WHERE takes five conditions by default. ROWID order is not insertion order.
- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
- ZCQL has no bind parameters here. Only checked values may go into a query, see `store.js`.

## Do not change

- `BoardEvents.event_no` must stay unique, and must stay one row of numbers for the whole board. With one for each card, the column limits would no longer hold.
- In `change()`, read the last number first, the cards after it, and the `client_key` last. In another order, a change that arrives in between is missed, or a repeated request gets `card_moved` for its own move.
- The checks inside the `decide` functions must run again after a lost race. Do not move them out of `change()`.
- Read live rows with `event_no > last seen`, never with an offset: rows leave the live set while you read.
- Rows are never deleted. The only update is `row_state`, away from `live`. Mark an archive row only after the older rows of its card.
- Ranks never end in 0 after the eighth digit. `between()` depends on it.
- An edit without `version` must stay impossible.
- A move that fails must put the card back on the page without asking the server, because the server may still be busy.
- Text from people goes into the page with `textContent`.
- Do not claim a live test in README.md or RESULTS.md unless it ran on a live project.
