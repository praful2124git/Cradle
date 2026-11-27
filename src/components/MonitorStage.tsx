import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import {
  Activity,
  AlertTriangle,
  Maximize2,
  Mic,
  Moon,
  MoreVertical,
  QrCode,
  RefreshCw,
  SwitchCamera,
  Video,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react';
import type {
  AlertEvent,
  LiveTelemetry,
  PeerInfo,
  PeerRole,
  RoomSettings,
} from '../types/monitor';
import type {
  LinkQuality,
  RemotePeerStream,
  SessionStatus,
} from '../hooks/useBabyMonitor';

const STANDBY_IMAGE_URL =
  '/src/assets/images/nursery_beige_backdrop_1795796750473.jpg';

interface MonitorStageProps {
  sessionStatus: SessionStatus;
  role: PeerRole;
  roomId: string;
  draftRoomCode: string;
  onDraftRoomCodeChange: (val: string) => void;
  onRegenerateRoomCode: () => void;
  onStartBaby: () => void;
  onStartParent: (withVideoCall: boolean) => void;
  onOpenPairModal: () => void;
  linkQuality: LinkQuality;
  peers: PeerInfo[];
  settings: RoomSettings;
  telemetry: LiveTelemetry;
  activeAlert: AlertEvent | null;
  onDismissAlert: () => void;
  mediaError: string | null;
  onDismissError: () => void;
  localVideoStream: MediaStream | null;
  remoteStreams: RemotePeerStream[];
  babyVideoRef: RefObject<HTMLVideoElement | null>;
  speakerMuted: boolean;
  onToggleSpeakerMute: () => void;
  parentVideoCallOn: boolean;
  onToggleParentVideoCall: () => void;
  onFlipCamera: () => void;
  onToggleNightVision: () => void;
  onToggleWhiteNoise: () => void;
  isTalking: boolean;
  screenFlashActive: boolean;
}

function RemoteAudioElement({
  stream,
  muted,
  onAutoplayBlocked,
}: {
  stream: MediaStream;
  muted: boolean;
  onAutoplayBlocked: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.srcObject = stream;
    el.muted = muted;
    el.play().catch(() => {
      onAutoplayBlocked();
    });
  }, [stream, muted, onAutoplayBlocked]);

  return <audio ref={audioRef} autoPlay playsInline className="hidden" />;
}

function MiniSwitch({ checked }: { checked: boolean }) {
  return (
    <span
      className={`w-8 h-4.5 rounded-full transition-colors inline-flex items-center px-0.5 shrink-0 ${
        checked ? 'bg-[#EC7F46]' : 'bg-[#D3C5B3]'
      }`}
    >
      <span
        className={`w-3.5 h-3.5 rounded-full bg-[#FCF9F4] shadow-xs transition-transform ${
          checked ? 'translate-x-3.5' : 'translate-x-0'
        }`}
      />
    </span>
  );
}

