import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { BingoRoomCore } from './room.mjs';

function makeContext(db, clients) {
  return { storage: { sql: { exec(statement, ...args) {
    const rows = db.prepare(statement).all(...args);
    return { toArray: () => rows };
  }} }, getWebSockets: () => clients };
}
function api(room, route, { method = 'GET', body, token, ip = 'test' } = {}) {
  return room.fetch(new Request('https://worker.example/api/bingo' + route, {
    method, headers: { 'CF-Connecting-IP': ip,
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  }));
}
test('Persistent master-only history, live message broadcast, validation and logout', async () => {
  const db = new DatabaseSync(':memory:');
  const a = [], b = [];
  const clients = [ { send: text => a.push(JSON.parse(text)) }, { send: text => b.push(JSON.parse(text)) } ];
  const ctx = makeContext(db, clients);
  try {
    let room = new BingoRoomCore(ctx, { BINGO_MASTER_PASSWORD: 'password1234' });
    assert.deepEqual(await (await api(room, '/state')).json(), { numbers: [] });
    assert.equal((await api(room, '/numbers', { method: 'POST', body: { number: 17 } })).status, 401);
    assert.equal((await api(room, '/numbers/17', { method: 'DELETE' })).status, 401);
    assert.equal((await api(room, '/login', { method: 'POST', body: { password: 'bad' } })).status, 401);
    const login = await api(room, '/login', { method: 'POST', body: { password: 'password1234' } });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    assert.equal((await api(room, '/session', { token })).status, 200);
    for (const number of [17, 75]) {
      assert.equal((await api(room, '/numbers', { method: 'POST', body: { number }, token })).status, 200);
    }
    assert.deepEqual(a, [{ numbers: [17] }, { numbers: [17, 75] }]);
    assert.deepEqual(a, b);
    assert.equal((await api(room, '/numbers', { method: 'POST', body: { number: 17 }, token })).status, 409);
    assert.equal((await api(room, '/numbers', { method: 'POST', body: { number: 76 }, token })).status, 400);
    assert.equal((await api(room, '/numbers/17', { method: 'DELETE', token })).status, 200);
    assert.deepEqual(a.at(-1), { numbers: [75] });
    assert.deepEqual(a, b);
    // Simulates an object being evicted and reconstructed with its SQL storage.
    room = new BingoRoomCore(ctx, { BINGO_MASTER_PASSWORD: 'password1234' });
    assert.deepEqual(await (await api(room, '/state')).json(), { numbers: [75] });
    assert.equal((await api(room, '/session', { token })).status, 200);
    assert.equal((await api(room, '/logout', { method: 'POST', token })).status, 200);
    assert.equal((await api(room, '/numbers', { method: 'POST', body: { number: 20 }, token })).status, 401);
  } finally { db.close(); }
});
test('Missing secret is disabled and repeated bad passwords are limited', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    const ctx = makeContext(db, []);
    let room = new BingoRoomCore(ctx, {});
    assert.equal((await api(room, '/login', { method: 'POST', body: { password: 'password1234' } })).status, 503);
    room = new BingoRoomCore(ctx, { BINGO_MASTER_PASSWORD: 'password1234' });
    for (let i = 0; i < 10; i++) assert.equal((await api(room, '/login', { method: 'POST', body: { password: 'wrong' } })).status, 401);
    assert.equal((await api(room, '/login', { method: 'POST', body: { password: 'password1234' } })).status, 429);
  } finally { db.close(); }
});
