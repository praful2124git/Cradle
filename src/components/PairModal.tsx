import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Share2, Smartphone, X } from 'lucide-react';
import type { PeerInfo, PeerRole } from '../types/monitor';

interface PairModalProps {
  open: boolean;
  onClose: () => void;
  roomCode: string;
  currentRole: PeerRole;
  peers: PeerInfo[];
}

export function PairModal({
  open,
  onClose,
  roomCode,
  currentRole,
  peers,
}: PairModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState(false);

  const inviteRole: PeerRole = currentRole === 'baby' ? 'parent' : 'baby';
  const inviteUrl =
    typeof window !== 'undefined' && roomCode
      ? `${window.location.origin}/?room=${encodeURIComponent(roomCode)}&role=${inviteRole}`
      : '';

  useEffect(() => {
    if (!open || !inviteUrl) return;
    let cancelled = false;
    QRCode.toDataURL(inviteUrl, {
      width: 200,
      margin: 2,
      color: {
        dark: '#2E241C',
        light: '#FCF9F4',
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [inviteUrl, open]);

  if (!open) return null;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'Cradle Room',
          text: `Room ${roomCode}`,
          url: inviteUrl,
        });
      } catch {
        // dismissed
      }
    } else {
      handleCopyLink();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pair-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#2E241C]/45 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xs rounded-2xl bg-[#FCF9F4] border border-[#E3D7C5] p-5 space-y-4 shadow-xl text-[#2E241C]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 id="pair-modal-title" className="font-display text-base font-semibold">
            Pair Device
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#7C6B5C] hover:text-[#2E241C] hover:bg-[#EFE7DA] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-3">
          <div className="w-44 h-44 rounded-xl bg-[#FCF9F4] border border-[#E3D7C5] p-2 flex items-center justify-center">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`Room ${roomCode} QR`}
                className="w-full h-full rounded-lg"
              />
            ) : (
              <Smartphone className="w-8 h-8 text-[#B5A592]" />
            )}
          </div>

          <span className="font-mono text-xl font-semibold tracking-[0.2em] text-[#C45D27] tabular-nums">
            {roomCode}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyLink}
            className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#EC7F46] hover:bg-[#DF7037] text-white font-medium text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {copiedLink ? (
              <>
                <Check className="w-4 h-4" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>Copy Link</span>
              </>
            )}
          </button>

          {typeof navigator !== 'undefined' && 'share' in navigator && (
            <button
              type="button"
              onClick={handleNativeShare}
              aria-label="Share"
              className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl bg-[#EFE7DA] hover:bg-[#E5DAC8] text-[#2E241C] transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
            </button>
          )}
        </div>

        {peers.length > 0 && (
          <div className="pt-2.5 border-t border-[#E8DEC9] space-y-1 text-xs">
            {peers.map((p) => (
              <div
                key={p.socketId}
                className="flex items-center justify-between text-[#5C4C3F]"
              >
                <span>{p.name}</span>
                <span className="text-[#8F7E6F]">
                  {p.role === 'baby' ? 'Baby' : 'Parent'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
