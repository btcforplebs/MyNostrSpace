import { useEffect, useState, useCallback, useRef, memo, useLayoutEffect } from 'react';
import { saveSnapshot, snapKey, snapshotEvents } from '../../lib/requests/snapshotNdk';
import { useParams, Link } from 'react-router-dom';
import { useNostr } from '../../context/NostrContext';
import type NDK from '@nostr-dev-kit/ndk';
import {
  NDKEvent,
  type NDKFilter,
  type NDKSubscription,
  NDKSubscriptionCacheUsage,
  NDKRelaySet,
  getRelayListForUser,
} from '@nostr-dev-kit/ndk';
import { nip19 } from 'nostr-tools';
import { Navbar } from '../Shared/Navbar';
import { FeedItem } from '../Shared/FeedItem';
import { isBlockedUser } from '../../utils/blockedUsers';
import { useCustomLayout } from '../../hooks/useCustomLayout';
import { SEO } from '../Shared/SEO';

interface ThreadNode {
  event: NDKEvent;
  children: ThreadNode[];
}

// Helper to extract parent and root IDs following NIP-10
const getThreadPointers = (event: NDKEvent) => {
  const eTags = event.tags.filter((t) => t[0] === 'e');
  if (eTags.length === 0) return { rootId: null, parentId: null };

  // If ANY e-tag carries a marker, trust markers only — never fall back to a
  // positional guess, which would treat a 'mention' (quote) as the parent.
  const hasMarkers = eTags.some((t) => t[3] === 'root' || t[3] === 'reply' || t[3] === 'mention');
  if (hasMarkers) {
    const rootTag = eTags.find((t) => t[3] === 'root');
    const replyTag = eTags.find((t) => t[3] === 'reply');
    return {
      rootId: (rootTag ?? replyTag)?.[1] ?? null,
      parentId: (replyTag ?? rootTag)?.[1] ?? null,
    };
  }

  // Unmarked (legacy positional): first e-tag = root, last = reply.
  const rootTag = eTags[0];
  const replyTag = eTags.length > 1 ? eTags[eTags.length - 1] : eTags[0];
  return {
    rootId: rootTag[1],
    parentId: replyTag[1],
  };
};

const isHex64 = (s?: string): s is string => !!s && /^[0-9a-f]{64}$/.test(s);

