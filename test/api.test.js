'use strict';
// The real handler and the real @zcatalyst packages, against a fake Catalyst API.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createFakeCatalyst, CATALYST_HEADERS } = require('../dev/fake-catalyst');
const { TABLES } = require('../dev/fixtures');
const { createHandler } = require('../functions/board_api/lib/app');
const { readSettings } = require('../functions/board_api/lib/settings');

const FUNCTION = path.join(__dirname, '../functions/board_api');
const STORE = require.resolve('../functions/board_api/lib/store');
const ADMIN = 'test-admin-key';
const SETTINGS = { name: 'Test board', columns: [{ id: 'todo', name: 'To do' }, { id: 'doing', name: 'Doing', limit: 3 }, { id: 'done', name: 'Done' }] };
const uuid = () => crypto.randomUUID();
const logged = [];
let adminKeyHash;
let settings;
let options;
let tables;
let fake;
let server;
let base;
let keys;

before(async () => {
  tables = structuredClone(TABLES);
  fake = createFakeCatalyst({ tables });
  await fake.start();
  server = http.createServer((req, res) => {
    Object.assign(req.headers, CATALYST_HEADERS);
    // Loaded for each request: tests can throw away what it remembers.
    createHandler({ getStore: require(STORE).getStore, settings: readSettings(settings), adminKeyHash, log: { error: (line) => logged.push(line) }, ...options })(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await fake.stop();
});
beforeEach(async () => {
  adminKeyHash = crypto.createHash('sha256').update(ADMIN).digest('hex');
  settings = structuredClone(SETTINGS);
  options = {};
  fake.intercept = async () => undefined;
  for (const name of Object.keys(fake.rows)) fake.rows[name] = [];
  keys = {};
  for (const id of ['emma', 'tom', 'mia']) keys[id] = (await ok(admin('people', { id, name: `${id} O'Neil` }))).key;
  logged.length = 0;
});

async function call(method, route, body, headers = {}) {
  const response = await fetch(base + route, {
    method, headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    body: typeof body === 'string' ? body : body && JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text.startsWith('{') ? JSON.parse(text) : text };
}
async function ok(promise) {
  const answer = await promise;
  assert.ok(answer.status < 300, `${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body;
}
const admin = (route, body) => call(body ? 'POST' : 'GET', `/api/admin/${route}`, body, { 'x-admin-key': ADMIN });
const as = (id, route, body) => call(body ? 'POST' : 'GET', `/api/${route}`, body, { 'x-access-key': keys[id] });
const add = (column, title, more = {}) => ok(as('emma', 'cards', { key: uuid(), column, title, ...more }));
const move = (who, card, column, spot = {}, more = {}) => as(who, `cards/${card.id}/move`, { key: uuid(), column, place: card.place, ...spot, ...more });
const edit = (who, card, more) => as(who, `cards/${card.id}/edit`, { key: uuid(), version: card.version, title: card.title, text: card.text, assignee: card.assignee, ...more });
const board = (who = 'emma') => ok(as(who, 'board'));
const titles = async (column) => (await board()).columns.find((c) => c.id === column).cards.map((c) => c.title);
const count = (answers, status) => answers.filter((a) => a.status === status).length;
const isInsert = ({ method, path: p }) => method === 'POST' && p === '/table/BoardEvents/row';
const isMark = ({ method, path: p }) => method === 'PATCH' && p === '/table/BoardEvents/row';
const live = () => fake.rows.BoardEvents.filter((r) => r.row_state === 'live');
const adder = async (column, names) => { const cards = {}; for (const name of names) cards[name] = await add(column, name); return cards; };

// Holds back the first `wanted` inserts until all of them have read the board.
function writeTogether(wanted) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let waiting = 0;
  fake.intercept = async (c) => {
    if (isInsert(c) && waiting < wanted) { if (++waiting === wanted) release(); await gate; }
  };
}

test('main path: add, write, move, history, archive', async () => {
  const card = await add('todo', "Emma's card", { text: 'Line 1\r\nLine 2', assignee: 'tom' });
  assert.equal(card.text, 'Line 1\nLine 2');
  const edited = await ok(edit('tom', card, { title: 'Better title' }));
  const moved = await ok(move('mia', edited, 'done'));
  assert.deepEqual([moved.column, moved.title, moved.version], ['done', 'Better title', edited.version]);
  const { history } = await ok(as('emma', `cards/${card.id}`));
  assert.deepEqual(history.map((h) => [h.kind, h.by, h.column]), [['created', 'emma', 'todo'], ['edited', 'tom', 'todo'], ['moved', 'mia', 'done']]);
  assert.deepEqual([history[0].title, history[1].title], ["Emma's card", 'Better title']);
  await ok(as('emma', `cards/${card.id}/archive`, { key: uuid(), version: moved.version }));
  assert.deepEqual((await board()).columns.flatMap((c) => c.cards), []);
  assert.equal((await ok(as('emma', `cards/${card.id}`))).archived, true);
  assert.equal((await edit('emma', moved, { title: 'x' })).body.error, 'card_gone');
  assert.equal(live().length, 0);
});

test('a move changes one card only and goes exactly where it was dropped', async () => {
  const c = await adder('todo', ['a', 'b', 'c', 'd']);
  await ok(move('emma', c.d, 'todo', { after: c.a.id, before: c.b.id }));
  assert.deepEqual(await titles('todo'), ['a', 'd', 'b', 'c']);
  await ok(move('emma', c.c, 'todo', { after: '', before: c.a.id }));
  assert.deepEqual(await titles('todo'), ['c', 'a', 'd', 'b']);
  await ok(move('emma', c.a, 'todo'));
  assert.deepEqual(await titles('todo'), ['c', 'd', 'b', 'a']);
  assert.equal(fake.rows.BoardEvents.length, 7, 'one row for each change');
  await ok(move('emma', (await board()).columns[0].cards[1], 'todo', { after: c.c.id }));
  assert.equal(fake.rows.BoardEvents.length, 7, 'no row if nothing moves');
});

test('20 people move 20 cards at once: every move counts and everyone sees one order', async () => {
  const names = Array.from({ length: 20 }, (_, i) => `card ${i}`);
  const cards = Object.values(await adder('todo', names));
  const [anchor, below] = Object.values(await adder('done', ['anchor', 'below']));
  writeTogether(20);
  const answers = await Promise.all(cards.map((card, i) => move(['emma', 'tom', 'mia'][i % 3], card, 'done', { after: anchor.id, before: below.id })));
  assert.equal(count(answers, 200), 20, JSON.stringify(answers.find((a) => a.status !== 200)?.body));
  const order = await titles('done');
  assert.deepEqual([order[0], order.at(-1)], ['anchor', 'below']);
  assert.deepEqual(order.slice(1, -1).sort(), [...names].sort());
  const numbers = fake.rows.BoardEvents.map((r) => Number(r.event_no)).sort((a, b) => a - b);
  assert.deepEqual(numbers, Array.from({ length: 42 }, (_, i) => i + 1), 'no gap and no number twice');
  assert.equal(new Set(live().map((r) => r.card_rank)).size, live().length);
});

test('a neighbour that has moved away does not break a move', async () => {
  const c = await adder('todo', ['a', 'b', 'c', 'x']);
  await ok(move('tom', c.a, 'done'));
  await ok(move('emma', c.x, 'todo', { after: c.a.id, before: c.b.id }));
  assert.deepEqual(await titles('todo'), ['x', 'b', 'c'], 'above the card below it');
  await ok(move('tom', c.b, 'done'));
  const x = (await board()).columns[0].cards[0];
  await ok(move('emma', x, 'todo', { after: c.a.id, before: c.b.id }));
  assert.deepEqual(await titles('todo'), ['c', 'x'], 'both are gone: at the end');
});

test('a limit holds when 20 people move and add at the same moment', async () => {
  await add('doing', 'already here');
  const cards = Object.values(await adder('todo', Array.from({ length: 10 }, (_, i) => `card ${i}`)));
  writeTogether(20);
  const answers = await Promise.all([
    ...cards.map((card) => move('emma', card, 'doing')),
    ...cards.map((_, i) => as('tom', 'cards', { key: uuid(), column: 'doing', title: `new ${i}` })),
  ]);
  assert.equal(answers.filter((a) => a.status < 300).length, 2);
  assert.equal(answers.filter((a) => a.body.error === 'column_full').length, 18);
  assert.equal((await titles('doing')).length, 3);
  // Inside a full column, cards can still change places, and leaving makes room.
  const [first] = (await board()).columns[1].cards;
  const last = await ok(move('emma', first, 'doing'));
  assert.equal((await titles('doing'))[2], 'already here');
  await ok(move('emma', last, 'todo'));
  await add('doing', 'fits again');
});

test('two people edit one card: the second gets both versions and nothing is lost', async () => {
  const card = await add('todo', 'Plan', { text: 'first' });
  writeTogether(2);
  const answers = await Promise.all([edit('emma', card, { text: 'by emma' }), edit('tom', card, { text: 'by tom' })]);
  assert.deepEqual([count(answers, 200), count(answers, 409)], [1, 1]);
  const won = answers.find((a) => a.status === 200).body;
  const lost = answers.find((a) => a.status === 409).body;
  assert.equal(lost.error, 'card_changed');
  assert.deepEqual(lost.card, won);
  // Saving on top of the version that was shown works, and history has all three texts.
  const [who, text] = won.text === 'by emma' ? ['tom', 'by tom'] : ['emma', 'by emma'];
  await ok(edit(who, lost.card, { text }));
  const { history } = await ok(as('mia', `cards/${card.id}`));
  assert.deepEqual(history.map((h) => h.text), ['first', won.text, text]);
  // The old version cannot be archived by someone who has not seen the new text.
  assert.equal((await as('mia', `cards/${card.id}/archive`, { key: uuid(), version: card.version })).body.error, 'card_changed');
});

test('moving and writing at the same moment both count', async () => {
  const card = await add('todo', 'Plan');
  writeTogether(2);
  const answers = await Promise.all([edit('emma', card, { title: 'New plan' }), move('tom', card, 'done')]);
  assert.equal(count(answers, 200), 2);
  assert.deepEqual(await titles('done'), ['New plan']);
  assert.deepEqual(await titles('todo'), []);
});

test('two people move the same card: the second is told', async () => {
  const card = await add('todo', 'Plan');
  writeTogether(2);
  const answers = await Promise.all([move('emma', card, 'doing'), move('tom', card, 'done')]);
  assert.deepEqual([count(answers, 200), answers.find((a) => a.status === 409).body.error], [1, 'card_moved']);
  assert.equal(answers.find((a) => a.status === 409).body.card.column, answers.find((a) => a.status === 200).body.column);
});

test('a lost reply and a repeated request change the board once', async () => {
  let left = 1;
  fake.intercept = async (c) => (isInsert(c) && left-- > 0 ? 'drop' : undefined);
  const card = await add('todo', 'once');
  assert.equal(fake.rows.BoardEvents.length, 1);
  fake.intercept = async () => undefined;
  const key = uuid();
  const answers = await Promise.all(Array.from({ length: 10 }, () => move('emma', card, 'done', {}, { key })));
  assert.equal(count(answers, 200), 10);
  assert.equal(fake.rows.BoardEvents.length, 2);
  const create = { key: uuid(), column: 'todo', title: 'twice' };
  const both = await Promise.all([as('tom', 'cards', create), as('tom', 'cards', create)]);
  assert.equal(both[0].body.id, both[1].body.id);
  assert.equal(fake.rows.BoardEvents.length, 3);
  assert.equal((await as('emma', 'cards', create)).body.error, 'key_used', 'the key of someone else');
  assert.equal((await as('tom', 'cards', { ...create, title: 'other' })).body.error, 'key_used', 'the same key with another text');
});

test('a repeated request that sees the move of its twin gets the same answer', async () => {
  const card = await add('todo', 'twin');
  const key = uuid();
  let twin;
  fake.intercept = async (c) => {
    if (twin || !c.body?.query?.includes("row_state = 'live'")) return;
    twin = move('emma', card, 'done', {}, { key });
    await twin; // the first request reads the cards only after this
  };
  const first = await move('emma', card, 'done', {}, { key });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(first.body, (await twin).body);
  assert.equal(fake.rows.BoardEvents.length, 2);
});

test('old rows that could not be marked do no harm and are marked later', async () => {
  const card = await add('todo', 'a');
  fake.intercept = async (c) => (isMark(c) ? { status: 500, code: 'INTERNAL_SERVER_ERROR' } : undefined);
  const moved = await ok(move('emma', card, 'doing'));
  await ok(as('emma', `cards/${card.id}/archive`, { key: uuid(), version: moved.version }));
  assert.equal(live().length, 3);
  assert.deepEqual((await board()).columns.flatMap((c) => c.cards), [], 'the archived card does not come back');
  fake.intercept = async () => undefined;
  for (const title of ['b', 'c', 'd']) await add('doing', title);
  assert.equal(live().length, 3);
  assert.deepEqual(await titles('doing'), ['b', 'c', 'd'], 'the old row does not take a place');
});

test('a gap that is used up gets room again, in the same order', async () => {
  options = { maxRank: 10 };
  const c = await adder('todo', ['a', 'b', 'c', 'd']);
  const expected = ['a', 'b', 'c', 'd'];
  let above = c.a.id;
  for (let i = 0; i < 25; i++) {
    const card = await add('done', `x${i}`);
    above = (await ok(move('emma', card, 'todo', { after: above }))).id;
    expected.splice(i + 1, 0, `x${i}`);
    assert.deepEqual(await titles('todo'), expected);
  }
  assert.ok(fake.rows.BoardEvents.some((r) => r.event_kind === 'spaced'));
  assert.ok(live().every((r) => r.card_rank.length <= 10));
  const { history } = await ok(as('emma', `cards/${c.d.id}`));
  assert.deepEqual(history.map((h) => h.kind), ['created'], 'not shown as a change by a person');
});

test('a board with more than 300 cards is read completely, also while cards change', async () => {
  for (let i = 1; i <= 650; i++) {
    fake.rows.BoardEvents.push({
      ROWID: String(100000 - i), event_no: String(i), row_token: uuid(), row_state: 'live', event_kind: 'created', card_id: uuid(), column_id: 'todo', card_rank: i.toString(36).padStart(8, '0'),
      card_title: `card ${i}`, card_text: null, assignee_id: null, text_no: String(i), place_no: String(i), actor_id: 'emma', client_key: uuid(), created_ms: '1',
    });
  }
  const first = (await board()).columns[0].cards[0];
  // While the board is being read, someone moves a card from the first page.
  let done = false;
  fake.intercept = async (c) => {
    if (!done && c.body?.query?.includes('event_no > 300')) { done = true; await ok(move('tom', first, 'done')); }
  };
  assert.equal((await titles('todo')).length + (await titles('done')).length, 650);
  const seen = await board('mia');
  assert.equal(seen.columns.reduce((sum, c) => sum + c.cards.length, 0), 650);
});

test('nothing new costs one query', async () => {
  await add('todo', 'a');
  const { revision } = await board();
  fake.log.length = 0;
  assert.deepEqual(await ok(as('tom', `board?since=${revision}`)), { revision, unchanged: true });
  assert.equal(fake.log.length, 2, 'the key and the last number');
  await add('todo', 'b');
  assert.equal((await ok(as('tom', `board?since=${revision}`))).columns[0].cards.length, 2);
});

test('cards in a column that was taken out of board.json stay on the board', async () => {
  const card = await add('doing', 'still here');
  settings.columns.splice(1, 1);
  const { columns } = await board();
  assert.deepEqual([columns.at(-1).id, columns.at(-1).removed, columns.at(-1).cards[0].title], ['doing', true, 'still here']);
  assert.equal((await move('emma', card, 'doing')).status, 400);
  await ok(move('emma', card, 'todo'));
  assert.equal((await board()).columns.length, 2);
});

test('every route needs a key, and a key stops working when it is replaced or switched off', async () => {
  const card = await add('todo', 'a');
  for (const headers of [{}, { 'x-access-key': 'board_wrong' }, { 'x-access-key': keys.emma.toUpperCase() }, { 'x-admin-key': ADMIN }]) {
    for (const [method, route, body] of [['GET', 'board'], ['GET', `cards/${card.id}`], ['POST', 'cards', {}], ['POST', `cards/${card.id}/move`, {}], ['POST', `cards/${card.id}/edit`, {}], ['POST', `cards/${card.id}/archive`, {}]]) {
      assert.equal((await call(method, `/api/${route}`, body, headers)).status, 401, route);
    }
  }
  assert.equal((await call('GET', '/api/admin/people', undefined, { 'x-access-key': keys.emma })).status, 401);
  const old = keys.tom;
  keys.tom = (await ok(admin('people/tom', { newKey: true }))).key;
  assert.equal((await call('GET', '/api/board', undefined, { 'x-access-key': old })).status, 401);
  await board('tom');
  await ok(admin('people/tom', { active: false }));
  assert.equal((await as('tom', 'board')).status, 401);
  assert.equal((await as('emma', 'cards', { key: uuid(), column: 'todo', title: 'a', assignee: 'tom' })).status, 400);
  const seen = JSON.stringify([await board(), await ok(admin('people'))]);
  assert.doesNotMatch(seen, /[0-9a-f]{64}|keyHash|board_/);
  adminKeyHash = undefined;
  assert.equal((await admin('people')).status, 503);
});

test('bad input is refused and saves nothing', async () => {
  const card = await add('todo', 'a');
  const good = { key: uuid(), column: 'todo', title: 'x' };
  for (const more of [{ key: 'x' }, { key: undefined }, { column: 'nope' }, { column: "todo' OR 1=1" }, { title: '' }, { title: ' \n ' }, { title: 'x'.repeat(151) }, { title: 5 }, { text: 'x'.repeat(5001) }, { assignee: "tom' OR '1'='1" }, { assignee: 'nobody' }]) {
    assert.equal((await as('emma', 'cards', { ...good, ...more })).status, 400, JSON.stringify(more).slice(0, 60));
  }
  for (const more of [{ place: undefined }, { place: '1' }, { after: 'x' }, { before: "'" }, { column: 'nope' }]) assert.equal((await move('emma', card, 'done', {}, more)).status, 400, JSON.stringify(more));
  assert.equal((await edit('emma', card, { version: null })).status, 400);
  assert.equal((await as('emma', "cards/x'")).status, 400);
  assert.equal((await as('emma', `cards/${uuid()}`)).status, 404);
  assert.equal((await call('POST', '/api/cards', '{', { 'x-access-key': keys.emma })).status, 400);
  assert.equal((await call('POST', '/api/cards', JSON.stringify({ ...good, text: 'x'.repeat(40000) }), { 'x-access-key': keys.emma })).status, 413);
  assert.equal((await call('POST', '/api/cards', 'a=b', { 'x-access-key': keys.emma, 'Content-Type': 'text/plain' })).status, 415);
  assert.equal(fake.rows.BoardEvents.length, 1);
  const hostile = '<img src=x onerror=alert(1)> \'; DROP "x" ü 🙂';
  assert.equal((await add('todo', hostile)).title, hostile);
});

test('nothing is saved if a column is not unique', async () => {
  delete require.cache[STORE];
  tables.BoardEvents.event_no.unique = false;
  try {
    assert.equal((await as('emma', 'cards', { key: uuid(), column: 'todo', title: 'a' })).status, 500);
    assert.match(logged[0], /BoardEvents\.event_no must exist and have "Is Unique" ticked/);
    assert.equal(fake.rows.BoardEvents.length, 0);
  } finally {
    tables.BoardEvents.event_no.unique = true;
  }
});

test('a busy Data Store: reads and inserts are tried again, and the last answer is 503', async () => {
  let left = 3;
  fake.intercept = async (c) => ((isInsert(c) || c.path === '/query') && left-- > 0 ? { status: 429, code: 'TOO_MANY_REQUESTS' } : undefined);
  await add('todo', 'a');
  options = { patience: 0 };
  fake.intercept = async (c) => (isInsert(c) ? { status: 429, code: 'TOO_MANY_REQUESTS' } : undefined);
  const answer = await as('emma', 'cards', { key: uuid(), column: 'todo', title: 'b' });
  assert.deepEqual([answer.status, answer.body.error], [503, 'busy']);
  fake.intercept = async (c) => (c.path === '/query' ? { status: 429, code: 'TOO_MANY_REQUESTS' } : undefined);
  const read = await as('emma', 'board');
  assert.deepEqual([read.status, read.headers.get('retry-after')], [503, '2']);
  fake.intercept = async () => ({ status: 500, code: 'SECRET_THING' });
  const broken = await as('emma', 'board');
  assert.equal(broken.status, 500);
  assert.doesNotMatch(JSON.stringify(broken.body), /SECRET/);
  assert.doesNotMatch(logged.join(), /oauthtoken|x-zc|board_[A-Za-z0-9_-]{43}/);
});

test('the page runs only its own script', async () => {
  const { status, headers, body } = await call('GET', '/');
  assert.equal(status, 200);
  const script = /<script>([\s\S]*)<\/script>/.exec(body)[1];
  const policy = headers.get('content-security-policy');
  assert.ok(policy.includes(crypto.createHash('sha256').update(script).digest('base64')));
  assert.doesNotMatch(policy, /unsafe/);
  assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML|document\.write/);
});

test('board.json is valid, and mistakes in it stop the function', () => {
  readSettings(require('../functions/board_api/board.json'));
  for (const columns of [[], [{ id: 'A', name: 'x' }], [{ id: 'aa' }], [{ id: 'aa', name: 'x', limit: 0 }], [{ id: 'aa', name: 'x', limit: '3' }], [{ id: 'aa', name: 'x' }, { id: 'aa', name: 'y' }]]) {
    assert.throws(() => readSettings({ name: 'x', columns }), /board\.json/);
  }
});

test('SDK rules: always a scope and an app, exact versions', () => {
  const source = fs.readdirSync(path.join(FUNCTION, 'lib')).map((name) => fs.readFileSync(path.join(FUNCTION, 'lib', name), 'utf8')).join('\n');
  assert.doesNotMatch(source, /new Datastore\(\s*\)/);
  assert.ok([...source.matchAll(/zcAuth\.init\(([^)]*)\)/g)].every((m) => m[1].includes('scope:')));
  for (const version of Object.values(require('../functions/board_api/package.json').dependencies)) assert.match(version, /^\d+\.\d+\.\d+$/);
});
