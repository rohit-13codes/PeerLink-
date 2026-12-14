import { useState, type ChangeEvent } from 'react';
import {
  DEFAULT_MAX_FILE_SIZE_BYTES,
  type TransferRecord,
} from '@peerlink/transfer-engine';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  FileUp,
  FolderUp,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';

interface FileTransfersViewProps {
  connectedPeerId: string | null;
  channelsReady: boolean;
  transfers: TransferRecord[];
  chunkSizeBytes: number;
  durationHintSeconds?: number | null;
  onChunkSizeChange: (bytes: number) => void;
  onFileSelectedForEstimate?: (fileSizeBytes: number) => void;
  onSendFile: (file: File) => Promise<void>;
  onAcceptOffer: (transferId: string) => void;
  onRejectOffer: (transferId: string) => void;
  onCancelTransfer: (transferId: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatMbps(bps: number): string {
  if (bps <= 0) return '0.00 Mbps';
  return `${(bps / 1_000_000).toFixed(2)} Mbps`;
}

export function FileTransfersView({
  connectedPeerId,
  channelsReady,
  transfers,
  chunkSizeBytes,
  durationHintSeconds,
  onChunkSizeChange,
  onFileSelectedForEstimate,
  onSendFile,
  onAcceptOffer,
  onRejectOffer,
  onCancelTransfer,
}: FileTransfersViewProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size <= 0) {
      setSelectedFile(null);
      setError('Cannot send an empty (0-byte) file.');
      return;
    }
    if (file.size > DEFAULT_MAX_FILE_SIZE_BYTES) {
      setSelectedFile(null);
      setError('File exceeds the 100 MiB MVP size limit.');
      return;
    }
    setSelectedFile(file);
    onFileSelectedForEstimate?.(file.size);
  };

