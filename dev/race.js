'use strict';
// ADMIN_KEY=... npm run race -- https://YOUR_APP_DOMAIN/server/board_api
// Checks on your own deployment that moves at the same moment all count, that a
// column limit holds, and that of several edits of one text only one is saved.
// It adds test cards and a test person, and archives and switches them off at the end.
const crypto = require('node:crypto');

const ROUNDS = 3;
const TOGETHER = 20;
const base = (process.argv[2] || '').replace(/\/+$/, '');

async function call(path, headers, body) {
  const response = await fetch(`${base}/api/${path}`, {
    method: body ? 'POST' : 'GET', headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
// Catalyst can refuse a request with 429 when many run at once. Repeating is safe,
// because the key in the body stays the same.
async function patiently(...args) {
  for (let attempt = 1; ; attempt++) {
    const answer = await call(...args);
    if (answer.status < 300) return answer.body;
    if ((answer.status !== 429 && answer.status < 500) || attempt === 8) {
      throw new Error(`${args[0]} answered ${answer.status} ${answer.body.error || ''} ${answer.body.message || ''}`);
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 400 + Math.random() * 400));
  }
}
const uuid = () => crypto.randomUUID();
// A short rest first, so that the requests before do not count against these.
async function together(list, action) {
  await new Promise((resolve) => setTimeout(resolve, 2000));
  return Promise.all(list.map(action));
}
function summary(answers) {
  const count = (test) => answers.filter((a) => test(a.status)).length;
  const [worked, refused, stopped] = [count((s) => s < 300), count((s) => s === 409), count((s) => s === 429 || s === 503)];
  return { worked, refused, other: answers.length - worked - refused - stopped, text: `${worked} worked, ${refused} refused, ${stopped} turned away for now (429 or 503), ${answers.length - worked - refused - stopped} other` };
}

async function main() {
  const admin = { 'x-admin-key': process.env.ADMIN_KEY || '' };
  if (!/^https?:\/\//.test(base) || !process.env.ADMIN_KEY) throw new Error('Usage: ADMIN_KEY=... npm run race -- https://YOUR_APP_DOMAIN/server/board_api');
  const id = `race-${crypto.randomBytes(4).toString('hex')}`;
  const { key } = await patiently('admin/people', admin, { id, name: `Race test ${id}` });
  const me = { 'x-access-key': key };
  const mine = new Set();
  const problems = new Set();
  // Each check needs one round with clear answers. An answer that nobody expected spoils it.
  const clear = { moves: false, limit: false, edits: false };
  let surprise = false;
  const column = async (name) => (await patiently('board', me)).columns.find((c) => c.id === name).cards;
  try {
    const { columns } = await patiently('board', me);
    const [from, to] = columns.filter((c) => !c.limit && !c.removed);
    const limited = columns.find((c) => c.limit && !c.removed);
    if (!to) throw new Error('This check needs two columns without a limit in board.json');
    if (limited && limited.cards.length >= limited.limit) throw new Error(`"${limited.name}" is full. Make room there first, or the limit cannot be checked`);
    for (let round = 1; round <= ROUNDS; round++) {
      const cards = [];
      for (let i = 0; i < TOGETHER; i++) {
        const card = await patiently('cards', me, { key: uuid(), column: from.id, title: `Race test ${round}.${i}` });
        mine.add(card.id);
        cards.push(card);
      }
      const moves = await together(cards, (c) => call(`cards/${c.id}/move`, me, { key: uuid(), column: to.id, place: c.place, after: '' }));
      const moved = summary(moves);
      console.log(`Round ${round}: ${TOGETHER} cards moved to the same place at once: ${moved.text}`);
      const there = await column(to.id);
      const wrong = moves.filter((a, i) => (a.status < 300) !== there.some((c) => c.id === cards[i].id)).length;
      if (moves.every((a) => a.status < 300 || a.status === 429) && wrong) problems.add('a move got lost');
      if (new Set(there.map((c) => c.id)).size !== there.length) problems.add('a card is on the board twice');
      if (moved.other) surprise = true;
      if (moved.worked > 1) clear.moves = true;

      if (limited) {
        const now = (await patiently('board', me)).columns.flatMap((c) => c.cards).filter((c) => cards.some((k) => k.id === c.id));
        const entries = summary(await together(now, (c) => call(`cards/${c.id}/move`, me, { key: uuid(), column: limited.id, place: c.place })));
        const size = (await column(limited.id)).length;
        console.log(`         all of them into "${limited.name}" at once: ${entries.text}. It has ${size} of ${limited.limit}`);
        if (size > limited.limit) problems.add('a column has more cards than its limit');
        if (entries.other) surprise = true;
        if (entries.refused && entries.worked) clear.limit = true;
      }

      const [card] = (await patiently('board', me)).columns.flatMap((c) => c.cards).filter((c) => c.id === cards[0].id);
      const edits = summary(await together(cards, (_, i) => call(`cards/${card.id}/edit`, me, { key: uuid(), version: card.version, title: `Edit ${i}` })));
      console.log(`         ${TOGETHER} edits of one text at once: ${edits.text}`);
      if (edits.worked > 1) problems.add('two edits of the same version were saved');
      if (edits.other) surprise = true;
      if (edits.worked === 1 && edits.refused) clear.edits = true;

      for (const c of (await patiently('board', me)).columns.flatMap((x) => x.cards).filter((x) => mine.has(x.id))) {
        await patiently(`cards/${c.id}/archive`, me, { key: uuid(), version: c.version });
      }
    }
    if (!limited) {
      console.log('No column in board.json has a limit, so limits were not checked');
      clear.limit = true;
    }
  } finally {
    for (const c of (await patiently('board', me)).columns.flatMap((x) => x.cards).filter((x) => mine.has(x.id))) {
      await patiently(`cards/${c.id}/archive`, me, { key: uuid(), version: c.version });
    }
    await patiently(`admin/people/${id}`, admin, { active: false });
  }
  const proven = !surprise && Object.values(clear).every(Boolean);
  if (problems.size) console.log(`PROBLEM: ${[...problems].join(', ')}`);
  else console.log(proven ? 'OK: no move lost, limits held, one edit for each version' : 'NOT PROVEN: too few clear answers, run it again');
  process.exitCode = proven && !problems.size ? 0 : 1;
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; });
