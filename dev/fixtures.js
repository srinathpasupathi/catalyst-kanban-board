'use strict';
// The tables from the README.
const TABLES = {
  BoardPeople: {
    person_id: { unique: true, max: 30 }, person_name: { max: 100 }, key_hash: { unique: true, max: 64 }, person_state: { max: 10 },
  },
  BoardEvents: {
    event_no: { unique: true, int: true }, row_token: { max: 36 }, row_state: { max: 10 }, event_kind: { max: 10 }, card_id: { max: 36 }, column_id: { max: 30 },
    card_rank: { max: 200 }, card_title: { max: 150 }, card_text: { max: 10000 }, assignee_id: { max: 30 }, text_no: { int: true }, place_no: { int: true },
    actor_id: { max: 30 }, client_key: { max: 36 }, created_ms: { int: true },
  },
};

module.exports = { TABLES };
