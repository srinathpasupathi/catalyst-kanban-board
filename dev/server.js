'use strict';
// npm run dev: the function on this computer with a fake Catalyst behind it.
// Data is in memory, so it only listens on 127.0.0.1 and must never be deployed.
const http = require('node:http');
const crypto = require('node:crypto');
const { createFakeCatalyst, CATALYST_HEADERS } = require('./fake-catalyst');
const { TABLES } = require('./fixtures');

const PORT = Number(process.env.PORT || 3000);
const BASE = '/server/board_api';
const CARDS = [
  ['todo', 'Order name badges', 'Ask for a sample first.', 'emma'], ['todo', 'Book the room for March'], ['todo', 'Write the invitation', 'Two short paragraphs are enough.\nMention the parking.'],
  ['doing', 'Check the projector', '', 'tom'], ['doing', 'Plan the menu'], ['review', 'Budget for the team day', '', 'mia'], ['done', 'Choose a date'],
];

async function main() {
  const fake = createFakeCatalyst({ tables: TABLES });
  await fake.start();
  const adminKey = crypto.randomBytes(32).toString('base64url');
  process.env.ADMIN_KEY_HASH = crypto.createHash('sha256').update(adminKey).digest('hex');
  const api = require('../functions/board_api');

  const server = http.createServer((req, res) => {
    if (!req.url.startsWith(BASE)) return res.writeHead(302, { Location: `${BASE}/` }).end();
    req.url = req.url.slice(BASE.length).replace(/^(?!\/)/, '/');
    Object.assign(req.headers, CATALYST_HEADERS);
    return api(req, res);
  });
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${BASE}`;
  const post = async (path, headers, body) => (await fetch(`${url}/api/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  })).json();
  console.log(`${url}/\nAdmin key: ${adminKey}`);
  let key;
  for (const [id, name] of [['emma', 'Emma Example'], ['tom', 'Tom Example'], ['mia', 'Mia Example']]) {
    ({ key } = await post('admin/people', { 'x-admin-key': adminKey }, { id, name }));
    console.log(`${name}: ${key}`);
  }
  for (const [column, title, text, assignee] of CARDS) await post('cards', { 'x-access-key': key }, { key: crypto.randomUUID(), column, title, text, assignee });
}

main();
