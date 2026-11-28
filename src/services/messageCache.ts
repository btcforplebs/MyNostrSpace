/**
 * Message Cache Service
 * Stores DM messages and conversation metadata in Dexie. A message's text is stored SEALED with the account's cache
 * key (lib/dms/cacheCipher.ts: AES-GCM, the key itself encrypted to the user's own key and opened by their signer
 * once per visit), never as plain text. Without an open cipher (the signer hasn't opened the key yet, or won't)
 * messages are kept in memory only.
 */

import Dexie, { type Table } from 'dexie';
import type { Cipher } from '../lib/dms/cacheCipher';

let cipher: { owner: string; c: Cipher; users: number } | null = null;
/**
 * Puts `owner`'s open cache cipher in use (useMessages, once the signer opened the key). -> release. Counted: the
 * cipher stays while any mounted reader holds it (closing one of two didn't used to turn the other's cache off).
 */
export function acquireMessageCipher(owner: string, c: Cipher): () => void {
  if (cipher?.owner === owner) cipher.users++;
  else cipher = { owner, c, users: 1 };
  const held = cipher;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (cipher === held && --held.users <= 0) cipher = null;
  };
}

export interface CachedDMMessage {
  id: string; // Event ID
  owner: string; // Logged-in pubkey this message belongs to (account scoping)
  conversationWith: string; // Other participant's pubkey
  content: string; // Decrypted message content
  senderPubkey: string; // Who sent the message
  originalTimestamp: number; // Timestamp from the message
  receivedAt: number; // When we received/cached it
  isOutgoing: boolean; // Whether we sent this message
  read: boolean; // Whether message has been read
}

export interface ConversationMetadata {
  pubkey: string; // Participant pubkey (primary key)
  lastMessage: string; // Preview of last message
  lastMessageTime: number; // When last message arrived
  unreadCount: number; // Number of unread messages
  lastReadTimestamp: number; // When we last read messages
}

class MessageDB extends Dexie {
  messages!: Table<CachedDMMessage>;
  conversations!: Table<ConversationMetadata>;

  constructor() {
    super('mynostrspace-messages');
    this.version(1).stores({
      messages: '&id, conversationWith, originalTimestamp', // Indexes for querying
      conversations: '&pubkey, lastMessageTime',
    });
    // v2: add per-account owner scoping. Pre-v2 rows have no owner and cannot be
    // safely attributed to an account, so clear them — they re-sync from relays.
    this.version(2)
      .stores({
        messages: '&id, owner, conversationWith, originalTimestamp',
        conversations: '&pubkey, lastMessageTime',
      })
      .upgrade(async (tx) => {
        await tx.table('messages').clear();
        await tx.table('conversations').clear();
      });
    // v3: message text sealed at rest. Rows stored before held plain text: they are deleted (they re-sync from
    // relays and are stored sealed).
    this.version(3)
      .stores({
        messages: '&id, owner, conversationWith, originalTimestamp',
        conversations: '&pubkey, lastMessageTime',
      })
      .upgrade(async (tx) => {
        await tx.table('messages').clear();
        await tx.table('conversations').clear();
      });
  }
}

export const db = new MessageDB();

/**
 * Add or update a cached message
 */
export async function addMessage(message: CachedDMMessage): Promise<void> {
  // Stored only sealed, and only for the account whose cipher is open.
  if (!cipher || cipher.owner !== message.owner) return;
  await db.messages.put({ ...message, content: await cipher.c.seal(message.content) });
}

/** A stored row with its text opened, or null when it can't be (no cipher, another key, not sealed). */
async function opened(row: CachedDMMessage): Promise<CachedDMMessage | null> {
  if (!cipher || cipher.owner !== row.owner) return null;
  try {
    return { ...row, content: await cipher.c.open(row.content) };
  } catch {
    return null;
  }
}

/** One stored message, opened (null when absent or it can't be opened). */
export async function getCachedMessage(id: string): Promise<CachedDMMessage | null> {
  const row = await db.messages.get(id);
  return row ? opened(row) : null;
}

/**
 * Get all messages for a specific conversation
 */
export async function getConversationMessages(pubkey: string): Promise<CachedDMMessage[]> {
  const rows = await db.messages.where('conversationWith').equals(pubkey).toArray();
  const messages = (await Promise.all(rows.map(opened))).filter((m): m is CachedDMMessage => !!m);
  return messages.sort((a, b) => a.originalTimestamp - b.originalTimestamp);
}