  const handleSend = async () => {
    if (!selectedFile || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await onSendFile(selectedFile);
      setSelectedFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to offer file');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownload = (record: TransferRecord) => {
    if (record.state !== 'COMPLETED' || !record.resultBlob) return;
    const url = URL.createObjectURL(record.resultBlob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = record.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const pendingIncoming = transfers.filter(
    (t) => t.direction === 'incoming' && t.state === 'OFFERED',
  );

  return (
    <div className="space-y-6">
      {/* Send File Card */}
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <FolderUp className="h-4 w-4 text-[#3B82F6]" />
            <h3 className="text-base font-semibold">Send File Over WebRTC</h3>
          </div>
          <label className="flex items-center gap-2 text-xs text-[#9CA3AF]">
            Chunk size:
            <select
              value={chunkSizeBytes}
              onChange={(e) => onChunkSizeChange(Number(e.target.value))}
              className="rounded-md border border-[#1F2937] bg-[#0B1120] px-2 py-1 font-mono text-xs text-[#F9FAFB]"
            >
              <option value={16 * 1024}>16 KB</option>
              <option value={32 * 1024}>32 KB</option>
              <option value={64 * 1024}>64 KB</option>
            </select>
          </label>
        </div>

        <p className="text-xs text-[#9CA3AF]">
          {channelsReady && connectedPeerId
            ? `Connected to ${connectedPeerId}. Receiver must approve every file before binary transfer starts (100 MiB max).`
            : 'Establish a WebRTC connection in Connect to Peer before sending files.'}
        </p>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            type="file"
            aria-label="Choose file to send"
            onChange={handleFileChange}
            className="flex-1 rounded-lg border border-dashed border-[#1F2937] bg-[#0B1120] px-3 py-2 text-xs text-[#9CA3AF] file:mr-3 file:rounded file:border-0 file:bg-[#1F2937] file:px-3 file:py-1 file:text-xs file:text-[#F9FAFB]"
          />
          <button
            type="button"
            disabled={!channelsReady || !selectedFile || submitting}
            onClick={() => void handleSend()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-40"
          >
            <FileUp className="h-3.5 w-3.5" />
            {submitting ? 'Hashing & Offering...' : 'Offer File'}
          </button>
        </div>

        {selectedFile && (
          <p className="font-mono text-xs text-[#9CA3AF]">
            Selected: {selectedFile.name} ({formatBytes(selectedFile.size)}) ·{' '}
            {Math.ceil(selectedFile.size / chunkSizeBytes)} chunk(s)
            {durationHintSeconds != null
              ? ` · Est. duration: ~${durationHintSeconds.toFixed(1)}s (Experimental)`
              : ''}
          </p>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-[#F87171]/30 bg-[#F87171]/10 px-3 py-2 text-xs text-[#F87171]"
          >
            {error}
          </div>
        )}
      </section>

      {/* Incoming Approval Queue */}
      {pendingIncoming.length > 0 && (
        <section className="rounded-xl border border-[#3B82F6]/40 bg-[#3B82F6]/10 p-6 space-y-3">
          <h3 className="text-sm font-semibold text-[#F9FAFB]">Incoming File Offers</h3>
          {pendingIncoming.map((offer) => (
            <div
              key={offer.transferId}
              className="flex flex-col gap-3 rounded-lg border border-[#1F2937] bg-[#0B1120] p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1 text-xs">
                <p className="text-sm font-medium text-[#F9FAFB]">{offer.fileName}</p>
                <p className="font-mono text-[#9CA3AF]">
                  From {offer.peerId} · {formatBytes(offer.fileSizeBytes)} · {offer.totalChunks}{' '}
                  chunks
                </p>
                <p className="font-mono text-[11px] text-[#9CA3AF]">
                  SHA-256: {offer.expectedSha256.slice(0, 16)}...
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onAcceptOffer(offer.transferId)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#10B981] px-3 py-1.5 text-xs font-medium text-[#0B1120] hover:bg-[#34D399]"
                >
                  <Check className="h-3.5 w-3.5" />
                  Accept File
                </button>
                <button
                  type="button"
                  onClick={() => onRejectOffer(offer.transferId)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#F87171]/40 bg-[#F87171]/10 px-3 py-1.5 text-xs font-medium text-[#F87171] hover:bg-[#F87171]/20"
                >
                  <X className="h-3.5 w-3.5" />
                  Reject
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Transfer Manager */}
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
        <h3 className="text-base font-semibold">Transfer Manager</h3>
        {transfers.length === 0 ? (
          <p className="text-xs text-[#9CA3AF]">
            No file transfers yet. Files are chunked, flow-controlled, and SHA-256 verified.
          </p>
        ) : (
          <div className="space-y-3">
            {transfers.map((t) => {
              const isActive =
                t.state === 'OFFERED' ||
                t.state === 'ACCEPTED' ||
                t.state === 'TRANSFERRING' ||
                t.state === 'VERIFYING';

              return (
                <div
                  key={t.transferId}
                  className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-sm font-medium text-[#F9FAFB]">{t.fileName}</span>
                      <span className="ml-2 font-mono text-xs text-[#9CA3AF]">
                        ({t.direction === 'outgoing' ? 'To' : 'From'} {t.peerId} ·{' '}
                        {formatBytes(t.fileSizeBytes)})
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {t.state === 'COMPLETED' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#34D399]/15 px-2.5 py-0.5 text-xs text-[#34D399]">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          SHA-256 Verified
                        </span>
                      ) : t.state === 'FAILED' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#F87171]/15 px-2.5 py-0.5 text-xs text-[#F87171]">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Failed
                        </span>
                      ) : t.state === 'CANCELLED' || t.state === 'REJECTED' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#64748B]/20 px-2.5 py-0.5 text-xs text-[#9CA3AF]">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {t.state}
                        </span>
                      ) : (
                        <span className="rounded-full bg-[#3B82F6]/15 px-2.5 py-0.5 font-mono text-xs text-[#3B82F6]">
                          {t.state}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#111827]">
                    <div
                      className={`h-full transition-all ${
                        t.state === 'COMPLETED'
                          ? 'bg-[#34D399]'
                          : t.state === 'FAILED'
                            ? 'bg-[#F87171]'
                            : 'bg-[#3B82F6]'
                      }`}
                      style={{ width: `${t.progressPercent}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9CA3AF]">
                    <span className="font-mono">
                      {t.progressPercent}% · {t.chunksTransferred}/{t.totalChunks} chunks ·{' '}
                      {formatMbps(t.throughputBps)}
                    </span>

                    <div className="flex gap-2">
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => onCancelTransfer(t.transferId)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#F87171]/40 bg-[#F87171]/10 px-2.5 py-1 text-xs text-[#F87171] hover:bg-[#F87171]/20"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Cancel
                        </button>
                      )}

                      {t.direction === 'incoming' && t.state === 'COMPLETED' && t.resultBlob && (
                        <button
                          type="button"
                          onClick={() => handleDownload(t)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#10B981] px-3 py-1 text-xs font-medium text-[#0B1120] hover:bg-[#34D399]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Save File
                        </button>
                      )}
                    </div>
                  </div>

                  {t.errorReason && (
                    <p className="text-xs text-[#F87171]">{t.errorReason}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
