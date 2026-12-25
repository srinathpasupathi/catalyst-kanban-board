'use strict';
// The use cases. `store` is what lib/store.js returns.
const { randomUUID } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const { AppError, bad } = require('./errors');
const { parseText, parsePersonId, parseUuid, parseNo } = require('./input');
const { between, byRank, shift } = require('./rank');

const MAX_RANK = 200; // characters, the size of the column card_rank
const PATIENCE_MS = 12000; // how long a change waits for its turn. A choice of this example

// Every row holds the whole card as it was after that change. So the newest live row
// of a card is the card. An older row can still be marked as live for a moment.
function newest(rows) {
  const cards = new Map();
  for (const row of rows) if (!(cards.get(row.cardId)?.no > row.no)) cards.set(row.cardId, row);
  return cards;
}
const onBoard = (rows) => [...newest(rows).values()].filter((card) => card.kind !== 'archived').map((card) => ({ ...card, id: card.cardId }));
const inColumn = (cards, column) => cards.filter((card) => card.column === column).sort(byRank);

function createBoard({ store, settings, now = Date.now, sleep = pause, log = console, maxRank = MAX_RANK, patience = PATIENCE_MS }) {
  const present = (card) => ({
    id: card.cardId, column: card.column, title: card.title, text: card.text, assignee: card.assignee, version: card.textNo, place: card.placeNo,
  });
  const conflict = (code, message, card) => new AppError(409, code, message, card && { card: present(card) });

  // The one way to change anything. All changes of the board share one row of
  // numbers. We read the last number first, then the cards, let `decide` look at
  // them, and add the next number. event_no is unique, so if anything happened
  // meanwhile the number is taken, and `decide` runs again and sees it.
  async function change(person, key, isSame, decide) {
    await store.assertUniqueColumns();
    const until = Date.now() + patience;
    for (let attempt = 1; ; attempt++) {
      const last = await store.lastNo();
      const live = await store.liveRows();
      // After the cards, not beside them. If the same request runs twice and we have
      // seen the change of the other one, we must also see its key.
      const done = await store.rowByClientKey(key);
      if (done) {
        // The same request again, because the first answer got lost.
        if (done.actorId !== person.id || !isSame(done)) throw conflict('key_used', 'This key was already used for another change');
        return done;
      }
      const cards = onBoard(live);
      const wanted = decide(cards, last + 1);
      if (wanted.unchanged) return wanted.unchanged;
      const { id, rowId, ...row } = { ...wanted, no: last + 1, token: randomUUID(), actorId: person.id, clientKey: key, at: now() };
      let failure;
      try {
        await store.insertRow(row);
      } catch (err) {
        failure = err;
      }
      // The SDK repeats an insert after a connection error, so a "duplicate" can be
      // our own row: the token tells.
      const saved = failure && await store.row(row.no);
      if (!failure || saved?.token === row.token) {
        await tidyUp(live, row);
        return row;
      }
      if (!saved && failure.statusCode !== 429 && failure.code !== 'DUPLICATE_VALUE') throw failure;
      if (Date.now() > until) throw new AppError(503, 'busy', 'Many people are changing the board right now. It is safe to try again.');
      await sleep(20 + Math.random() * Math.min(attempt * 40, 300));
    }
  }

  // Takes the rows that `row` replaces out of the live ones. Not fatal: newest()
  // ignores them anyway, and the next change tries again.
  async function tidyUp(live, row) {
    try {
      const cards = newest([...live, row]);
      const old = live.filter((r) => cards.get(r.cardId).no > r.no);
      if (old.length) await store.markRows(old, 'old');
      // Only after the older rows are gone. Otherwise the card would come back.
      const archived = [...cards.values()].filter((card) => card.kind === 'archived');
      const rows = await Promise.all(archived.slice(0, 20).map((card) => (card.rowId ? card : store.row(card.no))));
      if (old.length <= 200 && rows.length) await store.markRows(rows, 'archived');
    } catch (err) {
      log.error(`could not mark old rows: ${err?.statusCode || ''} ${err?.code || ''}`);
    }
  }

  function find(cards, id) {
    const card = cards.find((c) => c.cardId === id);
    if (!card) throw conflict('card_gone', 'This card is not on the board any more');
    return card;
  }
  function parseColumn(id) {
    const column = settings.columns.find((c) => c.id === id);
    if (!column) throw bad(`column must be one of: ${settings.columns.map((c) => c.id).join(', ')}`);
    return column;
  }
  function assertRoom(column, others) {
    if (column.limit && others.length >= column.limit) throw conflict('column_full', `${column.name} is full. Its limit is ${column.limit}.`);
  }
  async function parseAssignee(value) {
    if (value === undefined || value === null || value === '') return '';
    const person = await store.findPerson(parsePersonId(value));
    if (!person?.active) throw bad('There is no active person with this id');
    return person.id;
  }
  const parseCard = async (body) => ({
    title: parseText(body.title, 'title', 1, 150),
    text: parseText(body.text, 'text', 0, 5000, true),
    assignee: await parseAssignee(body.assignee),
  });
  const sameText = (row, card) => row.title === card.title && row.text === card.text && row.assignee === card.assignee;

  // `after` is the card above the new place, or "" for the top. `before` is the card
  // below it. Both can have moved since the person looked, so take what is still
  // there: the card above, else the card below, else the end of the column.
  function placeFor(others, { after, before }) {
    if (after === '') return 0;
    const above = others.findIndex((c) => c.cardId === after);
    if (above >= 0) return above + 1;
    const below = others.findIndex((c) => c.cardId === before);
    return below >= 0 ? below : others.length;
  }

  // After about a thousand moves into the very same gap, a rank gets too long for
  // its column. Then the cards below the gap get short ranks again: the last one
  // first, each in front of the one before. The order never changes on the way.
  async function makeRoom(person, column, from) {
    const cards = inColumn(onBoard(await store.liveRows()), column);
    const below = cards.slice(from).map((c) => c.cardId).reverse();
    for (const id of below) {
      await change(person, randomUUID(), () => true, (latest) => {
        const card = latest.find((c) => c.cardId === id);
        if (!card || card.column !== column) return { unchanged: true };
        const all = inColumn(latest, column);
        const at = all.indexOf(card);
        const rank = at + 1 < all.length ? shift(all[at + 1].rank, -1) : shift(card.rank, below.length + 1);
        const fits = (at === 0 || all[at - 1].rank < rank) && (at + 1 === all.length || rank < all[at + 1].rank);
        return fits ? { ...card, kind: 'spaced', rank } : { unchanged: true };
      });
    }
  }

  // Runs a change that needs a rank, and makes room first if there is none.
  async function placed(person, key, isSame, decide) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      let crowded;
      const row = await change(person, key, isSame, (cards, no) => decide(cards, no, (column, others, at) => {
        const rank = between(others[at - 1]?.rank, others[at]?.rank);
        if (rank && rank.length <= maxRank) return rank;
        crowded = { column, at };
        return null;
      })).catch((err) => { if (err !== CROWDED) throw err; });
      if (row) return present(row);
      await makeRoom(person, crowded.column, crowded.at);
    }
    throw new AppError(503, 'busy', 'There is no room at this place right now. It is safe to try again.');
  }

  return {
    async board(person, { since } = {}) {
      const revision = await store.lastNo();
      if (since === String(revision)) return { revision, unchanged: true };
      const [live, people] = await Promise.all([store.liveRows(), store.listPeople()]);
      const cards = onBoard(live);
      const known = new Set(settings.columns.map((c) => c.id));
      // A column that is gone from board.json still shows its cards, so none get lost.
      const gone = [...new Set(cards.map((c) => c.column))].filter((id) => !known.has(id)).map((id) => ({ id, name: `${id} (removed)`, limit: null, removed: true }));
      return {
        revision,
        name: settings.name,
        me: person,
        people: people.map(({ id, name, active }) => ({ id, name, active })),
        columns: [...settings.columns, ...gone].map((column) => ({ ...column, cards: inColumn(cards, column.id).map(present) })),
      };
    },

    async card(id) {
      const rows = await store.rowsOfCard(parseUuid(id, 'card'));
      if (!rows.length) throw new AppError(404, 'not_found', 'No such card');
      return {
        ...present(rows.at(-1)),
        archived: rows.at(-1).kind === 'archived',
        history: rows.filter((row) => row.kind !== 'spaced').map((row) => ({
          kind: row.kind, by: row.actorId, at: new Date(row.at).toISOString(), column: row.column,
          ...((row.kind === 'created' || row.kind === 'edited') && { version: row.textNo, title: row.title, text: row.text, assignee: row.assignee }),
        })),
      };
    },

    async create(person, body) {
      const key = parseUuid(body.key, 'key');
      const column = parseColumn(body.column);
      const text = await parseCard(body);
      return placed(person, key, (row) => row.kind === 'created' && sameText(row, text), (cards, no, rankAt) => {
        const others = inColumn(cards, column.id);
        assertRoom(column, others);
        const rank = rankAt(column.id, others, others.length);
        if (!rank) throw CROWDED;
        return { kind: 'created', cardId: key, column: column.id, rank, ...text, textNo: no, placeNo: no };
      });
    },

    async move(person, rawId, body) {
      const id = parseUuid(rawId, 'card');
      const key = parseUuid(body.key, 'key');
      const column = parseColumn(body.column);
      const place = parseNo(body.place, 'place');
      const spot = { after: body.after === '' ? '' : body.after && parseUuid(body.after, 'after'), before: body.before && parseUuid(body.before, 'before') };
      return placed(person, key, (row) => row.kind === 'moved' && row.cardId === id && row.column === column.id, (cards, no, rankAt) => {
        const card = find(cards, id);
        if (card.placeNo !== place) throw conflict('card_moved', 'Someone else moved this card meanwhile', card);
        const others = inColumn(cards, column.id).filter((c) => c !== card);
        if (card.column !== column.id) assertRoom(column, others);
        const at = placeFor(others, spot);
        const above = others[at - 1];
        const below = others[at];
        if (card.column === column.id && (!above || above.rank < card.rank) && (!below || card.rank < below.rank)) return { unchanged: card };
        const rank = rankAt(column.id, others, at);
        if (!rank) throw CROWDED;
        return { ...card, kind: 'moved', column: column.id, rank, placeNo: no };
      });
    },

    // `version` is the one that the person had in front of them. A move in between
    // does not change it, so moving and writing do not get in each other's way.
    async edit(person, rawId, body) {
      const id = parseUuid(rawId, 'card');
      const key = parseUuid(body.key, 'key');
      const version = parseNo(body.version, 'version');
      const text = await parseCard(body);
      return present(await change(person, key, (row) => row.kind === 'edited' && row.cardId === id && sameText(row, text), (cards, no) => {
        const card = find(cards, id);
        if (card.textNo !== version) throw conflict('card_changed', 'Someone else changed this card meanwhile', card);
        if (sameText(card, text)) return { unchanged: card };
        return { ...card, ...text, kind: 'edited', textNo: no };
      }));
    },

    async archive(person, rawId, body) {
      const id = parseUuid(rawId, 'card');
      const key = parseUuid(body.key, 'key');
      const version = parseNo(body.version, 'version');
      const row = await change(person, key, (r) => r.kind === 'archived' && r.cardId === id, (cards) => {
        const card = find(cards, id);
        if (card.textNo !== version) throw conflict('card_changed', 'Someone else changed this card meanwhile', card);
        return { ...card, kind: 'archived' };
      });
      return { ...present(row), archived: true };
    },
  };
}

// Thrown inside a change to stop it and make room first.
const CROWDED = new Error('No rank fits here');

module.exports = { createBoard };
