import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TransferRecord } from '@peerlink/transfer-engine';
import { FileTransfersView } from '../components/FileTransfersView';

describe('FileTransfersView (Phase 6)', () => {
  it('renders incoming file offer approval, active cancellation, and verified download button', () => {
    const onAcceptOffer = vi.fn();
    const onRejectOffer = vi.fn();
    const onCancelTransfer = vi.fn();

    const transfers: TransferRecord[] = [
      {
        transferId: 't-offer',
        direction: 'incoming',
        peerId: 'PL-8M34-CD56',
        fileName: 'notes.pdf',
        mimeHint: 'application/pdf',
        fileSizeBytes: 2048,
        chunkSizeBytes: 16384,
        totalChunks: 1,
        chunksTransferred: 0,
        bytesTransferred: 0,
        progressPercent: 0,
        throughputBps: 0,
        expectedSha256: 'a'.repeat(64),
        verifiedSha256: null,
        state: 'OFFERED',
        errorReason: null,
        startedAt: '2026-12-14T10:00:00.000Z',
        completedAt: null,
      },
      {
        transferId: 't-done',
        direction: 'incoming',
        peerId: 'PL-8M34-CD56',
        fileName: 'photo.png',
        mimeHint: 'image/png',
        fileSizeBytes: 4096,
        chunkSizeBytes: 16384,
        totalChunks: 1,
        chunksTransferred: 1,
        bytesTransferred: 4096,
        progressPercent: 100,
        throughputBps: 1_000_000,
        expectedSha256: 'b'.repeat(64),
        verifiedSha256: 'b'.repeat(64),
        state: 'COMPLETED',
        errorReason: null,
        startedAt: '2026-12-14T09:59:00.000Z',
        completedAt: '2026-12-14T09:59:01.000Z',
        resultBlob: new Blob(['ok'], { type: 'image/png' }),
      },
    ];

    render(
      <FileTransfersView
        connectedPeerId="PL-8M34-CD56"
        channelsReady={true}
        transfers={transfers}
        chunkSizeBytes={32 * 1024}
        onChunkSizeChange={() => undefined}
        onSendFile={async () => undefined}
        onAcceptOffer={onAcceptOffer}
        onRejectOffer={onRejectOffer}
        onCancelTransfer={onCancelTransfer}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Accept File/i }));
    expect(onAcceptOffer).toHaveBeenCalledWith('t-offer');

    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    expect(onCancelTransfer).toHaveBeenCalledWith('t-offer');

    expect(screen.getByText('SHA-256 Verified')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save File/i })).toBeInTheDocument();
  });
});
