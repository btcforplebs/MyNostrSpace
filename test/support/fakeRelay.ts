// An in-process Nostr relay for tests (like Nostr Vault web-vault test/support): real sockets on 127.0.0.1, so the
// code under test talks NIP-01 over a WebSocket exactly as it would to a relay, with no network and nothing published.
// Modes: 'normal' (events, then EOSE), 'silent' (events, never EOSE: a slow relay), 'auth' (CLOSED auth-required),
// 'nocount' (COUNT answered with CLOSED, as relays without NIP-45 do).
import { WebSocketServer, type WebSocket } from 'ws';
import { matchFilter, type Filter } from 'nostr-tools/filter';
import type { Event } from 'nostr-tools/pure';

export type FakeMode = 'normal' | 'silent' | 'auth' | 'nocount';

export interface FakeRelay {
  url: string;
  events: Event[];
  /** Every message the relay received, parsed. */
  received: unknown[][];
  mode: FakeMode;
  /** Sends a message to every connected client (a relay that answers late). */
  push(msg: unknown[]): void;
  close(): Promise<void>;
}

export async function fakeRelay(
  events: Event[] = [],
  mode: FakeMode = 'normal',
  /** How long a connect takes to be accepted (a relay on a slow line). */
  connectDelayMs = 0
): Promise<FakeRelay> {
  const wss = new WebSocketServer({
    host: '127.0.0.1',
    port: 0,
    verifyClient: (_info, accept) => void setTimeout(() => accept(true), connectDelayMs),
  });
  await new Promise<void>((r) => wss.once('listening', () => r()));
  const port = (wss.address() as { port: number }).port;
  const relay: FakeRelay = {
    url: `ws://127.0.0.1:${port}`,
    events: [...events],
    received: [],
    mode,
    push: (msg) => {
      for (const c of wss.clients) c.send(JSON.stringify(msg));
    },
    close: () =>
      new Promise<void>((r) => {
        for (const c of wss.clients) c.terminate();
        wss.close(() => r());
      }),
  };
  const send = (ws: WebSocket, msg: unknown[]) => ws.send(JSON.stringify(msg));
  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      let msg: unknown[];
      try {
        msg = JSON.parse(String(data));
      } catch {
        return send(ws, ['NOTICE', 'could not parse']);
      }
      relay.received.push(msg);
      const [type, id, ...rest] = msg as [string, string, ...unknown[]];
      if (type === 'REQ') {
        if (relay.mode === 'auth') return send(ws, ['CLOSED', id, 'auth-required: test']);
        const filters = rest as Filter[];
        const hits = relay.events.filter((e) => filters.some((f) => matchFilter(f, e)));
        for (const e of hits) send(ws, ['EVENT', id, e]);
        if (relay.mode !== 'silent') send(ws, ['EOSE', id]);
      } else if (type === 'COUNT') {
        if (relay.mode === 'nocount') return send(ws, ['CLOSED', id, 'unsupported: no NIP-45']);
        const filters = rest as Filter[];
        send(ws, [
          'COUNT',
          id,
          { count: relay.events.filter((e) => filters.some((f) => matchFilter(f, e))).length },
        ]);
      } else if (type === 'EVENT') {
        const e = id as unknown as Event;
        relay.events.push(e);
        send(ws, ['OK', e.id, true, '']);
      }
    });
  });
  return relay;
}
