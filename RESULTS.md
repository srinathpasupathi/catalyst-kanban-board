# Test results

What happened when this board ran on a live Catalyst project, with made-up people and cards.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

## Setup

| | |
|---|---|
| Test date | 25 December 2026 |
| Catalyst environment | Development, shared with other tests |
| Data centre | India (`.in`) |
| Function | Advanced I/O, stack `node24` |
| Columns | The ones in `board.json`: "Doing" has a limit of 3 |
| Tables | Columns as in the README. All permissions of `App User` were cleared on both tables, with an API call and not in the console |

These are observations from one morning, not guarantees.

## `npm run race`

Three runs in a row with three rounds each, 20 requests at the same moment over the internet. All three ended with `OK`. "Turned away" means 429 or 503: nothing was saved, and the same request can be sent again.

| Test, 9 rounds | Worked | Refused with 409 | Turned away |
|---|---|---|---|
| 20 cards moved to the top of one column | 10 to 15 | 0 | 5 to 10 |
| All of them into "Doing" | 3 in each round | 4 to 13 | 4 to 13 |
| 20 edits of the same version of one card | 1 in each round | 6 to 15 | 4 to 13 |

The check compared the board with the answers after each round and found no lost move and no card twice.

## 20 people at once

20 people with a key each moved one card each to the top of "Done" at the same moment. A script waited and tried again like the page does: up to four tries, with 0.7 to 2.6 seconds in between.

| Round | Moves saved | Needed a second try | First answer | Half of them done | Last one done |
|---|---|---|---|---|---|
| 1 | 20 of 20 | 6 | 0.2 s | 1.0 s | 2.2 s |
| 2 | 20 of 20 | 5 | 0.2 s | 1.0 s | 2.1 s |
| 3 | 20 of 20 | 6 | 0.2 s | 1.1 s | 2.2 s |

Six of them then read the board. All six saw the same order.

## Inside the function

A temporary function called the same code directly, so that no request was turned away on the way in. That function is not part of this repo.

| Test | Rounds | Result |
|---|---|---|
| 20 moves at once, half of them to the top and half below a card that was moving too | 3 | All 20 saved, the last one after 1.8 to 2.5 seconds. Eight readers saw one order |
| Reading the board again and again during these moves | 175 reads | Never a card missing, never one twice |
| 20 cards into the empty column "Doing" | 1 | 3 in, 17 `column_full` |
| 20 cards into "Doing" when it was full | 2 | 20 `column_full` each time |

## Two people, one card

| At the same moment | Rounds | Result |
|---|---|---|
| Edit and edit | 13 | One saved, the other `card_changed` with the saved text in the answer |
| The refused person saves on top | 5 | Works. The history has all three texts |
| Edit and archive | 13 | 11 times the card was archived first and the edit got `card_gone`. Twice the edit was first, the archive got `card_changed`, and the card stayed |
| Edit and move | 5 | Both saved |
| Move and move | 5 | One saved, the other `card_moved` |
| Move and archive | 5 | The archive won each time, and the move got `card_gone` |
| The same move sent twice with the same key, 0 to 180 ms apart | 12 | Two times 200 with the same answer, one row |

## Data Store

| What the code relies on | Result |
|---|---|
| `event_no > N ORDER BY event_no` on a BigInt column, past 9, 99, 999 and 300 rows | Sorted as numbers. The values come back as text |
| All rows read from the start, 2,688 changes | Numbers 1 to 2,688 without a gap |
| The newest row of each card, worked out from all 1,631 rows at that time, against the board | The same 60 cards in the same order with the same titles |
| Reading a row back straight after the insert | Found 60 of 60 times |
| `updateRows` with 20 rows for the `row_state` mark | All 20 changed |
| A mark that failed | It happened once by itself, with 429 `TOO_MANY_REQUESTS`. The move was saved, and a later change repaired the mark |
| Reading a board of 60 to 84 cards | About 40 ms inside the function |

## Keys and other answers

| Request | Result |
|---|---|
| No key, a wrong key, a key with quotes, the admin key in its place | 401 |
| Admin routes without a key, with a wrong one or with a person's key | 401 |
| A person who was switched off, reading and writing | 401. After switching on again 200 |
| A person with a new key | Old key 401, new key 200 |
| The list of people | Has no keys and no hashes |
| A second person with the same `id` | 409 `id_used` |
| The same `key` with another text, or from another person | 409 `key_used` |
| A title with HTML, a script tag, quotes, SQL, an emoji and a right-to-left mark | Saved and returned unchanged, as JSON. A NUL character in the text was removed |
| A text of 5,000 characters with accents | Complete |
| A title of 151 characters, an empty title, an unknown column or person, an edit without `version`, broken JSON | 400 |
| Another content type, a body over 32 kB | 415, 413 |
| An unknown card, an unknown route | 404 |

The function log held start lines and one line for the failed mark, with a status and a code. No keys, names or texts were in the lines that were read.

## The page

On the live URL, with and without a slash at the end, the page loaded with its styles and script and refused a wrong key. Everything after signing in was tried with the local app.

| Action | Result |
|---|---|
| Drag with the mouse to another column | The card went where it was dropped |
| Shift and an arrow key | The card moved and kept the focus. The place was announced in the status line |
| Move button | Lists the columns and the places |
| Two tabs with two people | The second tab showed the change within 9 seconds |
| Both edit the same card | The second person saw both texts. HTML in a text was shown as text |
| The server answers 429 to everything | After four tries: "The server is busy. Please try again. Order name badges was not moved." The card went back to its place |
| Opening the page while the server answers 429 | The message, and the board as soon as the server answers again |

## Not tested

- Dragging with a real finger, and screen readers
- A connection that breaks during a write (only locally)
- About a thousand moves into the same gap (only locally)
- Several hundred cards on one live board (only locally)
- The Production environment and other data centres
