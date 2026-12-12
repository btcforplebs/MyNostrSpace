import { useEffect, useRef, useState } from 'react';
import { useNostr } from '../../context/NostrContext';
import { uploadToBlossom } from '../../services/blossom';
import type { NDKEvent, NDKKind } from '@nostr-dev-kit/ndk';
import { Navbar } from '../Shared/Navbar';
import {
  LAYOUT_D,
  LAYOUT_KIND,
  layoutRefusal,
  layoutTags,
  type Loaded,
} from '../../utils/addressable';
import { saveOwnAddressable } from '../../utils/addressableWrite';
import type { ListEvent } from '../../utils/listSafety';
import { DEFAULT_CSS, THEMES, THEME_CSS } from './themes';

export const LayoutEditor = () => {
  const { ndk, user, login } = useNostr();
  const [code, setCode] = useState(DEFAULT_CSS);
  const [status, setStatus] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  /** The saved design the editor was filled from: undefined until the relays answer (see utils/addressable.ts). */
  const [loaded, setLoaded] = useState<Loaded | undefined>(undefined);
  const runRef = useRef(0);

  // Load the saved design before Save is allowed. Kind 30078 is replaceable: a save made on the default template
  // before this answered used to publish it over the saved design. No timer race: a slow relay's answer still lands.
  useEffect(() => {
    if (!ndk || !user?.pubkey) return;
    const run = ++runRef.current;
    setLoaded(undefined);
    ndk
      .fetchEvent({ kinds: [LAYOUT_KIND as NDKKind], authors: [user.pubkey], '#d': [LAYOUT_D] })
      .then((event: NDKEvent | null) => {
        if (runRef.current !== run) return;
        if (event?.content?.trim()) setCode(event.content);
        // "None" from NDK may also be relays that never answered; the save re-reads and refuses then.
        setLoaded(event ? { id: event.id } : null);
      })
      .catch((e) => {
        console.error('Failed to load existing layout', e);
        if (runRef.current === run)
          setStatus('Your saved design could not be loaded. Reload to try again.');
      });
  }, [ndk, user?.pubkey]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !ndk) return;

    setUploading(true);
    setStatus('Uploading background image...');

    try {
      // Determine best server. Defaulting to one for now.
      // Ideally we check NIP-65 or use a discovered one.
      const server = 'https://nostr.build';
      const result = await uploadToBlossom(ndk, file, [server]);

      setStatus('Image uploaded! Appending CSS.');

      const imageUrl = result.url;
      // Put into CSS below: a link with a quote, a backslash, a bracket or a line break could close the url(...)
      // and inject rules (Tron, PR 12 review).
      if (/['"\\()\s<>]/.test(imageUrl))
        throw new Error('The server returned a link that is not safe to use in CSS.');
      const bgCss = `\n/* Background Image */\nbody {\n  background-image: url('${imageUrl}');\n  background-attachment: fixed;\n  background-repeat: repeat;\n}\n`;

      setCode((prev) => prev + bgCss);
      setUploading(false);
    } catch (err: unknown) {
      console.error(err);
      setStatus(`Upload failed: ${err instanceof Error ? err.message : String(err)}`);
      setUploading(false);
    }
  };

  const handleSave = async () => {
    if (!ndk || !user) {
      login();
      return;
    }
    const blank = layoutRefusal(code);
    if (blank) {
      setStatus(blank.text);
      return;
    }
    setSaving(true);
    setStatus('Saving layout...');
    try {
      // Re-reads the relays first and refuses when they hold a design other than the one loaded here, or never
      // answered (utils/addressableWrite.ts). The CSS goes straight into the event (relays take ~64 KB).
      const event = await saveOwnAddressable(ndk, {
        kind: LAYOUT_KIND,
        d: LAYOUT_D,
        loaded,
        build: (base) => ({ tags: layoutTags(base), content: code }),
      });
      runRef.current++; // a page-load read still running must not put the old design back
      setLoaded({ id: event.id });
      setStatus('Layout saved successfully! Go check your profile.');
    } catch (e: unknown) {
      console.error(e);
      const { latest, code: why } = e as { latest?: ListEvent; code?: string };
      // Only when the relays hold another design: then theirs is shown (the message says so). A relay that
      // didn't answer keeps the edit in the box for a retry.
      if (latest && (why === 'changed' || why === 'notLoaded')) {
        runRef.current++;
        if (latest.content.trim()) setCode(latest.content);
        setLoaded({ id: latest.id });
      }
      setStatus(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  if (!user) {
    return (
      <div className="layout-editor-container">
        <Navbar />
        <div style={{ padding: 20, textAlign: 'center' }}>
          <h2>Please Login</h2>
          <button onClick={login}>Login to Customize</button>
        </div>
      </div>
    );
  }

  return (
    <div className="layout-editor-container">
      <Navbar />
      <div className="editor-wrapper">
        <h2>Customize Your Space</h2>
        <p>
          Write standard CSS to override the default styles. Upload an image to automatically add it
          as a background.
        </p>

        <div className="toolbar">
          <label className="upload-btn">
            {uploading ? 'Uploading...' : 'Upload Background Image'}
            <input
              type="file"
              accept="image/*"
              onChange={handleFileUpload}
              disabled={uploading}
              style={{ display: 'none' }}
            />
          </label>
          <div className="theme-presets">
            <select
              aria-label="Theme"
              onChange={(e) => {
                const selected = THEME_CSS[e.target.value];
                if (selected) setCode(selected);
              }}
              style={{ padding: '5px', fontSize: '9pt' }}
            >
              <option value="">-- Select a Full Page Theme --</option>
              <optgroup label="Classic MySpace themes">
                {THEMES.filter((t) => t.group === 'classic').map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="More themes">
                {THEMES.filter((t) => t.group === 'more').map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        </div>

        <textarea
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="css-editor"
          spellCheck={false}
        />

        <div className="actions">
          <button
            onClick={handleSave}
            className="save-btn"
            disabled={loaded === undefined || saving}
            title={loaded === undefined ? 'Loading your saved design…' : undefined}
          >
            {loaded === undefined ? 'Loading your design…' : saving ? 'Saving…' : 'Save Layout'}
          </button>
          <span className="status-msg">{status}</span>
        </div>
      </div>

      <style>{`
                .layout-editor-container {
                    width: 800px;
                    margin: 0 auto;
                    background: #fff;
                    min-height: 100vh;
                    min-height: 100dvh;
                    border: 1px solid #ccc;
                }
                .editor-wrapper {
                    padding: 20px;
                }
                .toolbar {
                    display: flex;
                    gap: 10px;
                    align-items: center;
                    margin-bottom: 15px;
                    background: #f5f5f5;
                    padding: 10px;
                    border: 1px solid #ddd;
                }
                .css-editor {
                    width: 100%;
                    height: 400px;
                    font-family: monospace;
                    background: #222;
                    color: #0f0;
                    padding: 10px;
                    border: 1px solid #999;
                    margin: 10px 0;
                }
                .upload-btn {
                    display: inline-block;
                    padding: 5px 10px;
                    background: #6699cc;
                    color: white;
                    cursor: pointer;
                    font-weight: bold;
                    border: 1px solid #000;
                }
                .save-btn {
                    padding: 10px 20px;
                    background: #ff9933;
                    font-weight: bold;
                    cursor: pointer;
                    border: 2px solid #000;
                }
                .status-msg {
                    margin-left: 10px;
                    font-weight: bold;
                }
            `}</style>
    </div>
  );
};