export function MonitorStage({
  sessionStatus,
  role,
  roomId,
  draftRoomCode,
  onDraftRoomCodeChange,
  onRegenerateRoomCode,
  onStartBaby,
  onStartParent,
  onOpenPairModal,
  linkQuality,
  peers,
  settings,
  telemetry,
  activeAlert,
  onDismissAlert,
  mediaError,
  onDismissError,
  localVideoStream,
  remoteStreams,
  babyVideoRef,
  speakerMuted,
  onToggleSpeakerMute,
  parentVideoCallOn,
  onToggleParentVideoCall,
  onFlipCamera,
  onToggleNightVision,
  onToggleWhiteNoise,
  isTalking,
  screenFlashActive,
}: MonitorStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const remotePrimaryVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);

  const [joinWithVideo, setJoinWithVideo] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const babyPeer = peers.find((p) => p.role === 'baby');
  const speakingParent = peers.find((p) => p.role === 'parent' && p.talking);
  const remoteVideoPeer = peers.find((p) => p.role === 'parent' && p.videoEnabled);

  const primaryRemoteStream =
    (babyPeer
      ? remoteStreams.find((r) => r.socketId === babyPeer.socketId)
      : undefined) ??
    remoteStreams.find((r) => r.hasVideo) ??
    remoteStreams[0] ??
    null;

  const incomingParentVideoStream =
    role === 'baby'
      ? (remoteVideoPeer
          ? remoteStreams.find(
              (r) => r.socketId === remoteVideoPeer.socketId && r.hasVideo,
            )
          : remoteStreams.find((r) => r.hasVideo)) ?? null
      : null;

  useEffect(() => {
    const el = babyVideoRef.current;
    if (!el) return;
    if (role === 'baby' && localVideoStream) {
      el.srcObject = localVideoStream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [babyVideoRef, localVideoStream, role]);

  useEffect(() => {
    const el = remotePrimaryVideoRef.current;
    if (!el) return;
    if (role === 'parent' && primaryRemoteStream) {
      el.srcObject = primaryRemoteStream.stream;
      el.muted = speakerMuted;
      el.play()
        .then(() => setAutoplayBlocked(false))
        .catch(() => {
          el.muted = true;
          el.play().catch(() => {});
          setAutoplayBlocked(true);
        });
    } else {
      el.srcObject = null;
    }
  }, [primaryRemoteStream, role, speakerMuted]);

  const pipStream =
    role === 'parent'
      ? parentVideoCallOn
        ? localVideoStream
        : null
      : incomingParentVideoStream?.stream ?? null;

  useEffect(() => {
    const el = pipVideoRef.current;
    if (!el) return;
    if (pipStream) {
      el.srcObject = pipStream;
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [pipStream]);

  // Close viewer dropdown on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen]);

  const toggleFullscreen = async () => {
    setMenuOpen(false);
    if (!stageRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await stageRef.current.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore unsupported mobile browsers
    }
  };

  const handleUnlockAudio = () => {
    setAutoplayBlocked(false);
    if (remotePrimaryVideoRef.current) {
      remotePrimaryVideoRef.current.muted = speakerMuted;
      remotePrimaryVideoRef.current.play().catch(() => {});
    }
    const audioEls = stageRef.current?.querySelectorAll('audio');
    audioEls?.forEach((a) => {
      a.muted = speakerMuted;
      a.play().catch(() => {});
    });
  };

  const hasLivePrimaryVideo =
    sessionStatus === 'active' &&
    ((role === 'baby' && Boolean(localVideoStream)) ||
      (role === 'parent' && Boolean(primaryRemoteStream?.hasVideo)));

  const nightVisionFilter = settings.nightVision
    ? 'brightness(1.36) contrast(1.2) grayscale(0.85) sepia(0.16) hue-rotate(82deg)'
    : undefined;

  const statusLabel =
    linkQuality === 'connected'
      ? 'Live'
      : linkQuality === 'connecting'
        ? 'Connecting'
        : 'Waiting';

  return (
    <section
      aria-label="Monitor Viewer"
      className="flex-[3] min-h-0 w-full p-2.5 sm:p-3.5 bg-[#F7F2EA]"
    >
      <div
        ref={stageRef}
        className="relative w-full h-full rounded-2xl overflow-hidden bg-[#221B15] border border-[#E3D7C5] select-none"
      >
        {/* Hidden audio sinks so Baby Station always plays Parent voice */}
        {sessionStatus === 'active' &&
          role === 'baby' &&
          remoteStreams.map((rs) => (
            <RemoteAudioElement
              key={rs.socketId}
              stream={rs.stream}
              muted={speakerMuted}
              onAutoplayBlocked={() => setAutoplayBlocked(true)}
            />
          ))}

        {/* Live Video Element */}
        {role === 'baby' ? (
          <video
            ref={babyVideoRef}
            autoPlay
            playsInline
            muted
            style={{ filter: nightVisionFilter }}
            className={`w-full h-full object-cover transition-opacity duration-300 ${
              hasLivePrimaryVideo ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ) : (
          <video
            ref={remotePrimaryVideoRef}
            autoPlay
            playsInline
            style={{ filter: nightVisionFilter }}
            className={`w-full h-full object-cover transition-opacity duration-300 ${
              hasLivePrimaryVideo ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        {/* Warm Beige Nursery Backdrop when Idle or Waiting */}
        {!hasLivePrimaryVideo && (
          <div className="absolute inset-0 bg-[#EFE7DA]">
            {!backdropFailed ? (
              <img
                src={STANDBY_IMAGE_URL}
                alt="Sunlit beige baby nursery with oak crib and peach-orange blanket"
                referrerPolicy="no-referrer"
                onError={() => setBackdropFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-[#F7F2EA] via-[#EFE5D6] to-[#F7DFCE]" />
            )}
            <div className="absolute inset-0 bg-[#2E241C]/20" />
          </div>
        )}

        {/* Motion Bounding Frame */}
        {hasLivePrimaryVideo &&
          settings.motionEnabled &&
          telemetry.motionBox &&
          telemetry.motionLevel >= 12 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute border-2 border-[#F48C56] rounded-lg transition-all duration-150"
              style={{
                left: `${telemetry.motionBox.x * 100}%`,
                top: `${telemetry.motionBox.y * 100}%`,
                width: `${Math.max(8, telemetry.motionBox.w * 100)}%`,
                height: `${Math.max(8, telemetry.motionBox.h * 100)}%`,
              }}
            />
          )}

        {/* Top Bar Overlay when Active (Minimal Metadata + Single Menu Dropdown) */}
        {sessionStatus === 'active' && (
          <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-3.5 sm:px-5 py-3 bg-gradient-to-b from-[#1E1610]/70 via-[#1E1610]/30 to-transparent">
            <div className="flex items-center gap-2 text-xs sm:text-sm text-[#FCF9F4] min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  linkQuality === 'connected' ? 'bg-[#6CC59A]' : 'bg-[#F48C56]'
                }`}
              />
              <span className="font-medium whitespace-nowrap">{statusLabel}</span>
              <span aria-hidden="true" className="opacity-50">
                ·
              </span>
              <button
                type="button"
                onClick={onOpenPairModal}
                className="font-mono tabular-nums hover:text-[#FAD2BA] transition-colors cursor-pointer whitespace-nowrap"
                title="Open QR pairing"
              >
                {roomId}
              </button>
              <span aria-hidden="true" className="opacity-50 hidden sm:inline">
                ·
              </span>
              <span className="font-mono tabular-nums opacity-90 hidden sm:inline whitespace-nowrap">
                {telemetry.audioDb} dB
              </span>
              {(speakingParent || isTalking) && (
                <>
                  <span aria-hidden="true" className="opacity-50">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#FAD2BA] font-medium whitespace-nowrap">
                    <Mic className="w-3.5 h-3.5" />
                    <span>Speaking</span>
                  </span>
                </>
              )}
            </div>

            {/* Right: Mute + Compact Viewer Menu Dropdown */}
            <div className="flex items-center gap-1 shrink-0" ref={menuRef}>
              <button
                type="button"
                onClick={onToggleSpeakerMute}
                aria-label={speakerMuted ? 'Unmute speaker' : 'Mute speaker'}
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  speakerMuted
                    ? 'bg-[#D94E3B]/85 text-white'
                    : 'bg-[#1E1610]/45 text-[#FCF9F4] hover:bg-[#1E1610]/65'
                }`}
              >
                {speakerMuted ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((o) => !o)}
                  aria-label="Viewer options"
                  aria-expanded={menuOpen}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#1E1610]/45 text-[#FCF9F4] hover:bg-[#1E1610]/65 transition-colors cursor-pointer"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>

                {menuOpen && (
                  <div className="absolute right-0 mt-2 w-52 rounded-xl bg-[#FCF9F4] border border-[#E3D7C5] shadow-xl py-1.5 text-xs text-[#2E241C] z-40">
                    <button
                      type="button"
                      onClick={onToggleNightVision}
                      className="w-full min-h-[40px] px-3.5 flex items-center justify-between hover:bg-[#F3EBE0] transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2.5 font-medium">
                        <Moon className="w-4 h-4 text-[#7C6B5C]" />
                        Night Vision
                      </span>
                      <MiniSwitch checked={settings.nightVision} />
                    </button>

                    {role === 'parent' ? (
                      <button
                        type="button"
                        onClick={onToggleParentVideoCall}
                        className="w-full min-h-[40px] px-3.5 flex items-center justify-between hover:bg-[#F3EBE0] transition-colors cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2.5 font-medium">
                          <Video className="w-4 h-4 text-[#7C6B5C]" />
                          2-Way Video
                        </span>
                        <MiniSwitch checked={parentVideoCallOn} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onFlipCamera();
                          setMenuOpen(false);
                        }}
                        className="w-full min-h-[40px] px-3.5 flex items-center gap-2.5 font-medium hover:bg-[#F3EBE0] transition-colors cursor-pointer"
                      >
                        <SwitchCamera className="w-4 h-4 text-[#7C6B5C]" />
                        Flip Camera
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={onToggleWhiteNoise}
                      className="w-full min-h-[40px] px-3.5 flex items-center justify-between hover:bg-[#F3EBE0] transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2.5 font-medium">
                        <Waves className="w-4 h-4 text-[#7C6B5C]" />
                        White Noise
                      </span>
                      <MiniSwitch checked={settings.whiteNoise} />
                    </button>

                    <div className="my-1 border-t border-[#E8DEC9]" />

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenPairModal();
                      }}
                      className="w-full min-h-[40px] px-3.5 flex items-center gap-2.5 font-medium hover:bg-[#F3EBE0] transition-colors cursor-pointer"
                    >
                      <QrCode className="w-4 h-4 text-[#7C6B5C]" />
                      Pair &amp; QR Code
                    </button>

                    <button
                      type="button"
                      onClick={toggleFullscreen}
                      className="w-full min-h-[40px] px-3.5 flex items-center gap-2.5 font-medium hover:bg-[#F3EBE0] transition-colors cursor-pointer"
                    >
                      <Maximize2 className="w-4 h-4 text-[#7C6B5C]" />
                      Fullscreen
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Flashlight / Screen Beaming Pulse Overlay */}
        <div
          aria-hidden="true"
          className={`pointer-events-none fixed inset-0 z-50 bg-white transition-opacity duration-150 ${
            screenFlashActive ? 'opacity-85' : 'opacity-0'
          }`}
        />

        {/* Compact Real-Time Alert Toast */}
        {activeAlert && (
          <div
            role="alert"
            className="absolute top-14 left-1/2 -translate-x-1/2 z-30 max-w-xs w-[calc(100%-2rem)] bg-[#FCF9F4]/95 backdrop-blur-md border border-[#F48C56]/60 rounded-xl px-3.5 py-2.5 shadow-lg flex items-center justify-between gap-2.5 text-[#2E241C]"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {activeAlert.kind === 'sound' ? (
                <AlertTriangle className="w-4 h-4 text-[#D94E3B] shrink-0" />
              ) : (
                <Activity className="w-4 h-4 text-[#EC7F46] shrink-0" />
              )}
              <span className="text-xs sm:text-sm font-semibold truncate">
                {activeAlert.title}
              </span>
            </div>
            <button
              type="button"
              onClick={onDismissAlert}
              aria-label="Dismiss"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[#7C6B5C] hover:text-[#2E241C] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Audio Autoplay Unlock Button */}
        {autoplayBlocked && sessionStatus === 'active' && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30">
            <button
              type="button"
              onClick={handleUnlockAudio}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#EC7F46] text-white font-medium text-xs shadow-md hover:bg-[#DF7037] transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Volume2 className="w-4 h-4" />
              <span>Enable Audio</span>
            </button>
          </div>
        )}

        {/* Picture-in-Picture Tile for 2-Way Video Call */}
        {sessionStatus === 'active' && pipStream && (
          <div className="absolute bottom-3 right-3 z-20 w-24 sm:w-40 aspect-video rounded-xl overflow-hidden bg-[#1E1610] border border-[#FCF9F4]/30 shadow-lg">
            <video
              ref={pipVideoRef}
              autoPlay
              playsInline
              muted={role === 'parent'}
              className="w-full h-full object-cover"
            />
          </div>
        )}

        {/* Active but Waiting for Stream */}
        {sessionStatus === 'active' && !hasLivePrimaryVideo && (
          <div className="absolute inset-0 z-10 flex items-center justify-center p-4">
            <div className="bg-[#FCF9F4]/92 backdrop-blur-md border border-[#E3D7C5] rounded-2xl px-5 py-4 flex items-center gap-4 shadow-sm">
              <div className="text-sm">
                <p className="font-semibold text-[#2E241C]">
                  {role === 'parent' ? 'Waiting for Baby' : 'Starting Camera'}
                </p>
                <p className="text-xs font-mono tabular-nums text-[#7C6B5C] mt-0.5">
                  Room {roomId}
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenPairModal}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#EC7F46] text-white text-xs font-medium hover:bg-[#DF7037] transition-colors cursor-pointer whitespace-nowrap"
              >
                Show QR
              </button>
            </div>
          </div>
        )}

        {/* Ultra-Clean Compact Idle Setup Card */}
        {sessionStatus !== 'active' && (
          <div className="absolute inset-0 z-10 flex items-center justify-center p-4">
            <div className="w-full max-w-xs rounded-2xl bg-[#FCF9F4]/92 backdrop-blur-md border border-[#E3D7C5] p-5 space-y-4 shadow-lg">
              {mediaError && (
                <div className="flex items-start justify-between gap-2 rounded-xl bg-[#FDECE9] border border-[#E8B4AA] px-3 py-2 text-xs text-[#9C2F20]">
                  <span>{mediaError}</span>
                  <button
                    type="button"
                    onClick={onDismissError}
                    aria-label="Dismiss"
                    className="shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="cradle-room-code"
                  className="block text-xs font-medium text-[#6E5D4F]"
                >
                  Room Code
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="cradle-room-code"
                    type="text"
                    value={draftRoomCode}
                    onChange={(e) =>
                      onDraftRoomCodeChange(
                        e.target.value
                          .toUpperCase()
                          .replace(/[^A-Z0-9-]/g, '')
                          .slice(0, 12),
                      )
                    }
                    placeholder="A4K9P2"
                    className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#F7F2EA] border border-[#DDD1BE] text-[#2E241C] font-mono text-base tracking-[0.16em] uppercase focus:outline-none focus:border-[#EC7F46]"
                  />
                  <button
                    type="button"
                    onClick={onRegenerateRoomCode}
                    aria-label="New code"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#F7F2EA] border border-[#DDD1BE] text-[#6E5D4F] hover:text-[#2E241C] transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {role === 'parent' && (
                <button
                  type="button"
                  onClick={() => setJoinWithVideo((v) => !v)}
                  className="w-full min-h-[40px] flex items-center justify-between text-xs font-medium text-[#5D4D40] cursor-pointer"
                >
                  <span>2-Way Video Call</span>
                  <MiniSwitch checked={joinWithVideo} />
                </button>
              )}

              <button
                type="button"
                disabled={sessionStatus === 'starting'}
                onClick={() =>
                  role === 'baby' ? onStartBaby() : onStartParent(joinWithVideo)
                }
                className="w-full min-h-[46px] px-4 rounded-xl bg-[#EC7F46] hover:bg-[#DF7037] text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                {sessionStatus === 'starting'
                  ? 'Connecting...'
                  : role === 'baby'
                    ? 'Start Baby Station'
                    : 'Join Room'}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
