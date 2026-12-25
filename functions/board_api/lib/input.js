'use strict';
const { bad } = require('./errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function parseText(value, name, min, max, lines = false) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw bad(`${name} must be text`);
  const clean = value.toWellFormed().replace(/\r\n?/g, '\n').replace(/\p{Cc}/gu, (c) => (lines && c === '\n' ? c : ' ')).trim();
  if (clean.length < min) throw bad(`${name} is required`);
  // Check here: do not rely on the column to refuse a text that is too long.
  if (clean.length > max) throw bad(`${name} can have at most ${max} characters`);
  return clean;
}
function parsePersonId(value) {
  // Lower case only: ZCQL "=" ignores case, a unique column does not.
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{1,29}$/.test(value)) throw bad('A person id must have 2 to 30 lower-case letters, digits or hyphens, and start with a letter');
  return value;
}
function parseUuid(value, name) {
  if (typeof value !== 'string' || !UUID.test(value)) throw bad(`${name} must be a lower-case UUID`);
  return value;
}
function parseNo(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) throw bad(`${name} must be a whole number`);
  return value;
}

module.exports = { parseText, parsePersonId, parseUuid, parseNo };
