/**
 * ConversationPage Component
 * Displays full conversation thread with a specific user
 */

import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useNostr } from '../../context/NostrContext';
import { useMessages } from '../../hooks/useMessages';
import { useConversation } from '../../hooks/useConversations';
import { useProfile } from '../../hooks/useProfile';
import { useCustomLayout } from '../../hooks/useCustomLayout';
import type NDK from '@nostr-dev-kit/ndk';
import { NDKEvent, NDKRelaySet } from '@nostr-dev-kit/ndk';
import { dmRelaysOf, inboxRelaysOf } from '../../hooks/useMessages';
import { dmCryptoFor, signerHasNip44 } from '../../lib/dms/userCrypto';
import { rumorFor, wrapFor } from '../../lib/dms/nip17';
import { MessageItem } from './MessageItem';
import { MessageComposer } from './MessageComposer';
import { markConversationAsRead, addMessage } from '../../services/messageCache';
import { Navbar } from '../Shared/Navbar';
import './ConversationPage.css';

/** The other person's NIP-17 inbox relays when a NIP-17 message can go (the signer has NIP-44 and they have a
 *  kind 10050), else null: NIP-04 then. */
async function nip17Possible(ndk: NDK, peer: string): Promise<string[] | null> {
  if (!(await signerHasNip44(ndk))) return null;
  const inbox = await inboxRelaysOf(ndk, peer);
  return inbox.length ? inbox : null;
}

