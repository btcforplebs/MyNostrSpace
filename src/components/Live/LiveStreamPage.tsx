import { useState, useEffect, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useNostr } from '../../context/NostrContext';
import { NDKEvent, NDKKind, type NDKFilter, type NDKSubscription } from '@nostr-dev-kit/ndk';
import { Navbar } from '../Shared/Navbar';
import { Avatar } from '../Shared/Avatar';
// ReactPlayer removed in favor of native hls.js implementation
import Hls from 'hls.js';
import { ChatMessage } from './ChatMessage';
import { APP_RELAYS } from '../../utils/relay';
import { useLiveEvent } from '../../hooks/useLiveEvent';
import { publishWithDiscovery } from '../../utils/publishWithDiscovery';
import './LiveStreamPage.css';
import { requestZapInvoice } from '../../lib/zaps/requestZap';

export const LiveStreamPage = () => {
  const { pubkey, identifier } = useParams();
  const dTag = identifier;
  const { ndk, user, login } = useNostr();
  const [retryCount, setRetryCount] = useState(0);
  const { event: streamEvent, missing } = useLiveEvent([30311], pubkey, identifier, retryCount);
  const [streamerProfile, setStreamerProfile] = useState<
    import('@nostr-dev-kit/ndk').NDKUserProfile | null
  >(null);
  const streamUrl = streamEvent?.getMatchingTags('streaming')[0]?.[1] || null;
  const [chatMessages, setChatMessages] = useState<NDKEvent[]>([]);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const connectionStatus = missing ? 'Nothing found. Check relays or URL?' : 'Searching...';
  const [chatInput, setChatInput] = useState('');
  const [sending, setSending] = useState(false);
  const [isZapping, setIsZapping] = useState(false);
  const [zapInvoice, setZapInvoice] = useState<string | null>(null);

  const chatWindowRef = useRef<HTMLDivElement>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);

  const handleRetry = () => {
    setRetryCount((prev) => prev + 1);
  };

  // The real host (p tag) or, without one, the author
  const hostPubkey = streamEvent
    ? streamEvent.getMatchingTags('p')[0]?.[1] || streamEvent.pubkey
    : undefined;
  useEffect(() => {
    if (!ndk || !hostPubkey) return;
    let over = false;
    setStreamerProfile(null);
    ndk
      .getUser({ pubkey: hostPubkey })
      .fetchProfile()
      .then((profile) => {
        if (!over) setStreamerProfile(profile);
      })
      .catch((e) => console.warn('Failed to fetch profile', e));
    return () => {
      over = true;
    };
  }, [ndk, hostPubkey]);

  // Chat is tagged with the stream event's author, not the host. A newer copy of the same stream keeps its chat.
  const chatAddress = streamEvent
    ? `30311:${streamEvent.pubkey}:${streamEvent.getMatchingTags('d')[0]?.[1] || dTag}`
    : undefined;
  useEffect(() => {
    if (!ndk || !chatAddress) return;
    let over = false;
    let sub: NDKSubscription | undefined;
    setChatMessages([]);

    const openChat = async () => {
      const chatFilter: NDKFilter = {
        kinds: [1311 as NDKKind, 9735 as NDKKind],
        '#a': [chatAddress],
        limit: 100,
      };

      // Ensure streaming relays are connected for cross-platform chat
      const relayPromises: Promise<void>[] = [];
      for (const relayUrl of APP_RELAYS.STREAMING) {
        try {
          if (!ndk.pool.relays.has(relayUrl)) {
            const relay = ndk.addExplicitRelay(relayUrl);
            if (relay && typeof relay.connect === 'function') {
              relayPromises.push(relay.connect().catch(() => {}));
            }
          }
        } catch {
          // Silently ignore relay add failures
        }
      }

      // Wait a bit for relays to connect before subscribing
      await Promise.race([Promise.all(relayPromises), new Promise((r) => setTimeout(r, 2000))]);
      if (over) return;

      sub = ndk.subscribe(chatFilter, { closeOnEose: false });
      sub.on('event', (msg: NDKEvent) => {
        if (over) return;
        setChatMessages((prev) => {
          if (prev.find((m) => m.id === msg.id)) return prev;
          const newMsgs = [...prev, msg].sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
          return newMsgs;
        });
      });
    };

    void openChat();
    return () => {
      over = true;
      sub?.stop();
    };
  }, [ndk, chatAddress]);

  // Auto-scroll chat
  useEffect(() => {
    if (chatWindowRef.current) {
      chatWindowRef.current.scrollTop = chatWindowRef.current.scrollHeight;
    }
  }, [chatMessages]);

  const handleSendMessage = async () => {
    if (!ndk || !chatInput.trim() || !streamEvent) return;

    if (!user) {
      login();
      return;
    }

    setSending(true);
    try {
      // Use stream event author's pubkey and d-tag (matches how other platforms tag chat)
      const streamAuthor = streamEvent.pubkey;
      const streamDTag = streamEvent.getMatchingTags('d')[0]?.[1] || '';

      const event = new NDKEvent(ndk);
      event.kind = 1311;
      event.content = chatInput;
      event.tags = [
        ['a', `30311:${streamAuthor}:${streamDTag}`, APP_RELAYS.LIVE_HINT],
        ['client', 'MyNostrSpace'],
      ];

      // Ensure streaming relays are connected before publishing
      for (const relayUrl of APP_RELAYS.STREAMING) {
        try {
          if (!ndk.pool.relays.has(relayUrl)) {
            ndk.addExplicitRelay(relayUrl);
          }
        } catch {
          // Silently ignore relay add failures
        }
      }

      // Sign and publish to all connected relays including streaming relays
      await publishWithDiscovery(ndk, event, streamAuthor);

      setChatInput('');
    } catch (e) {
      console.error('Failed to send message', e);
      alert('Failed to send message');
    } finally {
      setSending(false);
    }
  };

  const handleZap = async () => {
    if (!ndk || !streamEvent) return;
    if (!user) {
      login();
      return;
    }

    const amount = prompt('Enter amount in sats to zap:', '21');
    if (!amount) return;

    setIsZapping(true);
    setZapInvoice(null);

    try {
      const amountInMSats = parseInt(amount) * 1000;
      if (isNaN(amountInMSats) || amountInMSats <= 0) {
        alert('Invalid amount');
        return;
      }

      const hostPubkey = streamEvent.getMatchingTags('p')[0]?.[1] || streamEvent.pubkey;
      const streamer = ndk.getUser({ pubkey: hostPubkey });

      // Use existing streamerProfile if we have it, otherwise fetch
      const profile = streamerProfile || (await streamer.fetchProfile());
      const streamDTag = streamEvent.getMatchingTags('d')[0]?.[1] || dTag;
      const zapRelays = [APP_RELAYS.LIVE_HINT, ...ndk.pool.connectedRelays().map((r) => r.url)];

      // Every step checked (lib/zaps): the address takes zaps and this amount, and the invoice is for exactly
      // this amount and commits to this zap request.
      const { pr, zapRequest } = await requestZapInvoice(ndk, {
        recipient: hostPubkey,
        profile: profile ?? undefined,
        amountSats: amountInMSats / 1000,
        eventId: streamEvent.id,
        aTag: `30311:${streamEvent.pubkey}:${streamDTag}`,
        kind: 30311,
        comment: 'Zap from MyNostrSpace',
        relays: zapRelays,
      });

      // Explicitly publish the zap request so other platforms see it immediately
      await publishWithDiscovery(ndk, zapRequest, hostPubkey);

      const invoiceData = { pr, reason: undefined as string | undefined };

      if (invoiceData.pr) {
        setZapInvoice(invoiceData.pr);
        const nostrWindow = window as unknown as {
          nostr?: { zap: (pr: string) => Promise<void> };
        };
        if (nostrWindow.nostr?.zap) {
          try {
            await nostrWindow.nostr.zap(invoiceData.pr);
            setZapInvoice(null);
            alert('Zap successful!');
          } catch (e) {
            console.log('Auto-zap failed, showing QR', e);
          }
        }
      } else {
        throw new Error(invoiceData.reason || 'Failed to get invoice');
      }
    } catch (error: unknown) {
      console.error('Zap flow failed:', error);
      alert(`Zap failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setIsZapping(false);
    }
  };

  // Initialize HLS
  useEffect(() => {
    if (!streamUrl || !videoRef.current) return;

    let isMounted = true;
    const video = videoRef.current;

    const attemptPlay = async () => {
      if (!isMounted) return;
      try {
        await video.play();
      } catch (e) {
        console.warn('Autoplay failed, user will need to click play', e);
      }
    };

    // Check for native HLS support first (Safari)
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      console.log('Using native HLS (Safari)');
      video.src = streamUrl;

      const handleCanPlay = () => {
        if (isMounted) attemptPlay();
        video.removeEventListener('canplay', handleCanPlay);
      };

      video.addEventListener('canplay', handleCanPlay);
      if (video.readyState >= 3) {
        attemptPlay();
      }
    }
    // Check for HLS.js support
    else if (Hls.isSupported()) {
      console.log('Using HLS.js');
      if (hlsRef.current) {
        hlsRef.current.destroy();
      }

      const hls = new Hls({
        debug: false,
      });

      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (isMounted) attemptPlay();
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      hls.on(Hls.Events.ERROR, (_event: any, data: any) => {
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              console.error('HLS Network Error', data);
              hls.startLoad();
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              console.error('HLS Media Error', data);
              hls.recoverMediaError();
              break;
            default:
              console.error('HLS Fatal Error', data);
              hls.destroy();
              break;
          }
        }
      });

      hlsRef.current = hls;
    }

    return () => {
      isMounted = false;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [streamUrl]);

  if (!streamEvent) {
    return (
      <div className="loading-screen" style={{ flexDirection: 'column', gap: '10px' }}>
        <div style={{ color: '#FF6600', fontWeight: 'bold' }}>Loading Broadcast...</div>
        <div style={{ fontSize: '0.8rem', color: '#666' }}>{connectionStatus}</div>
        {connectionStatus.includes('Nothing found') && (
          <div
            style={{
              fontSize: '0.7rem',
              color: '#888',
              marginTop: '10px',
              maxWidth: '300px',
              textAlign: 'center',
            }}
          >
            Note: If this is your own pubkey, you must publish a kind 30311 event first.
            <br />
            <button
              onClick={handleRetry}
              style={{
                marginTop: '10px',
                padding: '5px 10px',
                border: '1px solid #ccc',
                borderRadius: '4px',
                background: 'white',
                cursor: 'pointer',
              }}
            >
              Retry Connection
            </button>
          </div>
        )}
      </div>
    );
  }

  const title = streamEvent.getMatchingTags('title')[0]?.[1] || 'Untitled Stream';
  const summary = streamEvent.getMatchingTags('summary')[0]?.[1] || '';
  const status = streamEvent.getMatchingTags('status')[0]?.[1];

  return (
    <div className="home-page-container livestream-page-container">
      {/* Header */}
      <div className="home-wrapper livestream-wrapper">
        <Navbar />

        {/* Main Content Table Layout */}
        <div className="myspace-body">
          <div className="col-left">
            <div className="profile-box">
              <h3>{streamerProfile?.name || streamerProfile?.display_name || 'Broadcaster'}</h3>
              <div className="profile-pic">
                <Link to={`/p/${pubkey}`}>
                  {streamerProfile?.picture ? (
                    <img src={streamerProfile.picture} alt="Streamer" />
                  ) : (
                    <Avatar pubkey={pubkey} size={100} style={{ margin: '0 auto' }} />
                  )}
                </Link>
              </div>
              <div className="profile-details">
                <p>{streamerProfile?.about}</p>
                <div className="online-status">
                  {status === 'live' ? (
                    <span className="status-badge live">ONLINE NOW!</span>
                  ) : (
                    <span className="status-badge offline">OFFLINE</span>
                  )}
                </div>
                <div className="contact-links">
                  <Link to={`/p/${pubkey}`}>View Profile</Link>
                </div>
              </div>
            </div>
          </div>

          <div className="col-right">
            <div className="content-box video-box">
              <div className="box-header">
                <h2>{title}</h2>
              </div>
              <div className="video-player-wrapper">
                {streamUrl ? (
                  <div
                    style={{
                      position: 'relative',
                      width: '100%',
                      height: 'auto',
                      maxHeight: '80vh',
                      display: 'flex',
                      justifyContent: 'center',
                      backgroundColor: 'black',
                      overflow: 'hidden',
                    }}
                  >
                    {!isVideoReady && (
                      <div className="skeleton-loader">
                        <div className="skeleton-spinner"></div>
                      </div>
                    )}
                    <video
                      ref={videoRef}
                      controls
                      playsInline
                      className="react-player"
                      style={{
                        maxWidth: '100%',
                        maxHeight: '80vh',
                        width: 'auto',
                        height: 'auto',
                        display: 'block',
                      }}
                      onLoadedMetadata={() => setIsVideoReady(true)}
                    />
                  </div>
                ) : (
                  <div className="no-stream">Stream URL not found</div>
                )}
              </div>

              <div className="stream-summary">
                <p>{summary}</p>
              </div>
            </div>

            <div className="content-box chat-box">
              <div className="box-header">
                <h2>Live Chat</h2>
              </div>
              <div className="chat-window" ref={chatWindowRef}>
                {chatMessages.length === 0 ? (
                  <div className="empty-chat">No messages yet. Say hello!</div>
                ) : (
                  chatMessages.map((msg) => <ChatMessage key={msg.id} msg={msg} />)
                )}
                <div ref={chatBottomRef} />
              </div>
              <div className="chat-input-area">
                {user ? (
                  <>
                    <input
                      className="nostr-input"
                      type="text"
                      placeholder="Say something..."
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                      disabled={sending}
                    />
                    <button
                      className="post-button zap-button"
                      onClick={handleZap}
                      disabled={isZapping}
                    >
                      {isZapping ? '...' : '⚡ Zap'}
                    </button>
                    <button
                      className="post-button"
                      onClick={handleSendMessage}
                      disabled={sending || !chatInput.trim()}
                    >
                      {sending ? '...' : 'Post'}
                    </button>
                  </>
                ) : (
                  <button className="post-button" onClick={() => login()} style={{ width: '100%' }}>
                    Login to Chat
                  </button>
                )}
              </div>
              {zapInvoice && (
                <div
                  className="zap-modal"
                  style={{
                    position: 'fixed',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    background: 'white',
                    padding: '20px',
                    border: '1px solid #ccc',
                    boxShadow: '10px 10px 0px rgba(0,0,0,0.2)',
                    zIndex: 1000,
                    textAlign: 'center',
                    maxWidth: '90vw',
                    color: 'black',
                  }}
                >
                  <h3
                    style={{
                      margin: '0 0 10px 0',
                      background: '#ffcc99',
                      color: '#ff6600',
                      padding: '5px',
                    }}
                  >
                    Scan to Zap
                  </h3>
                  <img
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${zapInvoice}`}
                    alt="Zap QR Code"
                    style={{ border: '1px solid #ccc', marginBottom: '10px' }}
                  />
                  <div
                    style={{
                      fontSize: '8pt',
                      marginBottom: '15px',
                      wordBreak: 'break-all',
                      maxHeight: '100px',
                      overflowY: 'auto',
                      border: '1px solid #ccc',
                      padding: '5px',
                      textAlign: 'left',
                    }}
                  >
                    <code>{zapInvoice}</code>
                  </div>
                  <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(zapInvoice);
                        alert('Invoice copied!');
                      }}
                      className="post-button"
                    >
                      Copy
                    </button>
                    <button
                      onClick={() => setZapInvoice(null)}
                      className="post-button"
                      style={{ background: '#ccc' }}
                    >
                      Close
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <footer className="myspace-footer">
          <a href="#">About</a> | <a href="#">FAQ</a> | <a href="#">Terms</a> |{' '}
          <a href="#">Privacy</a>
          <br />© 2003-2026 mynostrspace.com
        </footer>
      </div>
    </div>
  );
};
