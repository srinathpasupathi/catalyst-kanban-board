# Prompt

Paste this into your coding agent, in an empty folder.

```text
Set up this kanban board in my Catalyst by Zoho project:
https://github.com/srinathpasupathi/catalyst-kanban-board

1. Clone the repo. Read AGENTS.md and README.md before you change anything.
2. Check that Node is version 22 or later, then run "npm run setup" and "npm test". Stop if a test fails.
3. Check that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run. Do not ask me for passwords.
4. Show me my Catalyst projects and ask which one to use. Do not pick one yourself.
5. Walk me through README step 1 in the console: both tables with every column, Is Unique on person_id, key_hash and event_no, and no table permissions for App User. Create these for me only if you have a tool for it, and show me the list first.
6. Ask me for the columns of our board and which of them get a limit. Put them in functions/board_api/board.json and show me the file. Run "npm test" again.
7. Copy functions/board_api/catalyst-config.example.json to catalyst-config.json. Ask me to run "npm run key" myself, to keep the admin key in my password manager and to give you only the hash.
8. Run "catalyst init" for the project I chose. Keep the catalyst.json from the repo.
9. Show me what you are about to deploy and wait for my yes. Then run "catalyst deploy --only functions:board_api".
10. Give me the commands from README steps 5 and 6, so that I can run the race check with my admin key and add people.
11. Tell me what README says about moving from access keys to real sign-in.

Keep the unique columns, the numbered rows in BoardEvents and the pinned @zcatalyst versions as they are.

Changes I want: (none)
```