export const ConversationPage = () => {
  const { pubkey: conversationWith } = useParams<{ pubkey: string }>();
  const navigate = useNavigate();
  const { ndk, user: loggedInUser } = useNostr();
  const { layoutCss } = useCustomLayout(loggedInUser?.pubkey);
  const { profile } = useProfile(conversationWith || '');

  const [sending, setSending] = useState(false);
  // NIP-17 (private: relays don't see who talks to whom) when the signer has NIP-44 AND the other person has a DM
  // inbox (kind 10050): without one they haven't said they read NIP-17, so they get NIP-04 (Tron, PR 11).
  const [nip17, setNip17] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    if (ndk?.signer && conversationWith)
      nip17Possible(ndk, conversationWith).then((r) => live && setNip17(!!r));
    return () => {
      live = false;
    };
  }, [ndk, ndk?.signer, conversationWith]);
  const [error, setError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Subscribe to messages (uses NDK signer for decryption)
  const {
    messages: allMessages,
    loading,
    appendMessage,
  } = useMessages(loggedInUser?.pubkey || null, ndk);

  // Filter messages for this conversation
  const { messages: conversationMessages, unreadCount } = useConversation(
    conversationWith || null,
    allMessages
  );

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversationMessages]);

  // Mark conversation as read when entering
  useEffect(() => {
    if (conversationWith && unreadCount > 0) {
      markConversationAsRead(conversationWith).catch((err) => {
        console.error('Failed to mark as read:', err);
      });
    }
  }, [conversationWith, unreadCount]);

  // Validate URL param. After every hook: returning before them changed the hook order between renders.
  if (!conversationWith) {
    return (
      <div className="conversation-error">
        <p>Invalid conversation URL</p>
        <button onClick={() => navigate('/messages')}>Back to messages</button>
      </div>
    );
  }

  const handleSendMessage = async (content: string) => {
    if (!loggedInUser || !ndk || !ndk.signer) {
      setError('Not logged in');
      return;
    }

    if (!conversationWith) {
      setError('Invalid recipient');
      return;
    }

    setSending(true);
    setError(null);

    try {
      const theirInbox = await nip17Possible(ndk, conversationWith);
      if (theirInbox) {
        // NIP-17: one wrap for the other person (to their DM inbox) and one for the user's own copy (to theirs).
        const crypto = dmCryptoFor(ndk, loggedInUser.pubkey);
        if (!crypto) throw new Error('No signer available. Please log in first.');
        const rumor = rumorFor(loggedInUser.pubkey, conversationWith, content);
        const [theirs, mine] = await Promise.all([
          wrapFor(rumor, crypto, conversationWith),
          wrapFor(rumor, crypto, loggedInUser.pubkey),
        ]);
        const theirRelays = theirInbox;
        const myRelays = await dmRelaysOf(ndk, loggedInUser.pubkey);
        const sentTo = await new NDKEvent(ndk, theirs).publish(
          NDKRelaySet.fromRelayUrls(theirRelays, ndk)
        );
        if (!sentTo.size) throw new Error("None of the recipient's relays took the message.");
        await new NDKEvent(ndk, mine)
          .publish(NDKRelaySet.fromRelayUrls(myRelays, ndk))
          .catch((e) => console.warn('Own copy not stored:', e));
        // The own copy's id: its echo from the user's relays is then recognised as this message.
        const sentMessage = {
          id: mine.id,
          owner: loggedInUser.pubkey,
          conversationWith,
          content,
          senderPubkey: loggedInUser.pubkey,
          originalTimestamp: rumor.created_at,
          receivedAt: Math.floor(Date.now() / 1000),
          isOutgoing: true,
          read: true,
        };
        await addMessage(sentMessage);
        appendMessage(sentMessage);
        return;
      }

      // No NIP-44 in this signer: a legacy NIP-04 kind 4.
      let encryptedContent: string;
      try {
        encryptedContent = await (ndk.signer as any).encrypt?.(
          { pubkey: conversationWith } as any,
          content
        );
      } catch (encryptErr) {
        throw new Error(
          `Encryption failed: ${encryptErr instanceof Error ? encryptErr.message : String(encryptErr)}`
        );
      }

      if (!encryptedContent) {
        throw new Error('Failed to encrypt message');
      }

      // Create a kind 4 (legacy DM) event
      const dmEvent = new NDKEvent(ndk, {
        kind: 4,
        content: encryptedContent,
        tags: [['p', conversationWith]],
        created_at: Math.floor(Date.now() / 1000),
      });

      // Sign and publish the event
      await dmEvent.sign(ndk.signer);
      console.log('📤 Publishing DM event:', dmEvent.id);

      await dmEvent.publish();

      console.log('✅ Message sent successfully');

      // Optimistically add to local cache AND to the live message state so the
      // sent message appears immediately instead of only after a remount.
      const sentMessage = {
        id: dmEvent.id,
        owner: loggedInUser.pubkey,
        conversationWith,
        content,
        senderPubkey: loggedInUser.pubkey,
        originalTimestamp: dmEvent.created_at || Math.floor(Date.now() / 1000),
        receivedAt: Math.floor(Date.now() / 1000),
        isOutgoing: true,
        read: true,
      };
      await addMessage(sentMessage);
      appendMessage(sentMessage);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Failed to send message';
      setError(errorMsg);
      console.error('Send error:', err);
    } finally {
      setSending(false);
    }
  };

  const displayName = profile?.name || conversationWith.slice(0, 12) + '...';

  return (
    <>
      <Helmet>
        <title>Chat with {displayName} - MyNostrSpace</title>
        <meta name="description" content={`Private message conversation with ${displayName}`} />
      </Helmet>

      <div className="conversation-wrapper">
        <Navbar />
        <div className="conversation-page">
          <div className="conversation-header">
            <button className="back-button" onClick={() => navigate('/messages')}>
              ← Messages
            </button>
            <div className="header-info">
              <h2>{displayName}</h2>
              {loading && <span className="loading-indicator">Loading...</span>}
            </div>
          </div>

          <div className="conversation-messages">
            {nip17 === false && (
              <div className="nip04-privacy-banner">
                <p>
                  <strong>ℹ️ Privacy Notice:</strong> Messages you send here use NIP-04 encryption,
                  because your signer doesn't support NIP-44 or this person hasn't set up a private
                  (NIP-17) inbox. Your message content is encrypted, but other users can see{' '}
                  <strong>who you are messaging</strong>.
                </p>
              </div>
            )}

            {error && (
              <div className="conversation-error-banner">
                <p>
                  <strong>⚠️ Messaging Issue:</strong>
                </p>
                <p>{error}</p>
              </div>
            )}

            {loading && conversationMessages.length === 0 && (
              <div className="loading-state">
                <p>Loading messages...</p>
              </div>
            )}

            {conversationMessages.length === 0 && !loading && !error ? (
              <div className="no-messages">
                <p>No messages yet. Start the conversation!</p>
              </div>
            ) : (
              conversationMessages.map((message) => (
                <MessageItem key={message.id} message={message} />
              ))
            )}
            <div ref={messagesEndRef} />
          </div>

          <MessageComposer onSend={handleSendMessage} disabled={sending || !loggedInUser} />
        </div>
      </div>

      <style>{layoutCss}</style>
    </>
  );
};
