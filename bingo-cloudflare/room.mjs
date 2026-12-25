const PREFIX = '/api/bingo';
const SESSION_MS = 24 * 60 * 60 * 1000;
const LOGIN_WINDOW = 15 * 60 * 1000;
const validNumber = n => Number.isInteger(n) && n >= 1 && n <= 75;
const encoder = new TextEncoder();

export function json(status, data, headers = {}) {
  return Response.json(data, { status, headers: {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers
  } });
}

async function readBody(request) {
  if (!request.body) throw Object.assign(new Error('Invalid JSON.'), { status: 400 });
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, raw = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) {
        await reader.cancel();
        throw Object.assign(new Error('Request too large.'), { status: 413 });
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } finally { reader.releaseLock(); }
  try { return JSON.parse(raw); }
  catch { throw Object.assign(new Error('Invalid JSON.'), { status: 400 }); }
}
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const digest = async value => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
async function passwordMatches(input, secret) {
  if (typeof input !== 'string') return false;
  const [a, b] = await Promise.all([digest(input), digest(secret)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export class BingoRoomCore {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    // Every statement below is synchronous within the single game object.
    this.sql.exec('CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY AUTOINCREMENT, number INTEGER NOT NULL UNIQUE CHECK (number BETWEEN 1 AND 75))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expiry INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS attempts (ip TEXT PRIMARY KEY, count INTEGER NOT NULL, expiry INTEGER NOT NULL)');
  }
  snapshot() {
    return { numbers: this.sql.exec('SELECT number FROM history ORDER BY id').toArray().map(row => row.number) };
  }
  broadcast() {
    const msg = JSON.stringify(this.snapshot());
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(msg); } catch { try { ws.close(1011, 'Reconnect'); } catch {} }
    }
  }
  session(request) {
    const token = (request.headers.get('Authorization') || '').match(/^Bearer ([0-9a-f]{64})$/)?.[1];
    if (!token) return null;
    const row = this.sql.exec('SELECT expiry FROM sessions WHERE token = ?', token).toArray()[0];
    if (!row) return null;
    if (row.expiry <= Date.now()) {
      this.sql.exec('DELETE FROM sessions WHERE token = ?', token);
      return null;
    }
    return token;
  }
  recordAttempt(ip, now) {
    const row = this.sql.exec('SELECT count, expiry FROM attempts WHERE ip = ?', ip).toArray()[0];
    return row && row.expiry > now ? row : { count: 0, expiry: now + LOGIN_WINDOW };
  }
  async fetch(request) {
    try {
      const route = new URL(request.url).pathname.slice(PREFIX.length);
      if (request.method === 'GET' && route === '/state') return json(200, this.snapshot());
      if (request.method === 'GET' && route === '/events') {
        if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
          return json(426, { error: 'WebSocket required.' });
        }
        const [client, server] = Object.values(new WebSocketPair());
        this.ctx.acceptWebSocket(server);
        server.send(JSON.stringify(this.snapshot()));
        return new Response(null, { status: 101, webSocket: client });
      }
      if (request.method === 'POST' && route === '/login') {
        const secret = this.env.BINGO_MASTER_PASSWORD;
        if (typeof secret !== 'string' || !secret) return json(503, { error: 'Master password is not configured.' });
        const now = Date.now();
        const ip = request.headers.get('CF-Connecting-IP') || 'local';
        this.sql.exec('DELETE FROM sessions WHERE expiry <= ?', now);
        this.sql.exec('DELETE FROM attempts WHERE expiry <= ?', now);
        if (this.recordAttempt(ip, now).count >= 10) return json(429, { error: 'Too many login attempts. Try again in 15 minutes.' });
        const data = await readBody(request);
        const matches = await passwordMatches(data?.password, secret);
        const attempt = this.recordAttempt(ip, Date.now());
        if (attempt.count >= 10) return json(429, { error: 'Too many login attempts. Try again in 15 minutes.' });
        if (!matches) {
          this.sql.exec('INSERT OR REPLACE INTO attempts (ip, count, expiry) VALUES (?, ?, ?)', ip, attempt.count + 1, attempt.expiry);
          return json(401, { error: 'Incorrect master password.' });
        }
        this.sql.exec('DELETE FROM attempts WHERE ip = ?', ip);
        const token = hex(crypto.getRandomValues(new Uint8Array(32)));
        this.sql.exec('INSERT INTO sessions (token, expiry) VALUES (?, ?)', token, Date.now() + SESSION_MS);
        return json(200, { token });
      }
      const token = this.session(request);
      if (!token) return json(401, { error: 'Master login required.' });
      if (request.method === 'GET' && route === '/session') return json(200, { authenticated: true });
      if (request.method === 'POST' && route === '/logout') {
        this.sql.exec('DELETE FROM sessions WHERE token = ?', token);
        return json(200, { authenticated: false });
      }
      if (request.method === 'POST' && route === '/numbers') {
        const data = await readBody(request);
        if (!this.session(request)) return json(401, { error: 'Master login required.' });
        const number = data?.number;
        if (!validNumber(number)) return json(400, { error: 'Enter a whole number from 1 to 75.' });
        if (this.snapshot().numbers.includes(number)) return json(409, { error: 'Number ' + number + ' has already been drawn.' });
        this.sql.exec('INSERT INTO history (number) VALUES (?)', number);
        this.broadcast();
        return json(200, this.snapshot());
      }
      const match = route.match(/^\/numbers\/(\d+)$/);
      if (request.method === 'DELETE' && match) {
        const number = Number(match[1]);
        if (!validNumber(number)) return json(400, { error: 'Number must be from 1 to 75.' });
        if (!this.snapshot().numbers.includes(number)) return json(404, { error: 'Number is not in History.' });
        this.sql.exec('DELETE FROM history WHERE number = ?', number);
        this.broadcast();
        return json(200, this.snapshot());
      }
      return json(404, { error: 'Not found.' });
    } catch (err) {
      if (!err.status) console.error('Bingo request failed', err.message);
      return json(err.status || 500, { error: err.status ? err.message : 'Bingo server could not complete the request.' });
    }
  }
}
