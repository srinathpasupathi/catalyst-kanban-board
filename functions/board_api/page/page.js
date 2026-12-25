'use strict';
const $ = (id) => document.getElementById(id);

// Everything from the server is added as text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
function notice(message, isBad = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('bad', isBad);
}

const BASE = location.pathname.replace(/\/+$/, '');
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
let key = sessionStorage.getItem('board-key');
let board;
let drag; // the card that is being dragged
let moving = false;
let open; // the card in the dialog: { id, version } or { column } for a new one
let cardKey; // stays the same until we know the result, so trying again cannot save twice

async function api(path, body) {
  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await fetch(`${BASE}/api/${path}`, {
        method: body ? 'POST' : 'GET', headers: { 'x-access-key': key, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
      });
    } catch {
      if (attempt < 3) { await wait(attempt * 500); continue; } // the key in the body makes this safe
      throw new Error('No connection to the server. Please try again.');
    }
    if (response.ok) return response.json();
    // Catalyst can answer 429 before the function runs. That is not our JSON.
    if ((response.status === 429 || response.status === 503) && attempt < 4) { await wait(attempt * 700 + Math.random() * 500); continue; }
    const { error, message, card } = await response.json().catch(() => ({}));
    throw Object.assign(new Error((error && message) || 'The server is busy. Please try again.'), { status: response.status, code: error, card });
  }
}

const personName = (id) => board.people.find((p) => p.id === id)?.name || id;
const allCards = () => board.columns.flatMap((c) => c.cards);
const cardById = (id) => allCards().find((c) => c.id === id);
const columnName = (id) => board.columns.find((c) => c.id === id)?.name || id;

// ---- board ----

async function load() {
  const fresh = await api(`board${board ? `?since=${board.revision}` : ''}`);
  if (fresh.unchanged || drag || (board && fresh.revision < board.revision)) return;
  board = fresh;
  show();
}

function show() {
  const focus = document.activeElement?.closest('.card') && { id: document.activeElement.closest('.card').dataset.id, name: document.activeElement.className };
  const left = $('board').scrollLeft;
  document.title = board.name;
  $('title').textContent = board.name;
  $('name').textContent = board.me.name;
  $('board').replaceChildren(...board.columns.map((column) => {
    const count = column.limit ? `${column.cards.length} of ${column.limit}` : String(column.cards.length);
    const section = el('section', { className: `column${column.limit && column.cards.length >= column.limit ? ' full' : ''}` },
      el('h2', {}, column.name, el('span', { textContent: count })),
      el('ul', { className: 'cards' }, ...column.cards.map(cardNode)));
    section.dataset.id = column.id;
    section.setAttribute('aria-label', `${column.name}, ${count} cards`);
    if (!column.removed) section.append(el('button', { type: 'button', className: 'plain', textContent: 'Add a card', onclick: () => openCard({ column: column.id }) }));
    return section;
  }));
  $('board').scrollLeft = left;
  if (focus) document.querySelector(`.card[data-id="${CSS.escape(focus.id)}"] .${focus.name.split(' ')[0]}`)?.focus({ preventScroll: true });
}

function cardNode(card) {
  const grip = el('button', { type: 'button', className: 'grip', textContent: '\u2807', tabIndex: -1 });
  grip.setAttribute('aria-hidden', 'true');
  const move = el('button', { type: 'button', className: 'move plain', textContent: 'Move', onclick: () => openMove(card.id) });
  move.setAttribute('aria-label', `Move ${card.title}`);
  const node = el('li', { className: 'card' }, el('button', { type: 'button', className: 'open', textContent: card.title, onclick: () => openCard(card) }), grip,
    el('span', { className: 'small', textContent: card.assignee ? personName(card.assignee) : '' }), move);
  node.dataset.id = card.id;
  return node;
}

// Shows the move at once and asks the server. If the server says no, the board
// goes back to what is really saved.
async function move(id, columnId, index) {
  const card = cardById(id);
  if (!card || moving) return;
  const from = board.columns.find((c) => c.id === card.column);
  const to = board.columns.find((c) => c.id === columnId);
  const others = to.cards.filter((c) => c.id !== id);
  const at = Math.max(0, Math.min(index, others.length));
  if (from === to && from.cards.indexOf(card) === at) return show();
  const body = { key: crypto.randomUUID(), column: columnId, place: card.place, after: others[at - 1]?.id || '', ...(others[at] && { before: others[at].id }) };
  const before = board.columns.map((c) => ({ ...c, cards: [...c.cards] }));
  moving = true;
  from.cards = from.cards.filter((c) => c !== card);
  to.cards = [...others.slice(0, at), card, ...others.slice(at)];
  card.column = columnId;
  show();
  try {
    await api(`cards/${id}/move`, body);
    notice(`${card.title}: now in ${to.name}, place ${at + 1} of ${to.cards.length}.`);
  } catch (err) {
    board.columns = before;
    card.column = from.id;
    show();
    // Without any answer we cannot know. The next look at the board tells.
    notice(`${err.message} ${card.title} ${err.status ? 'was not moved' : 'may not have been moved'}.`, true);
  }
  board.revision = -1; // read again, whatever the result
  await load().catch(() => {}); // the page asks again every few seconds
  moving = false;
}

