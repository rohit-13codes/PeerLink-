import { hasIndexedDb, openPeerLinkDb } from './localDb';

export type ChatDeliveryStatus = 'queued' | 'sent' | 'delivered' | 'failed';

export interface LocalConversation {
  id: string;
  ownerPeerId: string;
  peerId: string;
  displayName: string;
  lastMessageAt: string;
  lastMessagePreview: string;
}

export interface LocalChatMessage {
  id: string;
  conversationId: string;
  ownerPeerId: string;
  peerId: string;
  senderPeerId: string;
  direction: 'outgoing' | 'incoming';
  text: string;
  sentAt: string;
  status: ChatDeliveryStatus;
}

const memoryConversations = new Map<string, LocalConversation>();
const memoryMessages = new Map<string, LocalChatMessage>();

export function buildConversationId(ownerPeerId: string, peerId: string): string {
  return `${ownerPeerId}:${peerId}`;
}

function idbGetAll<T>(db: IDBDatabase, storeName: 'conversations' | 'messages'): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error(`Failed reading ${storeName}`));
  });
}

export async function listConversations(ownerPeerId: string): Promise<LocalConversation[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryConversations.values())
      .filter((c) => c.ownerPeerId === ownerPeerId)
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  }

  const db = await openPeerLinkDb();
  try {
    const all = await idbGetAll<LocalConversation>(db, 'conversations');
    return all
      .filter((c) => c.ownerPeerId === ownerPeerId)
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  } finally {
    db.close();
  }
}

export async function getMessagesForPeer(
  ownerPeerId: string,
  peerId: string,
): Promise<LocalChatMessage[]> {
  const conversationId = buildConversationId(ownerPeerId, peerId);
  if (!hasIndexedDb()) {
    return Array.from(memoryMessages.values())
      .filter((m) => m.conversationId === conversationId)
      .sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  }

  const db = await openPeerLinkDb();
  try {
    const all = await idbGetAll<LocalChatMessage>(db, 'messages');
    return all
      .filter((m) => m.conversationId === conversationId)
      .sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  } finally {
    db.close();
  }
}

export async function saveChatMessage(
  msg: LocalChatMessage,
  peerDisplayName: string,
): Promise<void> {
  const conversation: LocalConversation = {
    id: msg.conversationId,
    ownerPeerId: msg.ownerPeerId,
    peerId: msg.peerId,
    displayName: peerDisplayName,
    lastMessageAt: msg.sentAt,
    lastMessagePreview: msg.text.slice(0, 80),
  };

  if (!hasIndexedDb()) {
    memoryMessages.set(msg.id, msg);
    memoryConversations.set(conversation.id, conversation);
    return;
  }

  const db = await openPeerLinkDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['messages', 'conversations'], 'readwrite');
      tx.objectStore('messages').put(msg);
      tx.objectStore('conversations').put(conversation);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed saving chat message'));
    });
  } finally {
    db.close();
  }
}

export async function updateChatMessageStatus(
  messageId: string,
  status: ChatDeliveryStatus,
): Promise<void> {
  if (!hasIndexedDb()) {
    const existing = memoryMessages.get(messageId);
    if (existing) {
      memoryMessages.set(messageId, { ...existing, status });
    }
    return;
  }

  const db = await openPeerLinkDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('messages', 'readwrite');
      const store = tx.objectStore('messages');
      const req = store.get(messageId);
      req.onsuccess = () => {
        const record = req.result as LocalChatMessage | undefined;
        if (record) {
          store.put({ ...record, status });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed updating message status'));
    });
  } finally {
    db.close();
  }
}

export async function clearConversationHistory(
  ownerPeerId: string,
  peerId: string,
): Promise<void> {
  const conversationId = buildConversationId(ownerPeerId, peerId);
  if (!hasIndexedDb()) {
    memoryConversations.delete(conversationId);
    for (const [id, msg] of memoryMessages.entries()) {
      if (msg.conversationId === conversationId) {
        memoryMessages.delete(id);
      }
    }
    return;
  }

  const db = await openPeerLinkDb();
  try {
    const all = await idbGetAll<LocalChatMessage>(db, 'messages');
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['messages', 'conversations'], 'readwrite');
      tx.objectStore('conversations').delete(conversationId);
      const msgStore = tx.objectStore('messages');
      for (const msg of all) {
        if (msg.conversationId === conversationId) {
          msgStore.delete(msg.id);
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed clearing conversation'));
    });
  } finally {
    db.close();
  }
}

export async function clearAllChatHistory(ownerPeerId: string): Promise<void> {
  if (!hasIndexedDb()) {
    for (const [id, conv] of memoryConversations.entries()) {
      if (conv.ownerPeerId === ownerPeerId) memoryConversations.delete(id);
    }
    for (const [id, msg] of memoryMessages.entries()) {
      if (msg.ownerPeerId === ownerPeerId) memoryMessages.delete(id);
    }
    return;
  }

  const db = await openPeerLinkDb();
  try {
    const [convs, msgs] = await Promise.all([
      idbGetAll<LocalConversation>(db, 'conversations'),
      idbGetAll<LocalChatMessage>(db, 'messages'),
    ]);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['conversations', 'messages'], 'readwrite');
      const convStore = tx.objectStore('conversations');
      const msgStore = tx.objectStore('messages');
      for (const c of convs) {
        if (c.ownerPeerId === ownerPeerId) convStore.delete(c.id);
      }
      for (const m of msgs) {
        if (m.ownerPeerId === ownerPeerId) msgStore.delete(m.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed clearing all local chat history'));
    });
  } finally {
    db.close();
  }
}

export function resetMemoryChatStoreForTests(): void {
  memoryConversations.clear();
  memoryMessages.clear();
}
