'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { between, byRank, shift, START } = require('../functions/board_api/lib/rank');

test('a new rank is always strictly between its neighbours', () => {
  const list = [START];
  let seed = 7;
  const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let i = 0; i < 5000; i++) {
    const at = random(list.length + 1);
    const rank = between(list[at - 1], list[at]);
    assert.ok(at === 0 || list[at - 1] < rank, `${list[at - 1]} < ${rank}`);
    assert.ok(at === list.length || rank < list[at], `${rank} < ${list[at]}`);
    assert.ok(rank.length === 8 || !rank.endsWith('0'), rank);
    list.splice(at, 0, rank);
  }
});

test('ranks stay short at the top and at the end, and grow slowly in one gap', () => {
  let top = START;
  let end = START;
  for (let i = 0; i < 100000; i++) { top = between(undefined, top); end = between(end, undefined); }
  assert.equal(top.length, 8);
  assert.equal(end.length, 8);
  for (const side of ['above', 'below']) {
    let [a, b] = [START, shift(START, 1)];
    let moves = 0;
    for (; ; moves++) {
      const rank = between(a, b);
      if (rank.length > 200) break;
      if (side === 'above') a = rank; else b = rank;
    }
    assert.ok(moves > 900, `${side}: ${moves}`);
  }
});

test('no rank between two that are the same or the wrong way round; the ID breaks a tie', () => {
  assert.equal(between('i0000000', 'i0000000'), null);
  assert.equal(between('i0000001', 'i0000000'), null);
  const cards = [{ id: 'c', rank: 'i' }, { id: 'a', rank: 'i' }, { id: 'b', rank: 'h' }];
  assert.deepEqual(cards.sort(byRank).map((c) => c.id), ['b', 'a', 'c']);
});