$('board').addEventListener('keydown', (event) => {
  const node = event.target.closest('.card');
  if (!node || !event.shiftKey || !event.key.startsWith('Arrow')) return;
  event.preventDefault();
  const card = cardById(node.dataset.id);
  const columns = board.columns.filter((c) => !c.removed || c.id === card.column);
  const at = columns.findIndex((c) => c.id === card.column);
  const place = columns[at].cards.indexOf(card);
  if (event.key === 'ArrowUp' && place > 0) move(card.id, card.column, place - 1);
  if (event.key === 'ArrowDown' && place < columns[at].cards.length - 1) move(card.id, card.column, place + 1);
  const side = columns[at + { ArrowLeft: -1, ArrowRight: 1 }[event.key]];
  if (side && !side.removed) move(card.id, side.id, place);
});

// ---- drag, with pointer events, so that it works with a finger too ----

$('board').addEventListener('pointerdown', (event) => {
  const node = event.target.closest('.card');
  // A finger drags by the grip only, so the rest of the card still scrolls the page.
  if (!node || moving || event.button || (event.pointerType !== 'mouse' && !event.target.closest('.grip')) || event.target.closest('.move')) return;
  drag = { id: node.dataset.id, node, x: event.clientX, y: event.clientY, pointer: event.pointerId, started: false };
});
document.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.pointer) return;
  if (!drag.started) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
    drag.started = true;
    drag.node.classList.add('dragged');
    document.body.classList.add('dragging');
  }
  event.preventDefault();
  const area = $('board').getBoundingClientRect();
  if (event.clientX > area.right - 40) $('board').scrollLeft += 12;
  if (event.clientX < area.left + 40) $('board').scrollLeft -= 12;
  const column = document.elementFromPoint(event.clientX, event.clientY)?.closest('.column');
  if (!column || board.columns.find((c) => c.id === column.dataset.id).removed) return;
  const below = [...column.querySelectorAll('.card')].find((c) => {
    if (c === drag.node) return false;
    const box = c.getBoundingClientRect();
    return event.clientY < box.top + box.height / 2;
  });
  const list = column.querySelector('.cards');
  if (below) { if (drag.node.nextSibling !== below) list.insertBefore(drag.node, below); } else if (list.lastChild !== drag.node) list.append(drag.node);
});
function endDrag(event) {
  if (!drag || event.pointerId !== drag.pointer) return;
  const { id, node, started } = drag;
  drag = undefined;
  if (!started) return;
  document.body.classList.remove('dragging');
  // A click follows the drag. It must not open the card.
  document.addEventListener('click', (click) => { click.stopPropagation(); click.preventDefault(); }, { capture: true, once: true, signal: AbortSignal.timeout(100) });
  if (event.type === 'pointercancel') return show();
  move(id, node.closest('.column').dataset.id, [...node.parentNode.children].indexOf(node));
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// ---- move without dragging ----

let moveId;
function openMove(id) {
  moveId = id;
  const card = cardById(id);
  $('move-heading').textContent = `Move: ${card.title}`;
  const form = $('move-form');
  form.elements.column.replaceChildren(...board.columns.filter((c) => !c.removed).map((c) => new Option(c.limit ? `${c.name} (${c.cards.length} of ${c.limit})` : c.name, c.id)));
  form.elements.column.value = card.column;
  showSpots();
  $('move-dialog').showModal();
}
function showSpots() {
  const { column, spot } = $('move-form').elements;
  const list = board.columns.find((c) => c.id === column.value)?.cards || [];
  const others = list.filter((c) => c.id !== moveId);
  spot.replaceChildren(new Option('At the top', ''), ...others.map((c) => new Option(`Below: ${c.title}`, c.id)));
  spot.value = list[list.findIndex((c) => c.id === moveId) - 1]?.id || '';
}
$('move-form').elements.column.addEventListener('change', showSpots);
$('close-move').addEventListener('click', () => $('move-dialog').close());
$('move-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const { column, spot } = event.currentTarget.elements;
  $('move-dialog').close();
  // The board can have changed behind the dialog, so look for the card again.
  const others = board.columns.find((c) => c.id === column.value).cards.filter((c) => c.id !== moveId);
  const above = others.findIndex((c) => c.id === spot.value);
  if (spot.value && above < 0) return notice('That place has changed. Please choose again.', true);
  move(moveId, column.value, above + 1);
});

// ---- one card ----

const fields = () => $('card-form').elements;
function fill(card) {
  fields().title.value = card.title || '';
  fields().text.value = card.text || '';
  const people = board.people.filter((p) => p.active || p.id === card.assignee);
  fields().assignee.replaceChildren(new Option('Nobody', ''), ...people.map((p) => new Option(p.name, p.id)));
  fields().assignee.value = card.assignee || '';
}
const typed = () => ({ title: fields().title.value.trim(), text: fields().text.value.trim(), assignee: fields().assignee.value });
const isChanged = () => Object.entries(typed()).some(([name, value]) => value !== (open.saved[name] || ''));

