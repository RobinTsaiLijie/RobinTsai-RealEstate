import React, { useEffect, useRef, useState } from 'react';
import './Bingo.css';

const API = (process.env.REACT_APP_BINGO_API_URL || '').replace(/\/+$/, '') + '/api/bingo';
// Scope login tokens to the specific backend (local and cloud sessions differ).
const TOKEN_KEY = 'homeswithr.bingo.master:' + API;
const USE_WEBSOCKET = process.env.REACT_APP_BINGO_TRANSPORT === 'websocket';
const NUMBERS = Array.from({ length: 75 }, (_, i) => i + 1);
function readToken() {
  try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}
function saveToken(value) {
  try {
    if (value) sessionStorage.setItem(TOKEN_KEY, value);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* Session still works in memory. */ }
}
async function api(path, options = {}) {
  const response = await fetch(API + path, {
    ...options, cache: 'no-store',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Could not connect to the Bingo server.');
    error.status = response.status;
    throw error;
  }
  if (response.headers.get('content-type')?.includes('application/json') !== true) {
    throw new Error('Bingo server is not configured.');
  }
  return data;
}

export default function Bingo() {
  const [history, setHistory] = useState(null);
  const [connected, setConnected] = useState(false);
  const [token, setToken] = useState(readToken);
  const [showLogin, setShowLogin] = useState(false);
  const [password, setPassword] = useState('');
  const [entry, setEntry] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const entryRef = useRef(null);
  const pendingRef = useRef(false);

  useEffect(() => {
    let stopped = false;
    let socket;
    let retryTimer;
    let heartbeatTimer;
    let lastPong = 0;
    const receive = (event) => {
      try {
        if (event.data === 'pong') { lastPong = Date.now(); return; }
        const next = JSON.parse(event.data);
        if (!Array.isArray(next.numbers)) return;
        setHistory(next.numbers);
        setConnected(true);
      } catch { setConnected(false); }
    };

    // Local Node.js backend continues to use Server-Sent Events.
    if (!USE_WEBSOCKET) {
      const stream = new EventSource(API + '/events');
      stream.onmessage = receive;
      stream.onerror = () => setConnected(false);
      return () => stream.close();
    }

    // Cloudflare Durable Objects use hibernatable WebSockets.
    const socketUrl = new URL(API + '/events', window.location.href);
    socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
    const connect = () => {
      if (stopped) return;
      socket = new WebSocket(socketUrl.href);
      socket.onmessage = receive;
      socket.onopen = () => {
        lastPong = Date.now();
        heartbeatTimer = setInterval(() => {
          if (Date.now() - lastPong > 90000) {
            setConnected(false);
            socket.close();
          } else if (socket.readyState === WebSocket.OPEN) {
            socket.send('ping');
          }
        }, 25000);
      };
      socket.onerror = () => {
        setConnected(false);
        socket.close();
      };
      socket.onclose = () => {
        clearInterval(heartbeatTimer);
        if (!stopped) {
          setConnected(false);
          retryTimer = setTimeout(connect, 2000);
        }
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(heartbeatTimer);
      socket?.close();
    };
  }, []);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    api('/session', { headers: { Authorization: 'Bearer ' + token } }).catch((err) => {
      if (active && err.status === 401) {
        saveToken('');
        setToken('');
        setError('Your master session has ended. Please log in again.');
      }
    });
    return () => { active = false; };
  }, [token]);
  // Restoring a saved session must not scroll visitors down to Bingo on page load.
  useEffect(() => {
    if (token) entryRef.current?.focus({ preventScroll: true });
  }, [token]);

  const numbers = history || [];
  const called = new Set(numbers);
  const last = numbers[numbers.length - 1];
  const begin = () => {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    return true;
  };
  const finish = () => {
    pendingRef.current = false;
    setBusy(false);
  };
  const handleError = (err) => {
    if (err.status === 401 && token) {
      saveToken('');
      setToken('');
      setShowLogin(true);
    }
    setError(err.message || 'Something went wrong. Please try again.');
  };
  const auth = { Authorization: 'Bearer ' + token };

  async function login(event) {
    event.preventDefault();
    if (!begin()) return;
    try {
      const result = await api('/login', { method: 'POST', body: JSON.stringify({ password }) });
      saveToken(result.token);
      setToken(result.token);
      setPassword('');
      setShowLogin(false);
      setMessage('Master login successful.');
    } catch (err) { handleError(err); }
    finally { finish(); }
  }
  async function logout() {
    if (!begin()) return;
    try {
      await api('/logout', { method: 'POST', headers: auth });
    } catch (err) {
      if (err.status !== 401) setError('Server could not revoke the session. Logged out on this device.');
    } finally {
      saveToken('');
      setToken('');
      setShowLogin(false);
      setEntry('');
      finish();
    }
  }
  async function addNumber(event) {
    event.preventDefault();
    if (!token) return;
    const value = Number(entry);
    if (!/^\d+$/.test(entry.trim()) || !Number.isInteger(value) || value < 1 || value > 75) {
      setError('Enter a whole number from 1 to 75.');
      return;
    }
    if (!begin()) return;
    try {
      await api('/numbers', { method: 'POST', headers: auth, body: JSON.stringify({ number: value }) });
      setEntry('');
      setMessage('Number ' + value + ' added.');
    } catch (err) { handleError(err); }
    finally { finish(); entryRef.current?.focus(); }
  }
  async function deleteNumber(value) {
    if (!token || busy || !window.confirm('Remove number ' + value + ' from History?')) return;
    if (!begin()) return;
    try {
      await api('/numbers/' + value, { method: 'DELETE', headers: auth });
      setMessage('Number ' + value + ' removed.');
    } catch (err) { handleError(err); }
    finally { finish(); entryRef.current?.focus(); }
  }

  return (
    <section id="bingo" className="section bingo-section" aria-labelledby="bingo-heading">
      <div className="bingo-heading">
        <h2 id="bingo-heading">Bingo</h2>
        <span className={`bingo-status ${connected ? 'is-live' : ''}`} role="status">
          <span aria-hidden="true" />
          {connected ? 'Live' : history ? 'Reconnecting…' : 'Connecting…'}
        </span>
      </div>
      <div className="bingo-panel">
        <div className="bingo-summary">
          <div className="bingo-latest">
            <span>Latest number</span>
            <strong aria-live="polite">{last ?? '—'}</strong>
          </div>
          <div className="bingo-progress">
            <span>Numbers drawn</span>
            <strong>{numbers.length}<small> / 75</small></strong>
            <progress value={numbers.length} max="75" aria-label="Numbers drawn" />
          </div>
        </div>
        <div className="bingo-master">
          {token ? (
            <>
              <div className="bingo-master-heading">
                <h3>Master controls</h3>
                <button className="bingo-text-button" type="button" onClick={logout} disabled={busy}>Log out</button>
              </div>
              <form className="bingo-form" onSubmit={addNumber}>
                <label htmlFor="bingo-number">Drawn number</label>
                <div className="bingo-form-row">
                  <input id="bingo-number" ref={entryRef} type="text" inputMode="numeric" autoComplete="off"
                    value={entry} placeholder="1–75" onChange={(e) => setEntry(e.target.value)} readOnly={busy} />
                  <button type="submit" disabled={busy || !entry.trim()}>Add number</button>
                </div>
                <p className="bingo-hint">Press Enter to add. Tap a green number to remove a wrong entry.</p>
              </form>
            </>
          ) : showLogin ? (
            <form className="bingo-form" onSubmit={login}>
              <div className="bingo-master-heading">
                <h3>Master login</h3>
                <button className="bingo-text-button" type="button" disabled={busy} onClick={() => { setShowLogin(false); setPassword(''); setError(''); }}>Cancel</button>
              </div>
              <label htmlFor="bingo-password">Password</label>
              <div className="bingo-form-row">
                <input id="bingo-password" type="password" autoComplete="current-password"
                  value={password} onChange={(e) => setPassword(e.target.value)} required />
                <button type="submit" disabled={busy}>Log in</button>
              </div>
            </form>
          ) : (
            <button className="bingo-login-button" type="button" onClick={() => { setShowLogin(true); setError(''); }}>Master login</button>
          )}
          {error && <p className="bingo-error" role="alert">{error}</p>}
          {message && <p className="bingo-message" role="status">{message}</p>}
        </div>
        <div className="bingo-history">
          <div className="bingo-history-heading">
            <h3>History</h3>
            <div className="bingo-legend">
              <span><i className="bingo-key drawn" /> Drawn</span>
              <span><i className="bingo-key" /> Not drawn</span>
            </div>
          </div>
          {!connected && <p className="bingo-hint">
            {history ? 'Showing the last received history. Updates will resume when connected.' : 'Waiting for the shared Bingo history.'}
          </p>}
          <div className="bingo-grid" aria-label="Bingo numbers 1 to 75">
            {NUMBERS.map((value) => {
              const isCalled = called.has(value);
              const className = `bingo-cell${isCalled ? ' is-drawn' : ''}`;
              return token && isCalled ? (
                <button key={value} type="button" className={className} disabled={busy} onClick={() => deleteNumber(value)}
                  aria-label={`Remove drawn number ${value}`} title={`Remove ${value}`}>{value}</button>
              ) : (
                <div key={value} className={className} aria-label={`Number ${value}, ${history ? isCalled ? 'drawn' : 'not drawn' : 'status unknown'}`}>{value}</div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
