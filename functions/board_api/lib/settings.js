'use strict';
// Checks board.json when the function starts.
function readSettings({ name, columns }) {
  const wrong = (text) => new Error(`board.json: ${text}`);
  if (typeof name !== 'string' || !name) throw wrong('name is missing');
  if (!Array.isArray(columns) || !columns.length) throw wrong('columns is empty');
  for (const column of columns) {
    if (!/^[a-z][a-z0-9-]{1,29}$/.test(column.id)) throw wrong('a column id needs 2 to 30 lower-case letters, digits or hyphens');
    if (typeof column.name !== 'string' || !column.name) throw wrong(`column ${column.id} has no name`);
    if (column.limit !== undefined && !(Number.isInteger(column.limit) && column.limit > 0)) throw wrong(`the limit of ${column.id} must be a whole number above 0`);
  }
  if (new Set(columns.map((c) => c.id)).size !== columns.length) throw wrong('two columns have the same id');
  return { name, columns: columns.map(({ id, name: title, limit }) => ({ id, name: title, limit: limit || null })) };
}

module.exports = { readSettings };
