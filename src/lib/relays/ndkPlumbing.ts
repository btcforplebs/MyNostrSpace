// Wires the relay rules in this folder into the app's one NDK instance:
// - a gate on every connect: dead hosts never, a relay whose last connect failed waits out its cool-down
//   (coolDown.ts), and a budgeted host (relay.damus.io) waits for its window once its budget is spent (budget.ts);
// - every REQ / EVENT / COUNT to a budgeted host spends its budget; an empty budget closes that relay until it refills;
// - hidden-tab parking (hiddenPark.ts) and `online` (cool-downs end, waiting relays connect at once);
// - resume: NDK never re-sends a live REQ after a relay reconnects, so a live subscription on a relay that dropped
//   (or was parked) went quiet for good. On reconnect each one is sent again, from `since` = when the relay dropped;
// - a request whose last reader stopped is closed at once, EOSE or not;
// - NIP-42 AUTH only on "auth-required", once per connection (authGate.ts). The challenge NDK hands its auth policy
//   is only noted: signing there would prompt the user for every relay that sends a challenge on connect.
// NDK internals touched here (NDK 2.18): NDKRelay.connectivity (connect, send, onMessage, auth, _status,
// openEventPublishes, openCountRequests, retryPendingAuthPublishes) and NDKRelay.subs.subscriptions (NDKRelaySubscription
// status/items/execute). The relay-rule tests cover the pure parts; this file is the thin adapter.
import NDK, { NDKEvent, type NDKFilter, type NDKRelay } from '@nostr-dev-kit/ndk';
import { RELAY_CONFIG, isDeadRelay } from '../../utils/relay.ts';
import { relayBudget, type HostBudget } from './budget.ts';
import { coolDowns } from './coolDown.ts';
import { hiddenParking, type ParkRelay } from './hiddenPark.ts';
import { authGate, AUTH_WAIT_MS } from './authGate.ts';
import { resumeFilters } from './resume.ts';

const STATUS = { DISCONNECTED: 1, RECONNECTING: 2, CONNECTED: 5, AUTHENTICATED: 8 } as const;
const RS_STATUS = { PENDING: 1, RUNNING: 3, CLOSED: 4 } as const;

interface Connectivity {
  connect(timeoutMs?: number, reconnect?: boolean): Promise<void>;
  send(message: string): Promise<void> | void;
  onMessage(ev: MessageEvent): void;
  auth(event: NDKEvent): Promise<unknown>;
  retryPendingAuthPublishes?: () => void;
  _status: number;
  openEventPublishes?: Map<string, unknown>;
  openCountRequests?: Map<string, unknown>;
}
interface RelaySubItem {
  subscription: { closeOnEose: boolean };
  filters: NDKFilter[];
}
interface RelaySub {
  status: number;
  fingerprint: string;
  items: Map<string, RelaySubItem>;
  close(): void;
  _subId?: string;
  execute(): void;
}
const connectivityOf = (r: NDKRelay) =>
  (r as unknown as { connectivity: Connectivity }).connectivity;
interface RelaySubManager {
  subscriptions: Map<string, RelaySub[]>;
  onRelaySubscriptionClose(rs: RelaySub): void;
}
const relaySubManagerOf = (r: NDKRelay) => (r as unknown as { subs?: RelaySubManager }).subs;
const relaySubsOf = (r: NDKRelay) => relaySubManagerOf(r)?.subscriptions;

/** Relays a signer (a bunker link) answers on: never parked, gated or budgeted. */
export const signerRelays = new Set<string>();

// Per NDK instance (React StrictMode builds the NDK twice in development and keeps one).
const attached = new WeakMap<NDK, RelayPlumbing>();
/** Whether a request to `url` can't go now (dead, cooling down, out of budget). Used by fetchEventsSettled. */
export const relayUnavailable = (ndk: NDK, url: string) =>
  attached.get(ndk)?.unavailable(url) ?? false;

export interface RelayPlumbing {
  unavailable(url: string): boolean;
  forgetDeclinedAuth(): void;
  stop(): void;
}

