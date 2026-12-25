'use strict';
// The only file that talks to Catalyst.
const { setTimeout: sleep } = require('node:timers/promises');
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');

const PEOPLE = 'BoardPeople';
const EVENTS = 'BoardEvents';
const PAGE = 300; // how many rows ZCQL returns for one query by default
const MAX_PAGES = 50;
const READ_ATTEMPTS = 4;
// The columns that must have "Is Unique" ticked. The one in BoardEvents is what
// puts all changes in one order, so the limits and conflicts depend on it.
const UNIQUE_COLUMNS = [[PEOPLE, 'person_id'], [PEOPLE, 'key_hash'], [EVENTS, 'event_no']];
let uniqueColumnsChecked = false;

async function getStore(req) {
  // Admin scope, because callers have an access key and no Catalyst account. That
  // makes this function the only guard: call it with a person from identify(), or
  // after assertAdmin().
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);

  // Only SELECTs go through here, so a call that Data Store refuses with 429 can be repeated.
  async function query(table, zcql) {
    for (let attempt = 1; ; attempt++) {
      try {
        return ((await datastore.executeZCQLQuery(zcql)) || []).map((row) => row[table]);
      } catch (err) {
        if (err?.statusCode !== 429 || attempt === READ_ATTEMPTS) throw err;
        await sleep(attempt * 100 + Math.random() * 100);
      }
    }
  }

  // Continues after the last number instead of counting rows. While we read, rows
  // stop being live, and counting would then jump over others.
  async function events(where) {
    const rows = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const found = await query(EVENTS, `SELECT * FROM ${EVENTS} WHERE ${where} AND event_no > ${int(rows.at(-1)?.no || 0)} ORDER BY event_no ASC LIMIT 1,${PAGE}`);
      rows.push(...found.map(toRow));
      if (found.length < PAGE) return rows;
    }
    throw new Error(`${EVENTS} has more rows than this app is made for`);
  }
  const person = async (where) => (await query(PEOPLE, `SELECT * FROM ${PEOPLE} WHERE ${where} LIMIT 1,1`)).map(toPerson)[0];

  return {
    async assertUniqueColumns() {
      if (uniqueColumnsChecked) return;
      for (const [table, name] of UNIQUE_COLUMNS) {
        const column = (await datastore.table(table).getAllColumns()).find((c) => c.column_name === name);
        if (!column || String(column.is_unique) !== 'true') throw new Error(`${table}.${name} must exist and have "Is Unique" ticked`);
      }
      uniqueColumnsChecked = true;
    },

    lastNo: async () => (await query(EVENTS, `SELECT * FROM ${EVENTS} ORDER BY event_no DESC LIMIT 1,1`)).map(toRow)[0]?.no || 0,
    row: async (no) => (await query(EVENTS, `SELECT * FROM ${EVENTS} WHERE event_no = ${int(no)} LIMIT 1,1`)).map(toRow)[0],
    rowByClientKey: async (key) => (await query(EVENTS, `SELECT * FROM ${EVENTS} WHERE client_key = ${literal(key)} LIMIT 1,1`)).map(toRow)[0],
    liveRows: () => events("row_state = 'live'"),
    rowsOfCard: (id) => events(`card_id = ${literal(id)}`),

    insertRow: (r) => datastore.table(EVENTS).insertRow({
      event_no: r.no,
      row_token: r.token,
      row_state: 'live',
      event_kind: r.kind,
      card_id: r.cardId,
      column_id: r.column,
      card_rank: r.rank,
      card_title: r.title,
      text_no: r.textNo,
      place_no: r.placeNo,
      actor_id: r.actorId,
      client_key: r.clientKey,
      created_ms: r.at,
      // Left out when there is nothing to say.
      ...(r.text && { card_text: r.text }),
      ...(r.assignee && { assignee_id: r.assignee }),
    }),
    // The only change to a row after its insert. It only ever goes away from "live",
    // and everyone writes the same value, so it does no harm if two requests do it.
    markRows: (rows, state) => datastore.table(EVENTS).updateRows(rows.slice(0, 200).map((r) => ({ ROWID: r.rowId, row_state: state }))),

    async listPeople() {
      const people = new Map();
      for (let page = 0; page < MAX_PAGES; page++) {
        // LIMIT counts from 1: "LIMIT 1,300" gives the first 300 rows.
        const found = await query(PEOPLE, `SELECT * FROM ${PEOPLE} ORDER BY person_id ASC LIMIT ${page * PAGE + 1},${PAGE}`);
        for (const row of found) people.set(row.person_id, toPerson(row));
        if (found.length < PAGE) return [...people.values()];
      }
      throw new Error(`${PEOPLE} has more rows than this app is made for`);
    },
    findPerson: (id) => person(`person_id = ${literal(id)}`),
    findPersonByKeyHash: (hash) => person(`key_hash = ${literal(hash)}`),
    insertPerson: (p) => datastore.table(PEOPLE).insertRow(fromPerson(p)),
    // The last write wins. That is fine here, because only the admin does this.
    updatePerson: (rowId, patch) => datastore.table(PEOPLE).updateRow({ ROWID: rowId, ...fromPerson(patch) }),
  };
}

// ZCQL has no bind parameters. Only IDs, hashes and numbers are ever put into a
// query, so refuse everything else instead of trying to escape it.
function literal(value) {
  if (typeof value !== 'string' || !/^[a-z0-9-]{1,64}$/.test(value)) throw new Error('Unsafe value for a ZCQL query');
  return `'${value}'`;
}
function int(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Unsafe number for a ZCQL query');
  return String(value);
}

const fromPerson = (p) => ({
  ...(p.id !== undefined && { person_id: p.id }),
  ...(p.name !== undefined && { person_name: p.name }),
  ...(p.keyHash !== undefined && { key_hash: p.keyHash }),
  ...(p.active !== undefined && { person_state: p.active ? 'active' : 'inactive' }),
});
const toPerson = (r) => ({ rowId: String(r.ROWID), id: r.person_id, name: r.person_name || '', keyHash: r.key_hash, active: r.person_state === 'active' });

// Data Store returns numbers as text, so convert them here.
const toRow = (r) => ({
  rowId: String(r.ROWID),
  no: Number(r.event_no),
  token: r.row_token,
  kind: r.event_kind,
  cardId: r.card_id,
  column: r.column_id,
  rank: r.card_rank,
  title: r.card_title,
  text: r.card_text || '',
  assignee: r.assignee_id || '',
  textNo: Number(r.text_no),
  placeNo: Number(r.place_no),
  actorId: r.actor_id,
  clientKey: r.client_key,
  at: Number(r.created_ms),
});

module.exports = { getStore };
