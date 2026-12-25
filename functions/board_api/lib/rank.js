'use strict';
// The place of a card in its column, as text that sorts. No I/O.
//
// A rank is a number with 8 digits in base 36, and more digits after it if needed,
// like the digits after a decimal point. Between two ranks there is always another
// one, so a move changes the card that moves and no other.
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'; // in the order in which text sorts
const HEAD = 8;
const START = 'i0000000'; // the middle, so there is room on both sides

const head = (rank) => parseInt(rank.slice(0, HEAD), 36);
const fromHead = (number) => number.toString(36).padStart(HEAD, '0');
const shift = (rank, steps) => fromHead(head(rank) + steps);

// A new rank after `a` and before `b`. Leave one out at the end of a column.
// Gives null if there is no room, which only happens if a is not before b.
function between(a, b) {
  if (!a && !b) return START;
  if (!b) return shift(a, 1);
  if (!a) return shift(b, -1);
  if (a >= b) return null;
  if (head(b) - head(a) > 1) return fromHead(Math.floor((head(a) + head(b)) / 2));
  let rank = '';
  let top = true; // still the same digits as b, so b is the upper end
  for (let i = 0; ; i++) {
    const low = i < a.length ? DIGITS.indexOf(a[i]) : 0;
    const high = top ? DIGITS.indexOf(b[i]) : DIGITS.length;
    // The last digit is never 0. Nothing would fit between "i" and "i0".
    if (high - low > 1) return rank + DIGITS[Math.floor((low + high) / 2)];
    rank += DIGITS[low];
    if (high > low) top = false;
  }
}

// Two cards never get the same rank in this app. If it happens by other means, such
// as an edit by hand, the ID decides, so that everyone sees the same order.
const byRank = (x, y) => (x.rank < y.rank ? -1 : x.rank > y.rank ? 1 : x.id < y.id ? -1 : 1);

module.exports = { between, byRank, shift, START };