function openCard(card) {
  open = { id: card.id, version: card.version, column: card.column, saved: card };
  cardKey = crypto.randomUUID();
  $('card-heading').textContent = card.id ? 'Card' : `New card in ${columnName(card.column)}`;
  $('card-notice').textContent = '';
  $('conflict').hidden = true;
  $('archive-card').hidden = !card.id;
  $('history').hidden = !card.id;
  $('history').open = false;
  fill(card);
  $('card-dialog').showModal();
}

async function act(action) {
  const buttons = [...$('card-dialog').querySelectorAll('button')];
  buttons.forEach((b) => { b.disabled = true; });
  $('card-notice').textContent = '';
  try {
    await action();
    open = undefined;
    $('card-dialog').close();
    await load().catch(() => {});
  } catch (err) {
    $('card-notice').textContent = err.message;
    if (err.code === 'card_changed') showConflict(err.card);
    if (err.code === 'card_gone') $('card-notice').textContent += '. Your text is still here, so you can copy it.';
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}
// The fields keep what this person has typed. The other version stands beside it.
function showConflict(card) {
  open.theirs = card;
  $('their-title').textContent = card.title;
  $('their-text').textContent = card.text;
  $('their-person').textContent = `Person: ${card.assignee ? personName(card.assignee) : 'nobody'}`;
  $('conflict').hidden = false;
}
async function save() {
  if (!open.id) await api('cards', { key: cardKey, column: open.column, ...typed() });
  else await api(`cards/${open.id}/edit`, { key: cardKey, version: open.version, ...typed() });
  notice(open.id ? 'Card saved.' : 'Card added.');
}
$('card-form').addEventListener('submit', (event) => { event.preventDefault(); act(save); });
// Other text is another change, so it needs another key.
$('card-form').addEventListener('input', () => { cardKey = crypto.randomUUID(); });
$('keep-mine').addEventListener('click', () => act(() => {
  open.version = open.theirs.version;
  cardKey = crypto.randomUUID();
  return save();
}));
$('take-theirs').addEventListener('click', () => {
  const { theirs } = open;
  $('card-dialog').close();
  openCard(theirs);
});
$('archive-card').addEventListener('click', () => {
  if (isChanged() && !confirm('Your changes to this card are not saved. Archive it without them?')) return;
  if (!isChanged() && !confirm('Take this card off the board? This page cannot bring it back.')) return;
  act(async () => {
    await api(`cards/${open.id}/archive`, { key: cardKey, version: open.version });
    notice('Card archived.');
  });
});
const mayClose = () => !open || !isChanged() || confirm('Close without saving your changes?');
$('close-card').addEventListener('click', () => { if (mayClose()) { open = undefined; $('card-dialog').close(); } });
$('card-dialog').addEventListener('cancel', (event) => { if (mayClose()) open = undefined; else event.preventDefault(); });

const VERBS = { created: 'added this card in', moved: 'moved it to', edited: 'changed the text in', archived: 'archived it in' };
$('history').addEventListener('toggle', async () => {
  if (!$('history').open) return;
  $('history-list').replaceChildren(el('li', { textContent: 'Loading' }));
  try {
    const { history } = await api(`cards/${open.id}`);
    $('history-list').replaceChildren(...history.reverse().map((h) => el('li', {},
      el('p', { textContent: `${personName(h.by)} ${VERBS[h.kind]} ${columnName(h.column)}` }), el('p', { className: 'small', textContent: new Date(h.at).toLocaleString() }),
      ...(h.title === undefined ? [] : [el('p', { className: 'box lines', textContent: [h.title, h.text, h.assignee && `Person: ${personName(h.assignee)}`].filter(Boolean).join('\n') })]))));
  } catch (err) {
    $('history-list').replaceChildren(el('li', { textContent: err.message }));
  }
});

// ---- key ----

async function start() {
  $('key-form').hidden = Boolean(key);
  for (const id of ['board', 'who', 'help']) $(id).hidden = !key;
  if (!key) return;
  try {
    await load();
    if ($('notice').classList.contains('bad')) notice('');
    sessionStorage.setItem('board-key', key);
  } catch (err) {
    notice(err.message, true);
    if (err.status === 401) { forget(); $('key-form').hidden = false; }
  }
}
function forget() {
  key = null;
  board = undefined;
  sessionStorage.removeItem('board-key');
  $('board').replaceChildren();
  for (const id of ['board', 'who', 'help']) $(id).hidden = true;
}
$('key-form').addEventListener('submit', (event) => {
  event.preventDefault();
  key = event.currentTarget.elements.key.value.trim();
  event.currentTarget.reset();
  notice('');
  start();
});
$('forget').addEventListener('click', () => { forget(); $('key-form').hidden = false; });

// Looks for changes of others. One small query if nothing has happened.
setInterval(() => {
  if (!key || document.hidden || drag || moving) return;
  if (!board) start(); // the first try failed, for example because the server was busy
  else load().catch((err) => { if (err.status === 401) { forget(); start(); } });
}, 8000);
start();