export function attachRelayPlumbing(
  ndk: NDK,
  {
    budgets = RELAY_CONFIG.budgets as Record<string, HostBudget>,
    win = globalThis as unknown as Window,
    doc = (globalThis as { document?: Document }).document,
  } = {}
): RelayPlumbing {
  const already = attached.get(ndk);
  if (already) return already;
  const norm = (u: string) => u.replace(/\/+$/, '');
  const isSigner = (url: string) => signerRelays.has(norm(url));
  const cool = coolDowns();
  const budget = relayBudget({ budgets });
  const wrapped = new WeakSet<NDKRelay>();
  const conns = new Map<string, number>(); // url -> connection number (AUTH is once per connection)
  const attempting = new Set<string>(); // url: a connect went out and hasn't opened yet
  const droppedAt = new Map<string, number>(); // url -> when a connected relay went down
  const lastUsed = new Map<string, number>();
  const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const relayAt = (url: string) => ndk.pool.relays.get(url);

  /** When `url` may be opened (ms epoch): 0 now, Infinity never. */
  const openAt = (url: string) => {
    if (isSigner(url)) return 0;
    if (isDeadRelay(url)) return Infinity;
    return Math.max(cool.until(url), budget.openAt(url));
  };

  const retryAt = (relay: NDKRelay, at: number) => {
    if (!Number.isFinite(at) || retryTimers.has(relay.url)) return;
    const t = setTimeout(
      () => {
        retryTimers.delete(relay.url);
        if (
          relayAt(relay.url) === relay &&
          relay.status <= STATUS.DISCONNECTED &&
          !parking.parked.has(relay.url)
        )
          relay.connect().catch(() => {});
      },
      Math.max(0, at - Date.now())
    );
    retryTimers.set(relay.url, t);
  };

  const gate = authGate<NDKEvent>({
    who: () => ndk.activeUser?.pubkey ?? '',
    authWait: signerRelays.size ? AUTH_WAIT_MS.nip46 : AUTH_WAIT_MS.other,
    sign: async (url, challenge) => {
      const e = new NDKEvent(ndk);
      e.kind = 22242;
      e.tags = [
        ['relay', url],
        ['challenge', challenge],
      ];
      await e.sign();
      return e;
    },
    send: async (url, e) => {
      const r = relayAt(url);
      if (!r) throw new Error('relay gone');
      await connectivityOf(r).auth(e);
    },
  });

  const authRequired = (relay: NDKRelay) => {
    const c = connectivityOf(relay);
    gate.authRequired(relay.url, conns.get(relay.url) ?? 0).then((ok) => {
      // Every auth-required on this connection shares one AUTH; only the first answer acts on it.
      if (!ok || relayAt(relay.url) !== relay || c._status === STATUS.AUTHENTICATED) return;
      c._status = STATUS.AUTHENTICATED;
      relay.emit('authed'); // NDK re-sends the subscriptions that were waiting on it
      c.retryPendingAuthPublishes?.();
    });
  };

  // A returning visitor's screens read before the signer answers (NostrContext): a relay that said auth-required in
  // that gap is asked again once the account is known, on the same connection, instead of staying stuck until it
  // reconnects.
  const onActiveUser = () => {
    if (!ndk.activeUser?.pubkey) return;
    for (const [url, conn] of gate.takeUnsigned()) {
      const r = relayAt(url);
      if (r && (conns.get(url) ?? 0) === conn) authRequired(r);
    }
  };
  ndk.on('activeUser:change', onActiveUser);

  /** Re-send every live subscription that was running on `relay` when it dropped. */
  const resume = (relay: NDKRelay, dropped: number) => {
    for (const list of relaySubsOf(relay)?.values() ?? []) {
      for (const rs of list) {
        if (rs.status !== RS_STATUS.RUNNING || !rs.items.size) continue;
        for (const item of rs.items.values()) {
          if (!item.subscription.closeOnEose) item.filters = resumeFilters(item.filters, dropped);
        }
        rs.status = RS_STATUS.PENDING;
        rs._subId = undefined;
        rs.execute();
      }
    }
  };

  /** Closes the requests on `relay` nobody reads any more. */
  const closeUnread = (relay: NDKRelay) => {
    for (const list of [...(relaySubsOf(relay)?.values() ?? [])])
      for (const rs of list) if (!rs.items.size && rs.status !== RS_STATUS.CLOSED) rs.close();
  };

  const wrap = (relay: NDKRelay) => {
    if (wrapped.has(relay)) return;
    wrapped.add(relay);
    const url = relay.url;
    const c = connectivityOf(relay);

    const connect = c.connect.bind(c);
    c.connect = async (timeoutMs, reconnect) => {
      // NDK only opens from DISCONNECTED / RECONNECTING; any other call is a no-op of its own.
      if (c._status !== STATUS.DISCONNECTED && c._status !== STATUS.RECONNECTING)
        return connect(timeoutMs, reconnect);
      const at = openAt(url);
      if (at === Infinity) return;
      if (attempting.has(url) && !isSigner(url)) {
        // The last attempt never opened (NDK's connect timeout retries without a close): that's a failure too.
        attempting.delete(url);
        retryAt(relay, cool.failed(url));
        return;
      }
      if (at > Date.now()) return retryAt(relay, at);
      attempting.add(url);
      return connect(timeoutMs, reconnect);
    };

    const send = c.send.bind(c);
    c.send = (message: string) => {
      lastUsed.set(url, Date.now());
      if (!isSigner(url) && /^\["(REQ|EVENT|COUNT)"/.test(message) && !budget.take(url)) {
        // Out of budget: this relay goes quiet until it refills; the request is answered by the other relays.
        relay.disconnect();
        retryAt(relay, budget.openAt(url));
        return;
      }
      return send(message);
    };

    const onMessage = c.onMessage;
    c.onMessage = function (ev: MessageEvent) {
      lastUsed.set(url, Date.now());
      try {
        const d = JSON.parse(String(ev.data));
        const reason = String(
          (d[0] === 'CLOSED' ? d[2] : d[0] === 'OK' && d[2] === false ? d[3] : '') ?? ''
        );
        if (reason.startsWith('auth-required')) authRequired(relay);
      } catch {
        /* NDK reports bad frames itself */
      }
      return onMessage.call(this, ev);
    };

    // NDK cleans a finished request up twice, and the second time drops whichever other one with the same kind of filter
    // is listed. That one was then never closed: it went out with no filter at all if its reader had left by then.
    const list = relaySubManagerOf(relay);
    if (list) {
      const drop = list.onRelaySubscriptionClose.bind(list);
      list.onRelaySubscriptionClose = (rs) => {
        if (list.subscriptions.get(rs.fingerprint)?.includes(rs)) drop(rs);
      };
    }

    const subscribe = relay.subscribe.bind(relay);
    relay.subscribe = (...args: Parameters<NDKRelay['subscribe']>) => {
      if (parking.parked.has(url)) parking.used(url);
      subscribe(...args);
      // NDK leaves a request open at a relay that hasn't sent EOSE when its last reader stops, so one that never does
      // kept it for as long as the page was open. (NDK's own "close" listener is added first, so it has run by then.)
      args[0].once('close', () => closeUnread(relay));
    };

    relay.on('connect', () => {
      attempting.delete(url);
      cool.connected(url);
      conns.set(url, (conns.get(url) ?? 0) + 1);
    });
    relay.on('ready', () => {
      const t = droppedAt.get(url);
      droppedAt.delete(url);
      if (t) resume(relay, t);
    });
    relay.on('disconnect', () => {
      if (attempting.delete(url)) {
        if (!isSigner(url)) retryAt(relay, cool.failed(url));
      } else if (!droppedAt.has(url)) {
        droppedAt.set(url, Date.now());
      }
    });
  };

  // Gate relays NDK adds later (outbox, temporary, user lists); wrap them before NDK connects them.
  ndk.relayConnectionFilter = (url) => isSigner(url) || openAt(url) <= Date.now();
  const addRelay = ndk.pool.addRelay.bind(ndk.pool);
  ndk.pool.addRelay = (relay, connect) => {
    wrap(relay);
    return addRelay(relay, connect);
  };
  // (Named so: NDK's useTemporaryRelay is not a React hook, and a local of that name trips rules-of-hooks.)
  const addTemporaryRelay = ndk.pool.useTemporaryRelay.bind(ndk.pool);
  ndk.pool.useTemporaryRelay = (relay, ...rest) => {
    wrap(relay);
    return addTemporaryRelay(relay, ...rest);
  };
  for (const relay of ndk.pool.relays.values()) wrap(relay);

  ndk.relayAuthDefaultPolicy = async (relay, challenge) => {
    gate.challenge(relay.url, conns.get(relay.url) ?? 0, challenge);
    return false; // noted, not signed: see authRequired
  };

  const parkRelay = (r: NDKRelay): ParkRelay => ({
    url: r.url,
    connected: () => r.status >= STATUS.CONNECTED,
    inFlight: () => {
      const c = connectivityOf(r);
      return (c.openEventPublishes?.size ?? 0) > 0 || (c.openCountRequests?.size ?? 0) > 0;
    },
    disconnect: () => r.disconnect(),
    connect: () => {
      r.connect().catch(() => {});
    },
  });
  const parking = hiddenParking({
    relays: () => [...ndk.pool.relays.values()].map(parkRelay),
    isHidden: () => doc?.visibilityState === 'hidden',
    lastUsed: (url) => lastUsed.get(url) ?? 0,
    isSignerRelay: isSigner,
  });
  const onVisibility = () => parking.changed();
  doc?.addEventListener?.('visibilitychange', onVisibility);

  const onOnline = () => {
    cool.online();
    for (const [url, t] of retryTimers) {
      clearTimeout(t);
      retryTimers.delete(url);
    }
    for (const r of ndk.pool.relays.values())
      if (r.status <= STATUS.DISCONNECTED && !parking.parked.has(r.url) && openAt(r.url) === 0)
        r.connect().catch(() => {});
  };
  win?.addEventListener?.('online', onOnline);

  const plumbing: RelayPlumbing = {
    unavailable: (url) => !isSigner(url) && openAt(url) > Date.now(),
    forgetDeclinedAuth: () => gate.forgetDeclined(),
    stop() {
      ndk.off('activeUser:change', onActiveUser);
      parking.stop();
      doc?.removeEventListener?.('visibilitychange', onVisibility);
      win?.removeEventListener?.('online', onOnline);
      for (const t of retryTimers.values()) clearTimeout(t);
      retryTimers.clear();
      attached.delete(ndk);
    },
  };
  attached.set(ndk, plumbing);
  return plumbing;
}