const relaySetFrom = (urls: string[], ndk: NDK): NDKRelaySet | null => {
  const valid = urls.filter((u) => /^wss?:\/\//.test(u));
  if (valid.length === 0) return null;
  try {
    return NDKRelaySet.fromRelayUrls(valid, ndk);
  } catch {
    return null;
  }
};

// The author's NIP-65 relay list (outbox model), bounded so a slow lookup
// never stalls the page.
const relayListFor = async (ndk: NDK, pubkey: string) => {
  try {
    return await Promise.race([
      getRelayListForUser(pubkey, ndk),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
  } catch {
    return null;
  }
};

// Resolves with the first non-null result, or null once every attempt missed.
const firstFound = <T,>(attempts: Promise<T | null>[]): Promise<T | null> =>
  new Promise((resolve) => {
    let pending = attempts.length;
    if (pending === 0) return resolve(null);
    for (const attempt of attempts) {
      attempt
        .then((value) => {
          if (value) resolve(value);
        })
        .catch(() => {})
        .finally(() => {
          if (--pending === 0) resolve(null);
        });
    }
  });

// Memoized thread item row to prevent unnecessary re-renders
const ThreadItemRow = memo(
  ({
    node,
    depth,
    highlightedEventId,
    onRenderThread,
  }: {
    node: ThreadNode;
    depth: number;
    highlightedEventId: string | null;
    onRenderThread: (nodes: ThreadNode[], depth: number) => React.ReactNode;
  }) => {
    const isHighlighted = node.event.id === highlightedEventId;
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
      if (isHighlighted && ref.current) {
        setTimeout(() => {
          ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 300);
      }
    }, [isHighlighted]);

    return (
      <div
        ref={isHighlighted ? ref : undefined}
        className={`${depth > 0 ? 'nested-reply' : ''} ${isHighlighted ? 'highlighted-reply' : ''}`}
        style={{ position: 'relative' }}
      >
        <FeedItem event={node.event} hideThreadButton={true} />
        {node.children.length > 0 && (
          <div className="reply-children">{onRenderThread(node.children, depth + 1)}</div>
        )}
      </div>
    );
  }
);

const threadSnap = (eventId: string) => snapKey(`thread:${eventId}`);

export const ThreadPage = () => {
  const { eventId } = useParams();
  const { ndk } = useNostr();
  // Last visit's thread on the first frame (lib/requests/screenSnapshot.ts): [shown note, ...replies]. The relays'
  // answer replaces it as before.
  const [held] = useState(() => (eventId ? snapshotEvents(ndk, threadSnap(eventId)) : []));
  const [rootEvent, setRootEvent] = useState<NDKEvent | null>(() => held[0] ?? null);
  const [replies, setReplies] = useState<NDKEvent[]>(() => held.slice(1));
  const [loading, setLoading] = useState(() => held.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [isBlocked, setIsBlocked] = useState(false);
  const [loadingReplies, setLoadingReplies] = useState(false);
  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null);
  const [prevEventId, setPrevEventId] = useState(eventId);
  const repliesRef = useRef<Map<string, NDKEvent>>(new Map(held.slice(1).map((e) => [e.id, e])));

  useEffect(() => {
    if (eventId && rootEvent && !isBlocked)
      saveSnapshot(threadSnap(eventId), [rootEvent, ...replies.slice(0, 40)]);
  }, [eventId, rootEvent, replies, isBlocked]);

  // Reset state during render when eventId changes (props-from-state pattern)
  if (eventId !== prevEventId) {
    setPrevEventId(eventId);
    setLoading(true);
    setError(null);
    setIsBlocked(false);
    setRootEvent(null);
    setReplies([]);
    setHighlightedEventId(null);
  }

  // Clear ref in layout effect to avoid "refs during render" error
  useLayoutEffect(() => {
    if (eventId !== prevEventId) {
      repliesRef.current.clear();
    }
  }, [eventId, prevEventId]);

  // Get custom layout for the root event author
  const { layoutCss } = useCustomLayout(rootEvent?.pubkey);

  // Optimized O(N) tree builder
  const buildTree = useCallback((rootId: string, allReplies: NDKEvent[]): ThreadNode[] => {
    const nodesMap = new Map<string, ThreadNode>();

    // Create nodes for all replies
    allReplies.forEach((event) => {
      nodesMap.set(event.id, { event, children: [] });
    });

    const rootNodes: ThreadNode[] = [];

    allReplies.forEach((event) => {
      const { parentId } = getThreadPointers(event);
      const node = nodesMap.get(event.id)!;

      if (parentId === rootId || !parentId) {
        rootNodes.push(node);
      } else {
        const parentNode = nodesMap.get(parentId);
        if (parentNode) {
          parentNode.children.push(node);
        } else {
          // Parent not found in fetched replies - treat as a top-level reply for now
          rootNodes.push(node);
        }
      }
    });

    // Sort all children by date
    const sortNodes = (nodes: ThreadNode[]) => {
      nodes.sort((a, b) => (a.event.created_at || 0) - (b.event.created_at || 0));
      nodes.forEach((n) => sortNodes(n.children));
    };
    sortNodes(rootNodes);

    return rootNodes;
  }, []);

  const threadTree = rootEvent ? buildTree(rootEvent.id, replies) : [];

  useEffect(() => {
    if (!ndk || !eventId) return;

    let cancelled = false;
    let replySubs: NDKSubscription[] = [];
    const stopReplySubs = () => {
      replySubs.forEach((sub) => sub.stop());
      replySubs = [];
    };

    const fetchEventById = async (
      id: string,
      relayHints: string[] = [],
      authorHint?: string
    ): Promise<NDKEvent | null> => {
      try {
        let hexId = id;
        let relays = [...relayHints];
        let author = authorHint;

        if (id.startsWith('note1') || id.startsWith('nevent1')) {
          try {
            const decoded = nip19.decode(id);
            if (decoded.type === 'note') {
              hexId = decoded.data as string;
            } else if (decoded.type === 'nevent') {
              hexId = decoded.data.id;
              relays = [...relays, ...(decoded.data.relays || [])];
              author = decoded.data.author || author;
            }
          } catch (e) {
            console.warn('Failed to decode bech32 ID:', id, e);
            return null;
          }
        }

        if (!/^[0-9a-f]{64}$/.test(hexId)) return null;

        const byId = (relaySet?: NDKRelaySet) =>
          ndk
            .fetchEvent(
              { ids: [hexId] },
              { cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST, relaySet }
            )
            .catch(() => null);

        // Ask the default relays, any relay hints, and the author's own write
        // relays (outbox) at once; the first one that has the note wins.
        const attempts = [byId()];
        const hinted = relaySetFrom(relays, ndk);
        if (hinted) attempts.push(byId(hinted));
        if (isHex64(author)) {
          attempts.push(
            relayListFor(ndk, author).then((list) => {
              const outbox = relaySetFrom(list?.writeRelayUrls ?? [], ndk);
              return outbox ? byId(outbox) : null;
            })
          );
        }
        return await firstFound(attempts);
      } catch (err) {
        console.error('Error in fetchEventById:', id, err);
        return null;
      }
    };

    const loadReplies = async (rootId: string, rootAuthor: string) => {
      setLoadingReplies(true);
      await new Promise((resolve) => setTimeout(resolve, 50));

      const replyFilter: NDKFilter = {
        kinds: [1],
        '#e': [rootId],
      };

      const replySub = ndk.subscribe(replyFilter, {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.CACHE_FIRST,
      });
      replySubs.push(replySub);

      let replyBuffer: NDKEvent[] = [];
      let flushTimeout: ReturnType<typeof setTimeout> | null = null;
      const FLUSH_INTERVAL = 400;

      const flushBuffer = () => {
        if (replyBuffer.length === 0) return;
        const currentBuffer = [...replyBuffer];
        replyBuffer = [];

        const newReplies: NDKEvent[] = [];
        for (const reply of currentBuffer) {
          if (!repliesRef.current.has(reply.id) && !isBlockedUser(reply.pubkey)) {
            repliesRef.current.set(reply.id, reply);
            reply.author.fetchProfile().catch(() => {});
            newReplies.push(reply);
          }
        }

        if (newReplies.length > 0) {
          setReplies(Array.from(repliesRef.current.values()));
        }
      };

      const onReply = (reply: NDKEvent) => {
        replyBuffer.push(reply);
        if (!flushTimeout) {
          flushTimeout = setTimeout(() => {
            flushBuffer();
            flushTimeout = null;
          }, FLUSH_INTERVAL);
        }
      };
      replySub.on('event', onReply);

      // Replies are sent to the root author's inbox (NIP-65 read relays),
      // which may not be among our default relays — listen there too.
      let inboxSub: NDKSubscription | null = null;
      relayListFor(ndk, rootAuthor).then((list) => {
        if (cancelled || !replySubs.includes(replySub)) return;
        const inbox = relaySetFrom(list?.readRelayUrls ?? [], ndk);
        if (!inbox) return;
        inboxSub = ndk.subscribe(replyFilter, {
          closeOnEose: false,
          cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
          relaySet: inbox,
        });
        inboxSub.on('event', onReply);
        replySubs.push(inboxSub);
      });

      replySub.on('eose', () => {
        flushBuffer();
        setLoadingReplies(false);
      });

      setTimeout(() => {
        flushBuffer();
        replySub.stop();
        inboxSub?.stop();
        setLoadingReplies(false);
      }, 30000);
    };

    const loadThreadWithResilience = async () => {
      try {
        // 1. Fetch current event with a shorter local timeout for the first hop
        console.log(`[Thread] Fetching target event: ${eventId}`);
        const currentEvent = await fetchEventById(eventId);

        if (cancelled) return;
        if (!currentEvent) {
          console.error(`[Thread] Initial event not found: ${eventId}`);
          setLoading(false);
          return;
        }

        if (isBlockedUser(currentEvent.pubkey)) {
          setIsBlocked(true);
          setLoading(false);
          return;
        }

        // 2. Immediately show the target event to the user.
        // Highlight by the resolved HEX id — the URL param may be bech32
        // (note1/nevent1), which would never match node.event.id.
        currentEvent.author.fetchProfile().catch(() => {});
        setRootEvent(currentEvent);
        setHighlightedEventId(currentEvent.id);
        setLoading(false);

        // 3. Start loading replies to THIS event immediately
        loadReplies(currentEvent.id, currentEvent.pubkey);

        // 4. Background: Climb up the chain to find the absolute root
        // We do this in a separate promise so it doesn't block the initial render
        (async () => {
          let absoluteRoot = currentEvent;
          const visitedIds = new Set([currentEvent.id]);
          let climbed = false;

          while (true) {
            const { rootId, parentId } = getThreadPointers(absoluteRoot);
            const nextId = rootId || parentId;

            if (!nextId || visitedIds.has(nextId)) break;

            console.log(`[Thread] Climbing to parent: ${nextId}`);
            // NIP-10 e-tags may carry a relay hint and the parent's author.
            const pointer = absoluteRoot.tags.find((t) => t[0] === 'e' && t[1] === nextId);
            const parent = await fetchEventById(
              nextId,
              pointer?.[2] ? [pointer[2]] : [],
              pointer?.[4]
            );
            if (!parent || cancelled) break;

            absoluteRoot = parent;
            visitedIds.add(parent.id);
            climbed = true;

            // If we found a note with no e-tags, it's the true root
            if (parent.tags.filter((t) => t[0] === 'e').length === 0) break;
          }

          if (climbed && !cancelled) {
            console.log(`[Thread] Found absolute root: ${absoluteRoot.id}`);
            absoluteRoot.author.fetchProfile().catch(() => {});
            setRootEvent(absoluteRoot);
            // Re-fetch replies for the new root
            stopReplySubs();
            repliesRef.current.clear();
            setReplies([]);
            loadReplies(absoluteRoot.id, absoluteRoot.pubkey);
          }
        })();
      } catch (err) {
        if (!cancelled) {
          console.error('Thread load failed:', err);
          setError(err instanceof Error ? err.message : 'Failed to load thread');
          setLoading(false);
        }
      }
    };

    // Increase total timeout for discovery across relays
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Fetch timeout')), 20000)
    );

    Promise.race([loadThreadWithResilience(), timeoutPromise]).catch((err) => {
      if (!cancelled) {
        console.error('Thread race failed:', err);
        setError(err instanceof Error ? err.message : 'Failed to load thread');
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
      stopReplySubs();
    };
  }, [ndk, eventId]);

  const renderThread = useCallback(
    (nodes: ThreadNode[], depth: number = 0) => {
      const renderNodes = (currentNodes: ThreadNode[], currentDepth: number): React.ReactNode => {
        return currentNodes.map((node) => (
          <ThreadItemRow
            key={node.event.id}
            node={node}
            depth={currentDepth}
            highlightedEventId={highlightedEventId}
            onRenderThread={renderNodes}
          />
        ));
      };
      return renderNodes(nodes, depth);
    },
    [highlightedEventId]
  );

  return (
    <div className="thread-page-container">
      <div className="thread-page-wrapper">
        <Navbar />
        {rootEvent && (
          <SEO
            title={`${rootEvent.content.slice(0, 50)}${rootEvent.content.length > 50 ? '...' : ''}`}
            description={`Discussion on MyNostrSpace by ${rootEvent.author.profile?.displayName || rootEvent.author.profile?.name || 'an anonymous user'}.`}
            image={rootEvent.author.profile?.image}
            type="article"
          />
        )}
        <div className="thread-content">
          <div style={{ marginBottom: '10px' }}>
            <Link
              to="/"
              className="back-link"
              style={{
                color: 'var(--myspace-link)',
                fontSize: '9pt',
                fontWeight: 'bold',
                textDecoration: 'none',
              }}
            >
              &laquo; Back to Home
            </Link>
          </div>

          <div
            style={{
              backgroundColor: 'var(--myspace-orange)',
              color: 'black',
              padding: '3px 5px',
              fontSize: '10pt',
              fontWeight: 'bold',
            }}
          >
            Thread View
          </div>

          {loading && <div style={{ padding: '20px' }}>Loading thread...</div>}

          {!loading && error && (
            <div style={{ padding: '20px', color: '#ff4444' }}>
              Error:{' '}
              {error === 'Fetch timeout' ? 'Request timed out. Please try refreshing.' : error}
            </div>
          )}

          {!loading && !error && !rootEvent && (
            <div style={{ padding: '20px' }}>
              {isBlocked
                ? 'Content from this user is blocked.'
                : 'Event not found. It might not have reached our relays yet.'}
            </div>
          )}

          {!loading && rootEvent && (
            <div className="thread-root" style={{ marginTop: '10px' }}>
              <FeedItem event={rootEvent} hideThreadButton={true} />

              {(threadTree.length > 0 || loadingReplies) && (
                <div className="thread-replies-container">
                  <div className="thread-replies-header">Replies</div>
                  {renderThread(threadTree)}
                  {loadingReplies && (
                    <div
                      style={{
                        padding: '15px',
                        color: '#888',
                        fontStyle: 'italic',
                        fontSize: '9pt',
                      }}
                    >
                      More replies loading...
                    </div>
                  )}
                </div>
              )}

              {threadTree.length === 0 && !loadingReplies && (
                <div
                  style={{ padding: '15px', color: '#888', fontStyle: 'italic', fontSize: '9pt' }}
                >
                  No replies yet.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <style>{`
        .thread-page-container {
          background-color: var(--myspace-bg);
          min-height: 100vh;
          min-height: 100dvh;
          font-family: verdana, arial, sans-serif, helvetica;
          padding: 0;
        }
        .thread-page-wrapper {
          max-width: 992px;
          margin: 0 auto;
          background-color: var(--myspace-bg-content);
          min-height: 100vh;
          min-height: 100dvh;
          box-shadow: 0 0 15px rgba(0,0,0,0.1);
        }
        .thread-content {
          padding: 15px;
          border: 1px solid var(--myspace-border);
          border-top: none;
          color: var(--myspace-text);
        }
        .thread-root {
          padding: 10px;
        }
        .thread-replies-container {
          margin-top: 25px;
          border-top: 2px solid var(--myspace-orange);
          padding-top: 15px;
        }
        .thread-replies-header {
          font-weight: bold;
          font-size: 11pt;
          margin-bottom: 20px;
          color: var(--myspace-link);
          text-transform: uppercase;
          letter-spacing: 1px;
        }
        .reply-children {
          margin-left: 20px;
          padding-left: 15px;
          border-left: 1px solid #ddd;
          position: relative;
        }
        
        .nested-reply {
          margin-top: 15px;
        }
        .highlighted-reply {
          background-color: #fffde7;
          border-left: 3px solid #ff9933 !important;
          padding-left: 12px;
          margin-left: -12px;
          border-radius: 0 4px 4px 0;
        }

        @media (max-width: 768px) {
          .reply-children {
            margin-left: 10px;
            padding-left: 8px;
            border-left: 1px solid #eee;
          }
        }
      `}</style>

      {/* Inject custom layout CSS LAST so it overrides defaults */}
      {layoutCss && <style>{layoutCss}</style>}
    </div>
  );
};
