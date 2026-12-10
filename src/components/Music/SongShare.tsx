// A Nostr song's Share menu (Nostr Vault SongShareMenu #3225): Share (the system sheet, else copies the link), Copy
// link (this site's /music/song/<naddr>), Copy naddr. A note that carries the song's nostr:naddr draws it as a
// playable card (SongCard.tsx).
import { useEffect, useRef, useState } from 'react';
import type { Song } from '../../lib/music/songs';
import { songNaddr, songPath } from '../../lib/music/songShare';
import { MUSIC_RELAYS } from './nostrSongsRead';

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function SongShare({ song }: { song: Song }) {
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState('');
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    addEventListener('pointerdown', away);
    addEventListener('keydown', esc);
    return () => {
      removeEventListener('pointerdown', away);
      removeEventListener('keydown', esc);
    };
  }, [open]);
  const naddr = songNaddr(song.address, MUSIC_RELAYS);
  if (!naddr) return null;
  const link = `${window.location.origin}${songPath(naddr)}`;
  const say = (t: string) => {
    setToast(t);
    setTimeout(() => setToast(''), 1800);
  };
  const pick = (f: () => Promise<void>) => async () => {
    setOpen(false);
    await f();
  };
  return (
    <span className="nsong-share" ref={box} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="nsong-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Share ${song.title}`}
        onClick={() => setOpen((o) => !o)}
      >
        Share
      </button>
      {open && (
        <span className="nsong-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={pick(async () => {
              if (navigator.share) {
                try {
                  await navigator.share({ title: song.title, url: link });
                  return;
                } catch (e) {
                  if ((e as Error)?.name === 'AbortError') return;
                }
              }
              say((await copy(link)) ? 'Link copied' : "Couldn't copy it");
            })}
          >
            Share
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={pick(async () => say((await copy(link)) ? 'Link copied' : "Couldn't copy it"))}
          >
            Copy link
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={pick(async () =>
              say((await copy(`nostr:${naddr}`)) ? 'naddr copied' : "Couldn't copy it")
            )}
          >
            Copy naddr
          </button>
        </span>
      )}
      {toast && (
        <span className="nsong-toast" role="status">
          {toast}
        </span>
      )}
    </span>
  );
}
