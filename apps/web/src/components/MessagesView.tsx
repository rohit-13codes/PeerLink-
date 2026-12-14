import { useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ConnectionStatus } from '@peerlink/shared-types';
import { Check, CheckCheck, Clock, MessageSquare, Send, Trash2, AlertCircle } from 'lucide-react';
import type { LocalChatMessage, LocalConversation } from '../services/chatStore';

interface MessagesViewProps {
  conversations: LocalConversation[];
  selectedPeerId: string | null;
  activePeerId: string | null;
  chatChannelOpen: boolean;
  rtcStatus: ConnectionStatus;
  messages: LocalChatMessage[];
  onSelectPeer: (peerId: string) => void;
  onSendMessage: (peerId: string, text: string) => Promise<void>;
  onClearConversation: (peerId: string) => Promise<void>;
}

function DeliveryBadge({ status }: { status: LocalChatMessage['status'] }) {
  if (status === 'delivered') {
    return (
      <span className="inline-flex items-center gap-0.5 text-[#34D399]" title="Delivery acknowledged">
        <CheckCheck className="h-3 w-3" />
        Delivered
      </span>
    );
  }
  if (status === 'sent') {
    return (
      <span className="inline-flex items-center gap-0.5 text-[#9CA3AF]" title="Sent over DataChannel">
        <Check className="h-3 w-3" />
        Sent
      </span>
    );
  }
  if (status === 'queued') {
    return (
      <span className="inline-flex items-center gap-0.5 text-[#FBBF24]" title="Queued until channel opens">
        <Clock className="h-3 w-3" />
        Queued
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 text-[#F87171]" title="Send failed">
      <AlertCircle className="h-3 w-3" />
      Failed
    </span>
  );
}

export function MessagesView({
  conversations,
  selectedPeerId,
  activePeerId,
  chatChannelOpen,
  rtcStatus,
  messages,
  onSelectPeer,
  onSendMessage,
  onClearConversation,
}: MessagesViewProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const selectedConv = conversations.find((c) => c.peerId === selectedPeerId) ?? null;
  const isSelectedPeerLive = selectedPeerId !== null && selectedPeerId === activePeerId && chatChannelOpen;

  const submitMessage = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !selectedPeerId || sending) return;
    setSending(true);
    try {
      await onSendMessage(selectedPeerId, trimmed);
      setDraft('');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitMessage();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitMessage();
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_1fr] min-h-[480px]">
      {/* Conversation List */}
      <aside className="rounded-xl border border-[#1F2937] bg-[#111827] p-3 flex flex-col">
        <div className="flex items-center gap-2 px-2 py-2 border-b border-[#1F2937]">
          <MessageSquare className="h-4 w-4 text-[#3B82F6]" />
          <h3 className="text-sm font-semibold">Conversations</h3>
        </div>

        {conversations.length === 0 ? (
          <p className="p-3 text-xs text-[#9CA3AF]">
            No conversations yet. Connect to a peer first to begin chatting directly.
          </p>
        ) : (
          <ul className="mt-2 space-y-1 flex-1 overflow-y-auto">
            {conversations.map((conv) => {
              const isSelected = conv.peerId === selectedPeerId;
              const isLive = conv.peerId === activePeerId && chatChannelOpen;
              return (
                <li key={conv.id}>
                  <button
                    type="button"
                    onClick={() => onSelectPeer(conv.peerId)}
                    className={`w-full rounded-lg px-3 py-2 text-left transition-colors ${
                      isSelected
                        ? 'bg-[#3B82F6]/15 border border-[#3B82F6]/30 text-[#F9FAFB]'
                        : 'border border-transparent text-[#9CA3AF] hover:bg-[#1F2937]/60 hover:text-[#F9FAFB]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-[#F9FAFB]">
                        {conv.displayName}
                      </span>
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          isLive ? 'bg-[#34D399]' : 'bg-[#64748B]'
                        }`}
                        title={isLive ? 'DataChannel open' : 'Offline'}
                      />
                    </div>
                    <p className="font-mono text-[11px] text-[#9CA3AF]">{conv.peerId}</p>
                    {conv.lastMessagePreview && (
                      <p className="mt-0.5 truncate text-xs text-[#9CA3AF]">
                        {conv.lastMessagePreview}
                      </p>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      {/* Active Thread */}
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] flex flex-col">
        {selectedPeerId ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1F2937] px-5 py-3.5">
              <div>
                <h3 className="text-sm font-semibold text-[#F9FAFB]">
                  {selectedConv?.displayName ?? selectedPeerId}{' '}
                  <span className="font-mono text-xs text-[#3B82F6]">({selectedPeerId})</span>
                </h3>
                <p className="text-xs text-[#9CA3AF]">
                  {isSelectedPeerLive ? rtcStatus : 'Peer unavailable (local history only)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void onClearConversation(selectedPeerId)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#1F2937] bg-[#0B1120] px-2.5 py-1.5 text-xs text-[#9CA3AF] hover:text-[#F87171]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Chat
              </button>
            </div>

            <div className="border-b border-[#1F2937] bg-[#0B1120]/60 px-5 py-2 text-[11px] text-[#9CA3AF]">
              Messages travel peer-to-peer over WebRTC DataChannels and are stored locally in
              IndexedDB only.
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-5 max-h-[340px]">
              {messages.length === 0 ? (
                <p className="text-xs text-[#9CA3AF]">
                  No messages in this conversation yet.
                </p>
              ) : (
                messages.map((msg) => {
                  const isMine = msg.direction === 'outgoing';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[78%] rounded-xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words ${
                          isMine
                            ? 'bg-[#2563EB] text-white'
                            : 'border border-[#1F2937] bg-[#0B1120] text-[#F9FAFB]'
                        }`}
                      >
                        {msg.text}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-[#9CA3AF]">
                        <span>{new Date(msg.sentAt).toLocaleTimeString()}</span>
                        {isMine && <DeliveryBadge status={msg.status} />}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form onSubmit={handleSubmit} className="border-t border-[#1F2937] p-4 flex gap-2">
              <textarea
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  isSelectedPeerLive
                    ? 'Type a P2P message... (Enter to send)'
                    : 'Peer offline — message will queue locally until reconnect'
                }
                className="flex-1 resize-none rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 text-sm text-[#F9FAFB] focus:border-[#3B82F6] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-[#9CA3AF]">
            Select a conversation or connect to a peer in Connect to Peer.
          </div>
        )}
      </section>
    </div>
  );
}
