import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagesView } from '../components/MessagesView';
import {
  buildConversationId,
  clearConversationHistory,
  getMessagesForPeer,
  resetMemoryChatStoreForTests,
  saveChatMessage,
  updateChatMessageStatus,
} from '../services/chatStore';

describe('MessagesView & Local Chat Store (Phase 5)', () => {
  beforeEach(() => {
    resetMemoryChatStoreForTests();
  });

  it('persists messages locally, transitions Sent -> Delivered on ack, and clears chat', async () => {
    const owner = 'PL-7K92-AB31';
    const peer = 'PL-8M34-CD56';
    const convId = buildConversationId(owner, peer);

    await saveChatMessage(
      {
        id: '550e8400-e29b-41d4-a716-446655440001',
        conversationId: convId,
        ownerPeerId: owner,
        peerId: peer,
        senderPeerId: owner,
        direction: 'outgoing',
        text: 'Hello over WebRTC!',
        sentAt: '2026-12-14T10:00:00.000Z',
        status: 'sent',
      },
      'Bob',
    );

    const onSendMessage = vi.fn().mockResolvedValue(undefined);
    const onClearConversation = vi.fn().mockResolvedValue(undefined);

    const initialMessages = await getMessagesForPeer(owner, peer);

    const { rerender } = render(
      <MessagesView
        conversations={[
          {
            id: convId,
            ownerPeerId: owner,
            peerId: peer,
            displayName: 'Bob',
            lastMessageAt: '2026-12-14T10:00:00.000Z',
            lastMessagePreview: 'Hello over WebRTC!',
          },
        ]}
        selectedPeerId={peer}
        activePeerId={peer}
        chatChannelOpen={true}
        rtcStatus="Connected - Direct"
        messages={initialMessages}
        onSelectPeer={() => undefined}
        onSendMessage={onSendMessage}
        onClearConversation={onClearConversation}
      />,
    );

    expect(screen.getAllByText('Hello over WebRTC!')).toHaveLength(2);
    expect(screen.getByText('Sent')).toBeInTheDocument();

    await updateChatMessageStatus('550e8400-e29b-41d4-a716-446655440001', 'delivered');
    const updatedMessages = await getMessagesForPeer(owner, peer);

    rerender(
      <MessagesView
        conversations={[
          {
            id: convId,
            ownerPeerId: owner,
            peerId: peer,
            displayName: 'Bob',
            lastMessageAt: '2026-12-14T10:00:00.000Z',
            lastMessagePreview: 'Hello over WebRTC!',
          },
        ]}
        selectedPeerId={peer}
        activePeerId={peer}
        chatChannelOpen={true}
        rtcStatus="Connected - Direct"
        messages={updatedMessages}
        onSelectPeer={() => undefined}
        onSendMessage={onSendMessage}
        onClearConversation={onClearConversation}
      />,
    );

    expect(screen.getByText('Delivered')).toBeInTheDocument();

    const textarea = screen.getByPlaceholderText(/Type a P2P message/i);
    fireEvent.change(textarea, { target: { value: 'Second message' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    expect(onSendMessage).toHaveBeenCalledWith(peer, 'Second message');

    fireEvent.click(screen.getByRole('button', { name: /Clear Chat/i }));
    expect(onClearConversation).toHaveBeenCalledWith(peer);

    await clearConversationHistory(owner, peer);
    expect(await getMessagesForPeer(owner, peer)).toHaveLength(0);
  });
});
