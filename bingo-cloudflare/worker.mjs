import { DurableObject } from 'cloudflare:workers';
import { BingoRoomCore, json } from './room.mjs';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/bingo/')) {
      return json(404, { error: 'Not found.' });
    }
    const allowed = new Set((env.BINGO_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean));
    const origin = request.headers.get('Origin');
    const isSameOrigin = origin === url.origin;
    if (origin && !isSameOrigin && !allowed.has(origin)) {
      return json(403, { error: 'Origin not allowed.' });
    }
    const cors = origin ? {
      'Access-Control-Allow-Origin': origin,
      'Vary': 'Origin'
    } : {};
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600'
      } });
    }
    try {
      const stub = env.BINGO_ROOM.get(env.BINGO_ROOM.idFromName('main-game'));
      const response = await stub.fetch(request);
      // Forward a WebSocket upgrade response unchanged.
      if (response.status === 101) return response;
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(cors)) headers.set(key, value);
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return json(503, { error: 'Bingo backend unavailable. Please try again.' }, cors);
    }
  }
};

export class BingoRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = new BingoRoomCore(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  async fetch(request) { return this.room.fetch(request); }
  // Public sockets receive snapshots only. They cannot modify the game.
  webSocketMessage(ws) { ws.close(1008, 'Read-only socket'); }
  webSocketClose(ws) { try { ws.close(1000, 'Connection closed'); } catch {} }
  webSocketError(ws) { try { ws.close(1011, 'WebSocket error'); } catch {} }
}
