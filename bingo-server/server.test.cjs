'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBingoServer } = require('./server.cjs');

async function start(dataFile) {
  const server = createBingoServer({ password: 'password1234', dataFile, allowedOrigins: ['https://example.com'] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, base: 'http://127.0.0.1:' + server.address().port + '/api/bingo' };
}
async function stop(server) {
  server.closeViewers();
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
}
async function stream(base) {
  const response = await fetch(base + '/events');
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    close: () => reader.cancel(),
    async next() {
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end !== -1) {
          const event = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const line = event.split('\n').find(l => l.startsWith('data: '));
          if (line) return JSON.parse(line.slice(6));
        } else {
          const chunk = await reader.read();
          assert.equal(chunk.done, false);
          buffer += decoder.decode(chunk.value, { stream: true });
        }
      }
    }
  };
}
test('Master-only add/delete, two live viewers, validation, reconnect and persistence', { timeout: 12000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bingo-'));
  const file = path.join(dir, 'history.json');
  let instance = await start(file);
  let a, b, c;
  try {
    const { base } = instance;
    const post = (endpoint, data, token) => fetch(base + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(data)
    });
    a = await stream(base);
    b = await stream(base);
    assert.deepEqual(await a.next(), { numbers: [] });
    assert.deepEqual(await b.next(), { numbers: [] });
    assert.equal((await post('/numbers', { number: 17 })).status, 401);
    assert.equal((await fetch(base + '/numbers/17', { method: 'DELETE' })).status, 401);
    assert.equal((await post('/login', { password: 'wrong' })).status, 401);
    const login = await post('/login', { password: 'password1234' });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    const auth = { Authorization: 'Bearer ' + token };
    assert.equal((await fetch(base + '/session', { headers: auth })).status, 200);
    assert.equal((await post('/numbers', { number: 17 }, token)).status, 200);
    assert.deepEqual(await a.next(), { numbers: [17] });
    assert.deepEqual(await b.next(), { numbers: [17] });
    assert.equal((await post('/numbers', { number: 75 }, token)).status, 200);
    assert.deepEqual(await a.next(), { numbers: [17, 75] });
    assert.deepEqual(await b.next(), { numbers: [17, 75] });
    for (const number of [0, 76, 1.5, '4', null]) {
      assert.equal((await post('/numbers', { number }, token)).status, 400);
    }
    assert.equal((await post('/numbers', { number: 17 }, token)).status, 409);
    assert.equal((await fetch(base + '/numbers/17', { method: 'DELETE', headers: auth })).status, 200);
    assert.deepEqual(await a.next(), { numbers: [75] });
    assert.deepEqual(await b.next(), { numbers: [75] });
    c = await stream(base);
    assert.deepEqual(await c.next(), { numbers: [75] });
    assert.equal((await fetch(base + '/state', { headers: { Origin: 'https://untrusted.example' } })).status, 403);
    const cors = await fetch(base + '/state', { headers: { Origin: 'https://example.com' } });
    assert.equal(cors.headers.get('access-control-allow-origin'), 'https://example.com');
    assert.equal((await post('/logout', {}, token)).status, 200);
    assert.equal((await post('/numbers', { number: 10 }, token)).status, 401);
    await Promise.all([a.close(), b.close(), c.close()]);
    a = b = c = undefined;
    await stop(instance.server);
    instance = await start(file);
    assert.deepEqual(await (await fetch(instance.base + '/state')).json(), { numbers: [75] });
  } finally {
    await Promise.allSettled([a?.close(), b?.close(), c?.close()]);
    await stop(instance.server);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
