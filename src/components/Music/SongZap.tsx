// Zap a Nostr song (NIP-57, each zap names the song with ["a", address] and its event id). A song with `zap` tags
// pays every payee their part (lib/music/zapSplits.ts, Nostr Vault SongZapSplit #3226): the sheet shows who gets
// what, a payee with no Lightning address is listed and left out (their share goes to the rest). Each part is its
// own checked invoice (lib/zaps/requestZap.ts); a NIP-07 `zap` or WebLN wallet pays them, else each shows as a QR.
import { useEffect, useState } from 'react';
import { useNostr } from '../../context/NostrContext';
import { requestZapInvoice } from '../../lib/zaps/requestZap';
import { getProfile, wantProfiles } from '../../hooks/profileCache';
import type { Song } from '../../lib/music/songs';
import { percentLabel, splitShares, type ZapSplit } from '../../lib/music/zapSplits';

type Wallet = { pay: (pr: string) => Promise<unknown> } | null;

function walletOf(): Wallet {
  const w = window as unknown as {
    nostr?: { zap?: (pr: string) => Promise<unknown> };
    webln?: { enable?: () => Promise<void>; sendPayment?: (pr: string) => Promise<unknown> };
  };
  if (w.nostr?.zap) return { pay: (pr) => w.nostr!.zap!(pr) };
  if (w.webln?.sendPayment)
    return {
      pay: async (pr) => {
        await w.webln!.enable?.();
        return w.webln!.sendPayment!(pr);
      },
    };
  return null;
}

const nameOf = (pk: string) => {
  const p = getProfile(pk);
  return p?.displayName || p?.name || `${pk.slice(0, 8)}…`;
};
const takesZaps = (pk: string) => {
  const p = getProfile(pk);
  return !!(p?.lud16 || p?.lud06);
};

export function SongZap({ song }: { song: Song }) {
  const { ndk, user, login } = useNostr();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('21');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [invoices, setInvoices] = useState<{ name: string; pr: string }[]>([]);

  const payees: ZapSplit[] = song.splits.length
    ? song.splits
    : [{ pubkey: song.pubkey, relay: null, weight: 1 }];
  const key = payees.map((p) => p.pubkey).join(',');

  useEffect(() => {
    if (!open || !ndk) return;
    let live = true;
    wantProfiles(ndk, key.split(',').filter(Boolean))
      .catch(() => {})
      .then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [open, ndk, key]);

  const payable = payees.filter((p) => takesZaps(p.pubkey));
  const left = payees.filter((p) => !payable.includes(p));
  const n = Math.floor(Number(amount));
  const ok = Number.isFinite(n) && n >= 1 && n <= 10_000_000;
  const shares = ok ? splitShares(payable, n) : [];

  const send = async () => {
    if (!user) {
      await login();
      return;
    }
    setBusy(true);
    setStatus('');
    setInvoices([]);
    const wallet = walletOf();
    const failed: string[] = [];
    const unpaid: { name: string; pr: string }[] = [];
    let paid = 0;
    // One after another: each is its own zap request and invoice, and a wallet pays one at a time.
    for (const s of shares.filter((x) => x.sats > 0)) {
      try {
        const { pr } = await requestZapInvoice(ndk, {
          recipient: s.pubkey,
          profile: getProfile(s.pubkey) ?? undefined,
          amountSats: s.sats,
          eventId: song.id,
          aTag: song.address,
          kind: song.kind,
          comment: `Zap for "${song.title}" from MyNostrSpace`,
          relays: ndk.pool.connectedRelays().map((r) => r.url),
        });
        if (wallet) {
          try {
            await wallet.pay(pr);
            paid++;
            continue;
          } catch {
            /* show it to pay by hand */
          }
        }
        unpaid.push({ name: nameOf(s.pubkey), pr });
      } catch (e) {
        failed.push(`${nameOf(s.pubkey)} (${(e as Error)?.message ?? e})`);
      }
    }
    setInvoices(unpaid);
    setStatus(
      [
        paid ? `Paid ${paid}.` : '',
        unpaid.length ? `${unpaid.length} to pay below.` : '',
        failed.length ? `Didn't go through: ${failed.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join(' ')
    );
    setBusy(false);
  };

  return (
    <span className="nsong-zap" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="nsong-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
      >
        ⚡ Zap{song.splits.length > 1 ? ` (split ${song.splits.length})` : ''}
      </button>
      {open && (
        <div className="nsong-sheet" role="dialog" aria-label={`Zap ${song.title}`}>
          <strong>
            {song.splits.length > 1 ? `Split between ${song.splits.length}` : 'Zap the artist'}
          </strong>
          {!ready ? (
            <p className="nsong-muted">Looking up…</p>
          ) : !payable.length ? (
            <p className="nsong-muted">
              {song.splits.length ? 'No one in this split' : 'This artist'} can take zaps yet.
            </p>
          ) : (
            <>
              <ul className="nsong-split-list">
                {shares.map((s) => (
                  <li key={s.pubkey}>
                    <span>{nameOf(s.pubkey)}</span>
                    <span className="nsong-muted">
                      {s.sats} sats ({percentLabel(s.percent)})
                    </span>
                  </li>
                ))}
                {left.map((s) => (
                  <li key={s.pubkey} className="nsong-muted">
                    <span>{nameOf(s.pubkey)}</span>
                    <span>can't take zaps, left out</span>
                  </li>
                ))}
              </ul>
              {shares.some((s) => s.sats === 0) && (
                <p className="nsong-muted">A part under 1 sat is skipped.</p>
              )}
              <label className="nsong-amount">
                Sats{' '}
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <div className="nsong-sheet-row">
                <button type="button" onClick={() => setOpen(false)}>
                  Close
                </button>
                <button type="button" disabled={!ok || busy} onClick={send}>
                  {busy ? 'Zapping…' : user ? `Zap ${ok ? n : ''} sats` : 'Sign in to zap'}
                </button>
              </div>
            </>
          )}
          {status && (
            <p className="nsong-muted" role="status">
              {status}
            </p>
          )}
          {invoices.map((inv) => (
            <div key={inv.pr} className="nsong-invoice">
              <div>Pay {inv.name}</div>
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(inv.pr)}`}
                alt={`Invoice for ${inv.name}`}
                width={160}
                height={160}
              />
              <button type="button" onClick={() => navigator.clipboard?.writeText(inv.pr)}>
                Copy invoice
              </button>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
