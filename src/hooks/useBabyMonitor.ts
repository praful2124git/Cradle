import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import {
  DEFAULT_ROOM_SETTINGS,
  DEFAULT_TELEMETRY,
} from '../types/monitor';
import type {
  ActivityLogEntry,
  AlertEvent,
  LiveTelemetry,
  PeerInfo,
  PeerRole,
  RoomSettings,
  RoomStateSnapshot,
} from '../types/monitor';
import {
  beamParentFlashlight,
  cancelParentFlashlight,
  playAlertChime,
  probeCameraFlashlight,
  setNurseryWhiteNoise,
  showBrowserNotification,
  stopAlertVibration,
  triggerAlertVibration,
  unlockAlertAudio,
} from '../utils/audioAlerts';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

interface PeerConnectionEntry {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  audioTransceiver: RTCRtpTransceiver | null;
  videoTransceiver: RTCRtpTransceiver | null;
  remoteStream: MediaStream;
}

export type SessionStatus = 'idle' | 'starting' | 'active';
export type LinkQuality = 'offline' | 'waiting' | 'connecting' | 'connected';

export interface RemotePeerStream {
  socketId: string;
  stream: MediaStream;
  hasVideo: boolean;
  hasAudio: boolean;
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function useBabyMonitor() {
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('idle');
  const [role, setRole] = useState<PeerRole>('parent');
  const [roomId, setRoomId] = useState<string>('');
  const [socketConnected, setSocketConnected] = useState(false);
  const [mySocketId, setMySocketId] = useState<string | null>(null);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [settings, setSettings] = useState<RoomSettings>(DEFAULT_ROOM_SETTINGS);
  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [telemetry, setTelemetry] = useState<LiveTelemetry>(DEFAULT_TELEMETRY);
  const [activeAlert, setActiveAlert] = useState<AlertEvent | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [linkQuality, setLinkQuality] = useState<LinkQuality>('offline');

  // Local media states
  const [localVideoStream, setLocalVideoStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<RemotePeerStream[]>([]);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [nurseryMicMuted, setNurseryMicMuted] = useState(false);
  const [isTalking, setIsTalking] = useState(false);
  const [continuousTalk, setContinuousTalk] = useState(false);
  const [parentVideoCallOn, setParentVideoCallOn] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [chimeEnabled, setChimeEnabled] = useState(true);
  const [vibrateEnabled, setVibrateEnabled] = useState(true);
  const [flashlightEnabled, setFlashlightEnabled] = useState(true);
  const [flashlightMode, setFlashlightMode] = useState<'unknown' | 'hardware' | 'screen'>('unknown');
  const [screenFlashActive, setScreenFlashActive] = useState(false);

  // Refs for stable callbacks inside Socket.IO and WebRTC listeners
  const socketRef = useRef<Socket | null>(null);
  const pcsRef = useRef<Map<string, PeerConnectionEntry>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const localAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const localVideoTrackRef = useRef<MediaStreamTrack | null>(null);
  const roleRef = useRef<PeerRole>('parent');
  const roomIdRef = useRef<string>('');
  const sessionActiveRef = useRef(false);
  const peerNameRef = useRef('');
  const chimeEnabledRef = useRef(true);
  const vibrateEnabledRef = useRef(true);
  const flashlightEnabledRef = useRef(true);
  const alertTimerRef = useRef<number | null>(null);
  const lastTelemetryEmitRef = useRef(0);

  chimeEnabledRef.current = chimeEnabled;
  vibrateEnabledRef.current = vibrateEnabled;
  flashlightEnabledRef.current = flashlightEnabled;

  const fireParentAlertOutputs = useCallback((kind: 'motion' | 'sound') => {
    if (chimeEnabledRef.current) {
      playAlertChime(kind);
    }
    if (vibrateEnabledRef.current) {
      triggerAlertVibration(kind);
    }
    if (flashlightEnabledRef.current) {
      beamParentFlashlight(kind, (lit, isHardware) => {
        setScreenFlashActive(lit);
        if (lit) {
          setFlashlightMode(isHardware ? 'hardware' : 'screen');
        }
      }).then((mode) => {
        setFlashlightMode(mode);
      });
    }
  }, []);

  const syncRemoteStreamsState = useCallback(() => {
    const list: RemotePeerStream[] = [];
    for (const [socketId, entry] of pcsRef.current.entries()) {
      const tracks = entry.remoteStream.getTracks();
      const hasVideo = tracks.some((t) => t.kind === 'video' && t.readyState === 'live');
      const hasAudio = tracks.some((t) => t.kind === 'audio' && t.readyState === 'live');
      if (hasVideo || hasAudio) {
        list.push({
          socketId,
          stream: entry.remoteStream,
          hasVideo,
          hasAudio,
        });
      }
    }
    setRemoteStreams(list);
  }, []);

  const recomputeLinkQuality = useCallback(() => {
    if (!sessionActiveRef.current) {
      setLinkQuality('offline');
      return;
    }
    if (pcsRef.current.size === 0) {
      setLinkQuality('waiting');
      return;
    }
    let anyConnected = false;
    let anyConnecting = false;
    for (const entry of pcsRef.current.values()) {
      const st = entry.pc.connectionState;
      if (st === 'connected') anyConnected = true;
      else if (st === 'connecting' || st === 'new') anyConnecting = true;
    }
    if (anyConnected) setLinkQuality('connected');
    else if (anyConnecting) setLinkQuality('connecting');
    else setLinkQuality('waiting');
  }, []);

  const closePeerConnection = useCallback(
    (remoteSocketId: string) => {
      const entry = pcsRef.current.get(remoteSocketId);
      if (!entry) return;
      try {
        entry.pc.onicecandidate = null;
        entry.pc.ontrack = null;
        entry.pc.onnegotiationneeded = null;
        entry.pc.onconnectionstatechange = null;
        entry.pc.close();
      } catch {
        // ignore close errors
      }
      pcsRef.current.delete(remoteSocketId);
      syncRemoteStreamsState();
      recomputeLinkQuality();
    },
    [recomputeLinkQuality, syncRemoteStreamsState],
  );

  const closeAllPeerConnections = useCallback(() => {
    for (const remoteId of Array.from(pcsRef.current.keys())) {
      closePeerConnection(remoteId);
    }
  }, [closePeerConnection]);

  const ensurePeerConnection = useCallback(
    (remoteSocketId: string): PeerConnectionEntry => {
      const existing = pcsRef.current.get(remoteSocketId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const remoteStream = new MediaStream();

      const audioTrack = localAudioTrackRef.current;
      const videoTrack = localVideoTrackRef.current;

      const audioTransceiver = audioTrack
        ? pc.addTransceiver(audioTrack, { direction: 'sendrecv' })
        : pc.addTransceiver('audio', { direction: 'recvonly' });

      const videoTransceiver = videoTrack
        ? pc.addTransceiver(videoTrack, { direction: 'sendrecv' })
        : pc.addTransceiver('video', { direction: 'recvonly' });

      const entry: PeerConnectionEntry = {
        pc,
        makingOffer: false,
        ignoreOffer: false,
        audioTransceiver,
        videoTransceiver,
        remoteStream,
      };
      pcsRef.current.set(remoteSocketId, entry);

      pc.onicecandidate = (event) => {
        if (event.candidate && socketRef.current) {
          socketRef.current.emit('webrtc:ice-candidate', {
            to: remoteSocketId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (event) => {
        const track = event.track;
        if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
          remoteStream.addTrack(track);
        }
        track.onended = () => {
          remoteStream.removeTrack(track);
          syncRemoteStreamsState();
        };
        track.onunmute = () => {
          syncRemoteStreamsState();
        };
        track.onmute = () => {
          syncRemoteStreamsState();
        };
        syncRemoteStreamsState();
      };

      pc.onconnectionstatechange = () => {
        recomputeLinkQuality();
        if (pc.connectionState === 'failed') {
          try {
            pc.restartIce();
          } catch {
            // ignore
          }
        }
      };

      pc.onnegotiationneeded = async () => {
        const sock = socketRef.current;
        if (!sock) return;
        try {
          entry.makingOffer = true;
          const offer = await pc.createOffer();
          if (pc.signalingState !== 'stable') return;
          await pc.setLocalDescription(offer);
          sock.emit('webrtc:offer', {
            to: remoteSocketId,
            sdp: pc.localDescription,
          });
        } catch {
          // negotiation conflict will be retried cleanly
        } finally {
          entry.makingOffer = false;
        }
      };

      recomputeLinkQuality();
      return entry;
    },
    [recomputeLinkQuality, syncRemoteStreamsState],
  );

  // Manage Socket.IO lifecycle once
  useEffect(() => {
    const socket = io({
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
      reconnectionDelayMax: 4000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
      setMySocketId(socket.id ?? null);
      if (sessionActiveRef.current && roomIdRef.current) {
        socket.emit('room:join', {
          roomId: roomIdRef.current,
          role: roleRef.current,
          name: peerNameRef.current,
          videoEnabled: Boolean(localVideoTrackRef.current),
        });
      }
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
    });

    socket.on('room:state', (snapshot: RoomStateSnapshot) => {
      setPeers(snapshot.peers);
      setSettings(snapshot.settings);
      setLogs(snapshot.logs);
      setTelemetry(snapshot.telemetry);

      // Connect to relevant existing peers in the room
      const myId = socket.id;
      for (const p of snapshot.peers) {
        if (p.socketId === myId) continue;
        // Baby connects to every parent; parent connects to every baby (and other peers for group call)
        if (roleRef.current === 'baby' || p.role === 'baby' || p.videoEnabled) {
          ensurePeerConnection(p.socketId);
        }
      }
      recomputeLinkQuality();
    });

    socket.on('peer:joined', (data: { peer: PeerInfo; peers: PeerInfo[] }) => {
      setPeers(data.peers);
      if (data.peer.socketId === socket.id) return;
      if (roleRef.current === 'baby' || data.peer.role === 'baby') {
        ensurePeerConnection(data.peer.socketId);
      }
    });

    socket.on('peer:left', (data: { socketId: string; peers: PeerInfo[] }) => {
      setPeers(data.peers);
      closePeerConnection(data.socketId);
    });

    socket.on('peers:updated', (updatedPeers: PeerInfo[]) => {
      setPeers(updatedPeers);
    });

    socket.on('settings:synced', (nextSettings: RoomSettings) => {
      setSettings(nextSettings);
    });

    socket.on('telemetry:synced', (nextTelemetry: LiveTelemetry) => {
      if (roleRef.current !== 'baby') {
        setTelemetry(nextTelemetry);
      }
    });

    socket.on('log:added', (entry: ActivityLogEntry) => {
      setLogs((prev) => {
        if (prev.some((item) => item.id === entry.id)) return prev;
        return [entry, ...prev].slice(0, 120);
      });
    });

    socket.on('logs:cleared', () => {
      setLogs([]);
    });

    socket.on('alert:new', (alert: AlertEvent) => {
      setActiveAlert(alert);
      if (alertTimerRef.current) {
        window.clearTimeout(alertTimerRef.current);
      }
      alertTimerRef.current = window.setTimeout(() => {
        setActiveAlert(null);
      }, 6500);

      if (roleRef.current === 'parent') {
        fireParentAlertOutputs(alert.kind);
        showBrowserNotification(alert.title, alert.detail);
      }
    });

    // Perfect Negotiation signaling handlers
    socket.on(
      'webrtc:offer',
      async (data: { from: string; sdp: RTCSessionDescriptionInit }) => {
        if (!data?.from || !data?.sdp) return;
        const entry = ensurePeerConnection(data.from);
        const { pc } = entry;
        const myId = socket.id ?? '';
        const polite = myId < data.from;

        const offerCollision =
          entry.makingOffer || pc.signalingState !== 'stable';
        entry.ignoreOffer = !polite && offerCollision;
        if (entry.ignoreOffer) return;

        try {
          if (offerCollision && polite) {
            await pc.setLocalDescription({ type: 'rollback' });
          }
          await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('webrtc:answer', {
            to: data.from,
            sdp: pc.localDescription,
          });
        } catch {
          // ignore transient signaling race
        }
      },
    );

    socket.on(
      'webrtc:answer',
      async (data: { from: string; sdp: RTCSessionDescriptionInit }) => {
        if (!data?.from || !data?.sdp) return;
        const entry = pcsRef.current.get(data.from);
        if (!entry) return;
        try {
          if (entry.pc.signalingState === 'have-local-offer') {
            await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          }
        } catch {
          // ignore stale answer
        }
      },
    );

    socket.on(
      'webrtc:ice-candidate',
      async (data: { from: string; candidate: RTCIceCandidateInit }) => {
        if (!data?.from || !data?.candidate) return;
        const entry = pcsRef.current.get(data.from);
        if (!entry || entry.ignoreOffer) return;
        try {
          await entry.pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch {
          // ignore late candidate
        }
      },
    );

    return () => {
      if (alertTimerRef.current) {
        window.clearTimeout(alertTimerRef.current);
      }
      cancelParentFlashlight();
      stopAlertVibration();
      setNurseryWhiteNoise(false);
      closeAllPeerConnections();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [
    closeAllPeerConnections,
    closePeerConnection,
    ensurePeerConnection,
    fireParentAlertOutputs,
    recomputeLinkQuality,
  ]);

  // Keep Baby Station soothing white noise synced with room settings
  useEffect(() => {
    if (sessionStatus === 'active' && role === 'baby') {
      setNurseryWhiteNoise(settings.whiteNoise);
    } else {
      setNurseryWhiteNoise(false);
    }
  }, [role, sessionStatus, settings.whiteNoise]);

  const stopLocalMedia = useCallback(() => {
    if (localAudioTrackRef.current) {
      localAudioTrackRef.current.stop();
      localAudioTrackRef.current = null;
    }
    if (localVideoTrackRef.current) {
      localVideoTrackRef.current.stop();
      localVideoTrackRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    setLocalVideoStream(null);
    setParentVideoCallOn(false);
    setIsTalking(false);
    setContinuousTalk(false);
    setNurseryMicMuted(false);
  }, []);

  const startSession = useCallback(
    async (options: {
      roomCode: string;
      peerRole: PeerRole;
      name?: string;
      enableParentVideo?: boolean;
      preferredFacing?: 'environment' | 'user';
    }) => {
      const normalized = options.roomCode
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 12);
      if (normalized.length < 4) {
        setMediaError('Please enter a room code with at least 4 letters or numbers.');
        return false;
      }

      setMediaError(null);
      setSessionStatus('starting');
      unlockAlertAudio();
      stopLocalMedia();
      closeAllPeerConnections();

      roleRef.current = options.peerRole;
      roomIdRef.current = normalized;
      peerNameRef.current =
        options.name?.trim() ||
        (options.peerRole === 'baby' ? 'Baby Station' : 'Parent Smartphone');

      setRole(options.peerRole);
      setRoomId(normalized);

      const desiredFacing = options.preferredFacing ?? facingMode;

      try {
        if (options.peerRole === 'baby') {
          let stream: MediaStream;
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: {
                facingMode: { ideal: desiredFacing },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: {
                echoCancellation: true,
                noiseSuppression: false, // keep real nursery ambient sound accurate
                autoGainControl: false,
              },
            });
          } catch {
            // Fallback without facingMode constraint for desktop webcams
            stream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: true,
            });
          }

          localStreamRef.current = stream;
          localVideoTrackRef.current = stream.getVideoTracks()[0] ?? null;
          localAudioTrackRef.current = stream.getAudioTracks()[0] ?? null;
          setLocalVideoStream(stream);
        } else if (options.enableParentVideo) {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: 'user',
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          localStreamRef.current = stream;
          localVideoTrackRef.current = stream.getVideoTracks()[0] ?? null;
          const audioTrack = stream.getAudioTracks()[0] ?? null;
          if (audioTrack) {
            audioTrack.enabled = true; // active voice during 2-way video call
          }
          localAudioTrackRef.current = audioTrack;
          setLocalVideoStream(stream);
          setParentVideoCallOn(true);
          setIsTalking(true);
          setContinuousTalk(true);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.name === 'NotAllowedError'
              ? 'Camera or microphone permission was denied. Allow access in your browser settings and try again.'
              : err.name === 'NotFoundError'
                ? 'No camera or microphone was detected on this device.'
                : err.message
            : 'Unable to access camera or microphone.';
        setMediaError(msg);
        setSessionStatus('idle');
        return false;
      }

      sessionActiveRef.current = true;
      setSessionStatus('active');
      setLinkQuality('waiting');

      if (options.peerRole === 'parent' && flashlightEnabledRef.current && !options.enableParentVideo) {
        probeCameraFlashlight().then((mode) => {
          setFlashlightMode(mode);
        });
      }

      socketRef.current?.emit('room:join', {
        roomId: normalized,
        role: options.peerRole,
        name: peerNameRef.current,
        videoEnabled: Boolean(localVideoTrackRef.current),
      });

      return true;
    },
    [closeAllPeerConnections, facingMode, stopLocalMedia],
  );

  const endSession = useCallback(() => {
    sessionActiveRef.current = false;
    socketRef.current?.emit('room:leave');
    closeAllPeerConnections();
    stopLocalMedia();
    cancelParentFlashlight();
    stopAlertVibration();
    setScreenFlashActive(false);
    setNurseryWhiteNoise(false);
    setPeers([]);
    setActiveAlert(null);
    setLinkQuality('offline');
    setSessionStatus('idle');
  }, [closeAllPeerConnections, stopLocalMedia]);

  // Attach/replace outgoing audio track for Peer B two-way talk
  const ensureParentAudioTrack = useCallback(async (): Promise<MediaStreamTrack | null> => {
    if (localAudioTrackRef.current && localAudioTrackRef.current.readyState === 'live') {
      return localAudioTrackRef.current;
    }
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const track = micStream.getAudioTracks()[0] ?? null;
      if (!track) return null;
      localAudioTrackRef.current = track;

      for (const entry of pcsRef.current.values()) {
        if (entry.audioTransceiver) {
          await entry.audioTransceiver.sender.replaceTrack(track);
          if (entry.audioTransceiver.direction !== 'sendrecv') {
            entry.audioTransceiver.direction = 'sendrecv';
          }
        } else {
          entry.audioTransceiver = entry.pc.addTransceiver(track, {
            direction: 'sendrecv',
          });
        }
      }
      return track;
    } catch {
      setMediaError('Microphone access is needed to speak to the baby station.');
      return null;
    }
  }, []);

  const setTalkingActive = useCallback(
    async (talking: boolean) => {
      if (roleRef.current !== 'parent' || !sessionActiveRef.current) return;
      if (talking) {
        const track = await ensureParentAudioTrack();
        if (!track) return;
        track.enabled = true;
        setIsTalking(true);
        socketRef.current?.emit('talk:state', { talking: true });
      } else {
        if (localAudioTrackRef.current) {
          localAudioTrackRef.current.enabled = false;
        }
        setIsTalking(false);
        setContinuousTalk(false);
        socketRef.current?.emit('talk:state', { talking: false });
      }
    },
    [ensureParentAudioTrack],
  );

  const toggleContinuousTalk = useCallback(async () => {
    if (continuousTalk) {
      await setTalkingActive(false);
    } else {
      setContinuousTalk(true);
      await setTalkingActive(true);
    }
  }, [continuousTalk, setTalkingActive]);

  // Toggle Peer B's camera for full 2-Way Video Call over internet
  const toggleParentVideoCall = useCallback(async () => {
    if (roleRef.current !== 'parent' || !sessionActiveRef.current) return;

    if (parentVideoCallOn) {
      if (localVideoTrackRef.current) {
        localVideoTrackRef.current.stop();
        localVideoTrackRef.current = null;
      }
      for (const entry of pcsRef.current.values()) {
        if (entry.videoTransceiver) {
          await entry.videoTransceiver.sender.replaceTrack(null);
          entry.videoTransceiver.direction = 'recvonly';
        }
      }
      setLocalVideoStream(null);
      setParentVideoCallOn(false);
      socketRef.current?.emit('media:state', { videoEnabled: false });
      return;
    }

    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      });
      const vTrack = camStream.getVideoTracks()[0] ?? null;
      if (!vTrack) return;
      localVideoTrackRef.current = vTrack;
      setLocalVideoStream(new MediaStream([vTrack]));
      setParentVideoCallOn(true);

      for (const entry of pcsRef.current.values()) {
        if (entry.videoTransceiver) {
          await entry.videoTransceiver.sender.replaceTrack(vTrack);
          entry.videoTransceiver.direction = 'sendrecv';
        } else {
          entry.videoTransceiver = entry.pc.addTransceiver(vTrack, {
            direction: 'sendrecv',
          });
        }
      }
      socketRef.current?.emit('media:state', { videoEnabled: true });
    } catch {
      setMediaError('Camera access was blocked. Allow camera permission to start a 2-way video call.');
    }
  }, [parentVideoCallOn]);

  // Switch between front & rear smartphone cameras on Peer A without dropping peers
  const flipBabyCamera = useCallback(async () => {
    if (roleRef.current !== 'baby' || !sessionActiveRef.current) return;
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    try {
      const newCamStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: nextFacing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      const newVideoTrack = newCamStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      const oldVideoTrack = localVideoTrackRef.current;
      localVideoTrackRef.current = newVideoTrack;

      const combined = new MediaStream();
      combined.addTrack(newVideoTrack);
      if (localAudioTrackRef.current) {
        combined.addTrack(localAudioTrackRef.current);
      }
      localStreamRef.current = combined;
      setLocalVideoStream(combined);
      setFacingMode(nextFacing);

      for (const entry of pcsRef.current.values()) {
        if (entry.videoTransceiver) {
          await entry.videoTransceiver.sender.replaceTrack(newVideoTrack);
        }
      }
      oldVideoTrack?.stop();
    } catch {
      setMediaError('Could not switch camera on this device.');
    }
  }, [facingMode]);

  const toggleNurseryMic = useCallback(() => {
    if (roleRef.current !== 'baby' || !localAudioTrackRef.current) return;
    const nextMuted = !nurseryMicMuted;
    localAudioTrackRef.current.enabled = !nextMuted;
    setNurseryMicMuted(nextMuted);
  }, [nurseryMicMuted]);

  const updateSettings = useCallback((patch: Partial<RoomSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    if (sessionActiveRef.current) {
      socketRef.current?.emit('settings:update', patch);
    }
  }, []);

  const reportTelemetry = useCallback((next: LiveTelemetry) => {
    setTelemetry(next);
    const now = Date.now();
    // Throttle network emit to ~4Hz to save smartphone battery & bandwidth
    if (sessionActiveRef.current && roleRef.current === 'baby' && now - lastTelemetryEmitRef.current >= 240) {
      lastTelemetryEmitRef.current = now;
      socketRef.current?.emit('telemetry:update', next);
    }
  }, []);

  const reportAlert = useCallback(
    (alert: AlertEvent) => {
      if (!sessionActiveRef.current || roleRef.current !== 'baby') return;
      socketRef.current?.emit('alert:trigger', alert);
    },
    [],
  );

  const clearLogs = useCallback(() => {
    setLogs([]);
    if (sessionActiveRef.current) {
      socketRef.current?.emit('logs:clear');
    }
  }, []);

  const dismissAlert = useCallback(() => {
    setActiveAlert(null);
    cancelParentFlashlight();
    stopAlertVibration();
    setScreenFlashActive(false);
  }, []);

  const toggleFlashlight = useCallback(async () => {
    unlockAlertAudio();
    const next = !flashlightEnabledRef.current;
    setFlashlightEnabled(next);
    if (!next) {
      cancelParentFlashlight();
      setScreenFlashActive(false);
      return;
    }
    const mode = await probeCameraFlashlight();
    setFlashlightMode(mode);
  }, []);

  const testParentAlert = useCallback(() => {
    unlockAlertAudio();
    const now = Date.now();
    const sample: AlertEvent = {
      id: `test_${now}`,
      kind: 'sound',
      title: 'Alert test active',
      detail: 'Testing loud tone, vibration & flashlight beam',
      level: 78,
      timestamp: now,
    };
    setActiveAlert(sample);
    if (alertTimerRef.current) {
      window.clearTimeout(alertTimerRef.current);
    }
    alertTimerRef.current = window.setTimeout(() => {
      setActiveAlert(null);
    }, 4500);
    fireParentAlertOutputs('sound');
  }, [fireParentAlertOutputs]);

  return {
    sessionStatus,
    role,
    setRole,
    roomId,
    setRoomId,
    socketConnected,
    mySocketId,
    peers,
    settings,
    logs,
    telemetry,
    activeAlert,
    mediaError,
    setMediaError,
    linkQuality,
    localVideoStream,
    remoteStreams,
    facingMode,
    nurseryMicMuted,
    isTalking,
    continuousTalk,
    parentVideoCallOn,
    speakerMuted,
    setSpeakerMuted,
    chimeEnabled,
    setChimeEnabled,
    vibrateEnabled,
    setVibrateEnabled,
    flashlightEnabled,
    flashlightMode,
    screenFlashActive,
    toggleFlashlight,
    testParentAlert,
    startSession,
    endSession,
    setTalkingActive,
    toggleContinuousTalk,
    toggleParentVideoCall,
    flipBabyCamera,
    toggleNurseryMic,
    updateSettings,
    reportTelemetry,
    reportAlert,
    clearLogs,
    dismissAlert,
  };
}