/**
 * Get all messages for the given account, sorted oldest-first.
 * Sorting here keeps conversation-list previews/ordering correct even before a
 * live subscription flush re-sorts state.
 */
export async function getAllMessages(owner: string): Promise<CachedDMMessage[]> {
  const rows = await db.messages.where('owner').equals(owner).toArray();
  // A row that doesn't open (sealed with a key this browser no longer has) is dropped: it re-syncs from relays.
  const messages = (await Promise.all(rows.map(opened))).filter((m): m is CachedDMMessage => !!m);
  return messages.sort((a, b) => a.originalTimestamp - b.originalTimestamp);
}

/**
 * Get all conversations
 */
export async function getAllConversations(): Promise<ConversationMetadata[]> {
  return db.conversations.toArray();
}

/**
 * Get a specific conversation's metadata
 */
export async function getConversation(pubkey: string): Promise<ConversationMetadata | undefined> {
  return db.conversations.get(pubkey);
}

/**
 * Update conversation metadata
 */
export async function updateConversation(metadata: ConversationMetadata): Promise<void> {
  await db.conversations.put(metadata);
}

/**
 * Update message read status
 */
export async function markMessageAsRead(messageId: string): Promise<void> {
  const message = await db.messages.get(messageId);
  if (message) {
    message.read = true;
    await db.messages.put(message);
  }
}

/**
 * Mark all messages in a conversation as read
 */
export async function markConversationAsRead(pubkey: string): Promise<void> {
  const messages = await db.messages.where('conversationWith').equals(pubkey).toArray();
  for (const msg of messages) {
    msg.read = true;
  }
  await db.messages.bulkPut(messages);

  // Update conversation metadata
  const conv = await db.conversations.get(pubkey);
  if (conv) {
    conv.unreadCount = 0;
    conv.lastReadTimestamp = Math.floor(Date.now() / 1000);
    await db.conversations.put(conv);
  }
}

/**
 * Get unread count for a conversation
 */
export async function getUnreadCount(pubkey: string): Promise<number> {
  const messages = await db.messages
    .where('conversationWith')
    .equals(pubkey)
    .filter((msg) => !msg.read && !msg.isOutgoing)
    .toArray();
  return messages.length;
}

/**
 * Get total unread count across all of the given account's conversations
 */
export async function getTotalUnreadCount(owner: string): Promise<number> {
  const messages = await db.messages.where('owner').equals(owner).toArray();
  // Only count incoming, unread messages
  return messages.filter((msg) => !msg.read && !msg.isOutgoing).length;
}

/**
 * Mark all messages as read across all conversations
 */
export async function markAllAsRead(): Promise<void> {
  const messages = await db.messages.toArray();
  for (const msg of messages) {
    msg.read = true;
  }
  await db.messages.bulkPut(messages);

  // Update all conversation metadata
  const conversations = await db.conversations.toArray();
  for (const conv of conversations) {
    conv.unreadCount = 0;
    conv.lastReadTimestamp = Math.floor(Date.now() / 1000);
  }
  await db.conversations.bulkPut(conversations);
}

/**
 * Delete a message
 */
export async function deleteMessage(messageId: string): Promise<void> {
  await db.messages.delete(messageId);
}

/**
 * Delete all messages in a conversation
 */
export async function deleteConversation(pubkey: string): Promise<void> {
  const messages = await db.messages.where('conversationWith').equals(pubkey).primaryKeys();
  await db.messages.bulkDelete(messages);
  await db.conversations.delete(pubkey);
}

/**
 * Clear all messages and conversations
 */
export async function clearAllMessages(): Promise<void> {
  await db.messages.clear();
  await db.conversations.clear();
}

/**
 * Get messages since a specific timestamp
 */
export async function getMessagesSince(pubkey: string, since: number): Promise<CachedDMMessage[]> {
  const messages = await db.messages
    .where('conversationWith')
    .equals(pubkey)
    .filter((msg) => msg.originalTimestamp > since)
    .toArray();
  const open = (await Promise.all(messages.map(opened))).filter((m): m is CachedDMMessage => !!m);
  return open.sort((a, b) => a.originalTimestamp - b.originalTimestamp);
}

/**
 * Get the most recent messages for conversation preview
 */
export async function getLastMessageForConversation(
  pubkey: string
): Promise<CachedDMMessage | undefined> {
  const messages = await getConversationMessages(pubkey);
  return messages.length > 0 ? messages[messages.length - 1] : undefined;
}

/**
 * Truncate message preview text for display
 */
export function truncateMessagePreview(text: string, maxLength: number = 50): string {
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength) + '...';
}
