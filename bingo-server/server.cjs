'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PREFIX = '/api/bingo';
const SESSION_MS = 24 * 60 * 60 * 1000;
const LOGIN_WINDOW = 15 * 60 * 1000;
const validNumber = n => Number.isInteger(n) && n >= 1 && n <= 75;
const hash = value => crypto.createHash('sha256').update(value).digest();

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
async function body(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 4096) throw Object.assign(new Error('Request too large.'), { status: 413 });
  }
  try { return JSON.parse(raw); }
  catch { throw Object.assign(new Error('Invalid JSON.'), { status: 400 }); }
}

function createBingoServer({ password, dataFile, allowedOrigins = [] }) {
  if (typeof password !== 'string' || !password) throw new Error('Set BINGO_MASTER_PASSWORD before starting the server.');
  const expectedHash = hash(password);
  const origins = new Set(allowedOrigins);
  const sessions = new Map();
  const attempts = new Map();
  const viewers = new Set();
  let numbers = [];
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  if (fs.existsSync(dataFile)) {
    numbers = JSON.parse(fs.readFileSync(dataFile, 'utf8')).numbers;
    if (!Array.isArray(numbers) || !numbers.every(validNumber) || new Set(numbers).size !== numbers.length) {
      throw new Error('Invalid saved Bingo data. Restore or repair the data file before restarting.');
    }
  }
  const snapshot = () => ({ numbers });
  function broadcast() {
    const event = 'data: ' + JSON.stringify(snapshot()) + '\n\n';
    for (const viewer of viewers) {
      if (viewer.writableEnded || viewer.writableLength > 65536) { viewer.destroy(); viewers.delete(viewer); }
      else viewer.write(event);
    }
  }
  function commit(next) {
    // Write first so clients never see a change that wasn't persisted.
    const temp = dataFile + '.tmp';
    fs.writeFileSync(temp, JSON.stringify({ numbers: next }), { mode: 0o600 });
    fs.renameSync(temp, dataFile);
    numbers = next;
    broadcast();
  }
  function session(req) {
    const token = (req.headers.authorization || '').match(/^Bearer ([0-9a-f]{64})$/)?.[1];
    const expires = token && sessions.get(token);
    if (!expires) return null;
    if (Date.now() >= expires) { sessions.delete(token); return null; }
    return token;
  }
  const server = http.createServer(async (req, res) => {
    try {
      const origin = req.headers.origin;
      let sameHost = false;
      
      if (origin) {
        try { sameHost = new URL(origin).host === req.headers.host; } catch {}
        if (!sameHost && !origins.has(origin)) return json(res, 403, { error: 'Origin not allowed.' });
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith(PREFIX + '/')) return json(res, 404, { error: 'Not found.' });
      const route = url.pathname.slice(PREFIX.length);
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '600'
        });
        return res.end();
      }
      if (req.method === 'GET' && route === '/state') return json(res, 200, snapshot());
      if (req.method === 'GET' && route === '/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        res.write('retry: 2000\ndata: ' + JSON.stringify(snapshot()) + '\n\n');
        viewers.add(res);
        res.on('close', () => viewers.delete(res));
        return;
      }
      if (req.method === 'POST' && route === '/login') {
        const ip = req.socket.remoteAddress;
        const now = Date.now();
        const previous = attempts.get(ip);
        const record = previous && now < previous.until ? previous : { count: 0, until: now + LOGIN_WINDOW };
        if (record.count >= 10) return json(res, 429, { error: 'Too many login attempts. Try again in 15 minutes.' });
        const data = await body(req);
        if (typeof data?.password !== 'string' || !crypto.timingSafeEqual(hash(data.password), expectedHash)) {
          // Re-read here to handle concurrent password attempts.
          const current = attempts.get(ip);
          const attempt = current && Date.now() < current.until ? current : record;
          attempt.count += 1;
          attempts.set(ip, attempt);
          return json(res, 401, { error: 'Incorrect master password.' });
        }
        attempts.delete(ip);
        const token = crypto.randomBytes(32).toString('hex');
        sessions.set(token, now + SESSION_MS);
        return json(res, 200, { token });
      }
      const token = session(req);
      if (!token) return json(res, 401, { error: 'Master login required.' });
      if (req.method === 'GET' && route === '/session') return json(res, 200, { authenticated: true });
      if (req.method === 'POST' && route === '/logout') {
        sessions.delete(token);
        return json(res, 200, { authenticated: false });
      }
      if (req.method === 'POST' && route === '/numbers') {
        const data = await body(req);
        if (!session(req)) return json(res, 401, { error: 'Master login required.' });
        const number = data?.number;
        if (!validNumber(number)) return json(res, 400, { error: 'Enter a whole number from 1 to 75.' });
        if (numbers.includes(number)) return json(res, 409, { error: 'Number ' + number + ' has already been drawn.' });
        commit([...numbers, number]);
        return json(res, 200, snapshot());
      }
      const match = route.match(/^\/numbers\/(\d+)$/);
      if (req.method === 'DELETE' && match) {
        const number = Number(match[1]);
        if (!validNumber(number)) return json(res, 400, { error: 'Number must be from 1 to 75.' });
        if (!numbers.includes(number)) return json(res, 404, { error: 'Number is not in History.' });
        commit(numbers.filter(n => n !== number));
        return json(res, 200, snapshot());
      }
      return json(res, 404, { error: 'Not found.' });
    } catch (err) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      if (!err.status) console.error('Bingo request failed:', err.message);
      json(res, err.status || 500, { error: err.status ? err.message : 'Bingo server could not complete the request.' });
    }
  });
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, expiry] of sessions) if (expiry <= now) sessions.delete(key);
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
    for (const viewer of viewers) {
      if (viewer.writableLength > 65536) { viewer.destroy(); viewers.delete(viewer); }
      else viewer.write(': heartbeat\n\n');
    }
  }, 15000);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  server.closeViewers = () => { for (const viewer of viewers) viewer.end(); viewers.clear(); };
  return server;
}
module.exports = { createBingoServer };
if (require.main === module) {
  const server = createBingoServer({
    password: fs.readFileSync(path.join(__dirname, 'password.txt'), 'utf8').trim(),
    dataFile: path.resolve(process.env.BINGO_DATA_FILE || path.join(__dirname, 'data', 'history.json')),
    allowedOrigins: (process.env.BINGO_ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000').split(',').map(s => s.trim()).filter(Boolean)
  });
  const port = Number(process.env.PORT || 8787);
  server.listen(port, '0.0.0.0', () => console.log('Bingo API listening on port ' + port));
  const stop = () => { server.closeViewers(); server.close(() => process.exit(0)); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

