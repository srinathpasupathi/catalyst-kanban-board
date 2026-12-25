# Kanban board on Catalyst by Zoho

A small kanban board for a team on Catalyst by Zoho, with columns, cards, limits for each column and a history of every card. Several people can move and edit cards at the same time without losing each other's work.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

- **Moves at the same moment all count.** Everyone sees the same order, and a move saves one row, never a new number for every card.
- **Two people edit the same card:** the second one sees both texts side by side and decides. Nothing that was typed is lost.
- **A column can have a limit.** It holds, also when many cards arrive at once.
- **Every card has a history** with who, when and the earlier texts.
- **Mouse, finger and keyboard.** Drag a card, press its Move button, or use Shift and the arrow keys.

```
browser                                 the function serves the page itself
   |  x-access-key: one key per person
   v
board_api (functions/)                  Advanced I/O function, Node 24
   |  board.json: columns and limits
   v
BoardPeople, BoardEvents                Data Store tables
```

People sign in with an access key that you give them. That keeps the example small and lets you try all of it with curl. Read [From access keys to real sign-in](#from-access-keys-to-real-sign-in) before a team relies on it.

## Status

Run live on 25 December 2026 in the Development environment, with made-up people and cards:

- 20 cards moved at the same moment: no move was lost, and all readers saw the same order;
- 20 cards pushed into a column with a limit of 3 at the same moment: 3 got in, the others were refused;
- two people editing one card at once: one edit was saved, and the other person got the saved text to compare;
- an edit at the same moment as an archive or a move, the same request sent twice, and more than 2,000 changes whose newest rows matched the board;
- access keys: wrong, replaced and switched off.

Of 20 requests at the same moment, Catalyst itself turned some away with 429, mostly 4 to 6. The page sends those again. With the same patience, 20 people who each moved one card at once were all done after about 2 seconds. [RESULTS.md](RESULTS.md) has the numbers.

The page was used in a browser with the local app, at desktop width and at 375 pixels, in light and dark: drag with the mouse, moves with the keyboard and the Move button, two tabs side by side, an edit conflict, and a server that is busy.

**Not tested:** dragging with a real finger. It was only imitated with touch events, so try it on your own phone. The Move button does the same without dragging. Screen readers, the Production environment and many people over a whole day were not tested either.

Also tested locally with 25 automated tests on Node.js 24. They run the real function and the real `@zcatalyst` packages against a small fake of the Catalyst API (`dev/fake-catalyst.js`).

## Try it without Catalyst

You need Node 22 or later.

```bash
npm run setup
npm test
npm run dev
```

`npm run dev` serves the app on `http://127.0.0.1:3000` with data in memory. It prints an admin key and the keys of three made-up people. Open it in two browser windows with two keys to see how they get along.

## Set it up yourself

### 1. Tables

Create two tables in Data Store. Tick Is Unique when you create the column: it [cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/).

`BoardPeople`

| Column | Type | Settings |
|---|---|---|
| `person_id` | VarChar, 30 | **Is Unique**, mandatory |
| `person_name` | VarChar, 100 | |
| `key_hash` | VarChar, 64 | **Is Unique**, mandatory |
| `person_state` | VarChar, 10 | `active` or `inactive` |

`BoardEvents`

| Column | Type | Settings |
|---|---|---|
| `event_no` | BigInt | **Is Unique**, mandatory. 1, 2, 3 for the whole board |
| `row_token` | VarChar, 36 | tells the function which insert was its own |
| `row_state` | VarChar, 10 | `live`, `old` or `archived` |
| `event_kind` | VarChar, 10 | `created`, `moved`, `edited`, `archived` or `spaced` |
| `card_id` | VarChar, 36 | |
| `column_id` | VarChar, 30 | |
| `card_rank` | VarChar, 200 | the place in the column |
| `card_title` | VarChar, 150 | |
| `card_text` | Text | |
| `assignee_id` | VarChar, 30 | |
| `text_no` | BigInt | the `event_no` of the last change of the text |
| `place_no` | BigInt | the `event_no` of the last move |
| `actor_id` | VarChar, 30 | who did it |
| `client_key` | VarChar, 36 | |
| `created_ms` | BigInt | |

For both tables, open [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission for `App User`. A new table can have Select switched on for that role.

### 2. Columns and limits

Edit `functions/board_api/board.json`. Each column has an `id`, a `name` and, if you want, a `limit`. You can change names, order and limits at any time. If you take a column out, its cards stay visible in a column marked "removed" until someone moves them. A lower limit does not push cards out. It only keeps new ones from coming in.

The function refuses to start if something in this file is wrong, and `npm test` reads the file too.

### 3. Admin key

```bash
npm run key
cp functions/board_api/catalyst-config.example.json functions/board_api/catalyst-config.json
```

Keep the admin key in a password manager. Put the hash into `catalyst-config.json` as `ADMIN_KEY_HASH`. The function never needs the key itself.

### 4. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
npm install -g zcatalyst-cli
catalyst login
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy --only functions:board_api
```

The function is called `board_api`, like the one in [catalyst-feedback-board](https://github.com/srinathpasupathi/catalyst-feedback-board). `catalyst deploy` replaces a function of the same name without a warning, so use another project or rename one of them.

`init` may reformat `catalyst.json`. The content must stay the same. The board is at `https://YOUR_APP_DOMAIN/server/board_api/`.

### 5. Check it

Do this before real people use the board, because the check leaves archived cards behind.

```bash
URL=https://YOUR_APP_DOMAIN/server/board_api
ADMIN_KEY=the-key-from-step-3
ADMIN_KEY=$ADMIN_KEY npm run race -- $URL
```

It moves 20 cards at once, pushes them all into a column with a limit, and edits one card 20 times at once. It prints `OK` if no move got lost, the limit held and one edit was saved. It prints `NOT PROVEN` if too few requests got through to tell. It stops at the start if the column with the limit is already full.

### 6. Add people

```bash
curl -H "x-admin-key: $ADMIN_KEY" -H 'Content-Type: application/json' $URL/api/admin/people \
  -d '{"id":"emma","name":"Emma Example"}'
```

The answer has the person's access key. It is shown once, because only its hash is stored.

## API

All paths start with `/server/board_api/api`. Send your key as `x-access-key`.

```bash
KEY=board_...
curl -H "x-access-key: $KEY" $URL/api/board

curl -H "x-access-key: $KEY" -H 'Content-Type: application/json' $URL/api/cards \
  -d "{\"key\":\"$(node -p 'crypto.randomUUID()')\",\"column\":\"todo\",\"title\":\"Book the room\"}"

curl -H "x-access-key: $KEY" -H 'Content-Type: application/json' $URL/api/cards/CARD_ID/move \
  -d "{\"key\":\"$(node -p 'crypto.randomUUID()')\",\"column\":\"doing\",\"place\":1,\"after\":\"\"}"
```

| Route | Body or query | Result |
|---|---|---|
| `GET /board` | `since`, a revision you have | the board, or `{"unchanged":true}` |
| `GET /cards/ID` | | one card with its history |
| `POST /cards` | `key`, `column`, `title`, `text`, `assignee` | 201 |
| `POST /cards/ID/move` | `key`, `column`, `place`, `after`, `before` | 200, or 409 `column_full` or `card_moved` |
| `POST /cards/ID/edit` | `key`, `version`, `title`, `text`, `assignee` | 200, or 409 `card_changed` with the saved card |
| `POST /cards/ID/archive` | `key`, `version` | 200 or 409 |

- `key` is a random UUID that you make for each change. If you get no answer, send the same request again with the same key and it counts once.
- `version` and `place` are numbers that you got with the card. They say which text and which place you were looking at.
- `after` is the ID of the card above the new place, or `""` for the top. `before` is the card below it. Without both, the card goes to the end.

These need `x-admin-key` instead:

| Route | Body |
|---|---|
| `GET /admin/people` | |
| `POST /admin/people` | `id`, `name` |
| `POST /admin/people/emma` | one or more of `name`, `active` (true or false), `"newKey":true` |

## How it stays right

**One order for all changes.** "Count the cards, then move one in" lets two people into the last free place: both count, both move. The public docs and the SDK show no transactions for Data Store. What it does have is unique columns. So every change is a new row in `BoardEvents` with the next number. The function reads the last number, reads the cards, checks the rules, and inserts the next number. If two requests both read number 16, only one of them can add number 17. The other gets `DUPLICATE_VALUE`, reads again and decides again with the new row in view.

**A place between two others.** `card_rank` is text that sorts, a bit like a decimal number: between 1 and 2 there is 1.5, and between 1 and 1.5 there is 1.25. A move gives the card that moves a rank between its new neighbours, and no other card changes. If two cards ever had the same rank, their ID decides, so everyone still sees one order. After about a thousand moves into exactly the same gap, a rank would get too long. Then the function gives the cards below that gap short ranks again, one by one, without changing the order.

**Neighbours that move away.** A move says "below this card, above that one". If the first has gone elsewhere meanwhile, the second decides. If both are gone, the card goes to the end of the column.

**Two people, one card.** An edit says which `version` the person had in front of them. If the card has a newer one, the answer is 409 with the saved card. The page keeps what you typed and shows the other text beside it. You can save yours on top or take theirs, and the history has both. Moving a card does not change its version, so one person can move it while another one writes.

**History for free.** Each row holds the whole card as it was after that change. The newest row of a card is the card. Older rows are marked `old`, so that the board does not have to read them. If that mark fails, nothing goes wrong: the higher number counts, and the next change repairs the mark.

The docs say a unique column will [eliminate duplicate values](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). They do not describe inserts at the same instant, and they do not say that a new row is visible to the next read at once. The rules above depend on both. Both held in the [live test](RESULTS.md), and the race check lets you try it in your own project. A conditional UPDATE is not a lock. Use an insert into a unique column.

## From access keys to real sign-in

An access key is a password that you made for someone. Whoever has it is that person, and you have to hand it over safely and replace it when it leaks. For a real team, change this:

1. Set up [Catalyst Authentication](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/native-catalyst-authentication/hosted-authentication-type/introduction/) and leave public signup off.
2. In `BoardPeople`, add a column `user_id` (VarChar, 50, Is Unique) and fill it with the Catalyst user ID of each person. `key_hash` is no longer needed, so remove it from `UNIQUE_COLUMNS` in `lib/store.js` too.
3. Replace `identify()` in `lib/people.js`. Ask Catalyst who is calling with `zcAuth.init(req, { scope: 'user' })` and `getCurrentUser()`, then look the person up by `user_id`. Never take an ID from the request.
4. Replace the key form on the page with a sign-in button.
5. The browser then sends the session by itself. The function accepts only `Content-Type: application/json` for changes, which a plain form on another site cannot send. Check what else your setup needs against cross-site requests.

[catalyst-expense-approvals](https://github.com/srinathpasupathi/catalyst-expense-approvals) has code for steps 3 and 4.

## Things that can catch you out

- **Old SDK versions on Node 20.** `@zcatalyst/*` 1.x needs Node 22 or later. On Node 20, `npm install @zcatalyst/auth` without a version quietly installs 0.0.4. The versions here are pinned; keep them pinned.
- **A forgotten Is Unique.** The function checks the three columns before its first write and refuses to save anything if one is not unique. The reason is in the function log.
- **One change at a time.** All changes of the board wait for each other. That is what makes the limits exact, and it is fine for a team. With very many changes in the same second, some can end with 503 `busy`. The page tries again by itself, and trying again is safe. If it still does not get through, it puts the card back and says so.
- **Other people's changes appear after up to about 8 seconds.** The page asks for news with one small request. It is not a live connection.
- **Archived is final on this page.** The rows stay in the table and `GET /cards/ID` still shows the card, but there is no list of archived cards and no button to bring one back.
- **Everyone can change everything.** There are no roles and no private cards. Everyone with a key sees all cards and names.
- **Do not edit or delete rows in `BoardEvents` by hand.** The app works everything out from them.
- **History keeps deleted text.** If someone writes a password into a card and takes it out again, it is still in the table.
- **The key stays in `sessionStorage`** until the tab is closed. The app sets no cookies of its own, but Catalyst adds technical ones.
- **ZCQL returns up to 300 rows for one query by default.** The function reads on from the last number it has seen. Counting rows with an offset would jump over cards while others change the board.
- **`new Datastore(app)`, always with the app.** Always pass the app to the service class, so calls run with the scope you chose. A test checks it.
- **A deploy replaces the environment variables** with the ones in `catalyst-config.json`. Change them there, not only in the console.

## When not to use this

If you need several boards, files, comments, due dates, reports or notifications, use a finished product such as [Zoho Projects](https://www.zoho.com/projects/) or [Zoho Sprints](https://www.zoho.com/sprints/). Use this when you want a small board you can change, or a pattern for lists that several people sort and edit at the same time.

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-appointment-booking](https://github.com/srinathpasupathi/catalyst-appointment-booking): take bookings without double booking
- [catalyst-event-tickets](https://github.com/srinathpasupathi/catalyst-event-tickets): register people for an event and check QR tickets at the door
- [catalyst-feedback-board](https://github.com/srinathpasupathi/catalyst-feedback-board): collect ideas and votes from visitors
- [catalyst-knowledge-base](https://github.com/srinathpasupathi/catalyst-knowledge-base): publish a help centre that search engines and AI assistants can read

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
