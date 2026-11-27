import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server as SocketIOServer } from 'socket.io';
import type { Socket } from 'socket.io';
import { createServer as createViteServer } from 'vite';

type PeerRole = 'baby' | 'parent';
type ActivityLogType = 'motion' | 'sound' | 'talk' | 'call' | 'system';

interface RoomSettings {
  motionEnabled: boolean;
  audioEnabled: boolean;
  motionSensitivity: number;
  audioSensitivity: number;
  nightVision: boolean;
  whiteNoise: boolean;
}

interface ActivityLogEntry {
  id: string;
  type: ActivityLogType;
  title: string;
  detail: string;
  level?: number;
  timestamp: number;
  actorRole?: PeerRole;
}

interface PeerInfo {
  socketId: string;
  role: PeerRole;
  name: string;
  joinedAt: number;
  videoEnabled: boolean;
  talking: boolean;
}

interface MotionBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface LiveTelemetry {
  motionLevel: number;
  audioLevel: number;
  audioDb: number;
  motionBox: MotionBox | null;
  updatedAt: number;
}

interface RoomState {
  roomId: string;
  peers: Map<string, PeerInfo>;
  settings: RoomSettings;
  logs: ActivityLogEntry[];
  telemetry: LiveTelemetry;
  lastActiveAt: number;
}

const MAX_LOGS_PER_ROOM = 120;
const ROOM_TTL_MS = 30 * 60 * 1000;

const rooms = new Map<string, RoomState>();

function sanitizeRoomId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 12);
}

function sanitizeName(raw: unknown, role: PeerRole): string {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim().slice(0, 32);
  }
  return role === 'baby' ? 'Baby Station' : 'Parent Viewer';
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || Number.isNaN(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function createRoom(roomId: string): RoomState {
  const room: RoomState = {
    roomId,
    peers: new Map(),
    settings: {
      motionEnabled: true,
      audioEnabled: true,
      motionSensitivity: 62,
      audioSensitivity: 58,
      nightVision: false,
      whiteNoise: false,
    },
    logs: [],
    telemetry: {
      motionLevel: 0,
      audioLevel: 0,
      audioDb: 28,
      motionBox: null,
      updatedAt: Date.now(),
    },
    lastActiveAt: Date.now(),
  };
  rooms.set(roomId, room);
  return room;
}

function getOrCreateRoom(roomId: string): RoomState {
  const existing = rooms.get(roomId);
  if (existing) {
    existing.lastActiveAt = Date.now();
    return existing;
  }
  return createRoom(roomId);
}

function serializeRoom(room: RoomState) {
  return {
    roomId: room.roomId,
    peers: Array.from(room.peers.values()),
    settings: { ...room.settings },
    logs: [...room.logs],
    telemetry: { ...room.telemetry },
  };
}

function appendLog(room: RoomState, entry: ActivityLogEntry): boolean {
  if (room.logs.some((item) => item.id === entry.id)) {
    return false;
  }
  room.logs.unshift(entry);
  if (room.logs.length > MAX_LOGS_PER_ROOM) {
    room.logs.length = MAX_LOGS_PER_ROOM;
  }
  return true;
}

function makeServerId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// Periodically prune empty stale rooms
setInterval(() => {
  const now = Date.now();
  for (const [roomId, room] of rooms.entries()) {
    if (room.peers.size === 0 && now - room.lastActiveAt > ROOM_TTL_MS) {
      rooms.delete(roomId);
    }
  }
}, 5 * 60 * 1000);

async function startServer() {
  const app = express();
  app.use(express.json());

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
    transports: ['websocket', 'polling'],
  });

  // Health & lightweight room status API
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, activeRooms: rooms.size });
  });

  app.get('/api/rooms/:roomId', (req, res) => {
    const roomId = sanitizeRoomId(req.params.roomId);
    if (!roomId) {
      res.status(400).json({ error: 'Invalid room code' });
      return;
    }
    const room = rooms.get(roomId);
    if (!room) {
      res.json({ exists: false, babyOnline: false, peerCount: 0 });
      return;
    }
    const peers = Array.from(room.peers.values());
    res.json({
      exists: true,
      babyOnline: peers.some((p) => p.role === 'baby'),
      peerCount: peers.length,
    });
  });

  io.on('connection', (socket: Socket) => {
    let currentRoomId: string | null = null;

    const leaveCurrentRoom = () => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      const oldRoomId = currentRoomId;
      currentRoomId = null;

      socket.leave(oldRoomId);
      if (!room) return;

      const peer = room.peers.get(socket.id);
      if (!peer) return;

      room.peers.delete(socket.id);
      room.lastActiveAt = Date.now();

      const leaveLog: ActivityLogEntry = {
        id: makeServerId('leave'),
        type: 'call',
        title: peer.role === 'baby' ? 'Baby Station disconnected' : 'Parent Viewer left',
        detail: `${peer.name} left room ${oldRoomId}`,
        timestamp: Date.now(),
        actorRole: peer.role,
      };
      appendLog(room, leaveLog);

      io.to(oldRoomId).emit('peer:left', {
        socketId: socket.id,
        role: peer.role,
        peers: Array.from(room.peers.values()),
      });
      io.to(oldRoomId).emit('log:added', leaveLog);
    };

    socket.on(
      'room:join',
      (payload: { roomId?: string; role?: PeerRole; name?: string; videoEnabled?: boolean }) => {
        const roomId = sanitizeRoomId(payload?.roomId);
        const role: PeerRole = payload?.role === 'baby' ? 'baby' : 'parent';
        if (!roomId || roomId.length < 4) {
          socket.emit('room:error', { message: 'Room code must be at least 4 characters.' });
          return;
        }

        if (currentRoomId && currentRoomId !== roomId) {
          leaveCurrentRoom();
        }

        const room = getOrCreateRoom(roomId);
        currentRoomId = roomId;
        socket.join(roomId);

        const peer: PeerInfo = {
          socketId: socket.id,
          role,
          name: sanitizeName(payload?.name, role),
          joinedAt: Date.now(),
          videoEnabled: Boolean(payload?.videoEnabled ?? role === 'baby'),
          talking: false,
        };

        room.peers.set(socket.id, peer);
        room.lastActiveAt = Date.now();

        const joinLog: ActivityLogEntry = {
          id: makeServerId('join'),
          type: 'call',
          title: role === 'baby' ? 'Baby Station online' : 'Parent Viewer connected',
          detail: `${peer.name} joined room ${roomId}`,
          timestamp: Date.now(),
          actorRole: role,
        };
        appendLog(room, joinLog);

        // Send full authoritative room state to the joining peer
        socket.emit('room:state', serializeRoom(room));

        // Notify other peers in room so they can initiate WebRTC & update presence
        socket.to(roomId).emit('peer:joined', {
          peer,
          peers: Array.from(room.peers.values()),
        });
        socket.to(roomId).emit('log:added', joinLog);
      },
    );

    socket.on('room:leave', () => {
      leaveCurrentRoom();
    });

    // WebRTC targeted signaling relay (supports 1-to-many parents + 2-way calls)
    socket.on(
      'webrtc:offer',
      (payload: { to?: string; sdp?: unknown }) => {
        if (!currentRoomId || typeof payload?.to !== 'string' || !payload?.sdp) return;
        const room = rooms.get(currentRoomId);
        if (!room || !room.peers.has(payload.to)) return;
        io.to(payload.to).emit('webrtc:offer', {
          from: socket.id,
          sdp: payload.sdp,
        });
      },
    );

    socket.on(
      'webrtc:answer',
      (payload: { to?: string; sdp?: unknown }) => {
        if (!currentRoomId || typeof payload?.to !== 'string' || !payload?.sdp) return;
        const room = rooms.get(currentRoomId);
        if (!room || !room.peers.has(payload.to)) return;
        io.to(payload.to).emit('webrtc:answer', {
          from: socket.id,
          sdp: payload.sdp,
        });
      },
    );

    socket.on(
      'webrtc:ice-candidate',
      (payload: { to?: string; candidate?: unknown }) => {
        if (!currentRoomId || typeof payload?.to !== 'string' || !payload?.candidate) return;
        const room = rooms.get(currentRoomId);
        if (!room || !room.peers.has(payload.to)) return;
        io.to(payload.to).emit('webrtc:ice-candidate', {
          from: socket.id,
          candidate: payload.candidate,
        });
      },
    );

    // Real-time telemetry updates from Peer A (motion %, audio dB, motion bounding box)
    socket.on(
      'telemetry:update',
      (payload: {
        motionLevel?: number;
        audioLevel?: number;
        audioDb?: number;
        motionBox?: MotionBox | null;
      }) => {
        if (!currentRoomId) return;
        const room = rooms.get(currentRoomId);
        if (!room) return;
        const peer = room.peers.get(socket.id);
        if (!peer || peer.role !== 'baby') return;

        let validBox: MotionBox | null = null;
        if (
          payload?.motionBox &&
          typeof payload.motionBox.x === 'number' &&
          typeof payload.motionBox.y === 'number' &&
          typeof payload.motionBox.w === 'number' &&
          typeof payload.motionBox.h === 'number'
        ) {
          validBox = {
            x: Math.max(0, Math.min(1, payload.motionBox.x)),
            y: Math.max(0, Math.min(1, payload.motionBox.y)),
            w: Math.max(0, Math.min(1, payload.motionBox.w)),
            h: Math.max(0, Math.min(1, payload.motionBox.h)),
          };
        }

        room.telemetry = {
          motionLevel: clampNumber(payload?.motionLevel, 0, 100, 0),
          audioLevel: clampNumber(payload?.audioLevel, 0, 100, 0),
          audioDb: clampNumber(payload?.audioDb, 20, 110, 28),
          motionBox: validBox,
          updatedAt: Date.now(),
        };

        socket.to(currentRoomId).emit('telemetry:synced', room.telemetry);
      },
    );

    // Real-time motion / noise alert triggered by Baby Station detector
    socket.on(
      'alert:trigger',
      (payload: {
        id?: string;
        kind?: 'motion' | 'sound';
        title?: string;
        detail?: string;
        level?: number;
        timestamp?: number;
      }) => {
        if (!currentRoomId) return;
        const room = rooms.get(currentRoomId);
        if (!room) return;
        const peer = room.peers.get(socket.id);
        if (!peer || peer.role !== 'baby') return;

        const kind = payload?.kind === 'motion' ? 'motion' : 'sound';
        const id =
          typeof payload?.id === 'string' && payload.id.length > 0
            ? payload.id.slice(0, 64)
            : makeServerId(kind);
        const level = clampNumber(payload?.level, 0, 110, 50);
        const timestamp =
          typeof payload?.timestamp === 'number' ? payload.timestamp : Date.now();
        const title =
          typeof payload?.title === 'string' && payload.title.trim()
            ? payload.title.trim().slice(0, 60)
            : kind === 'motion'
              ? 'Movement detected'
              : 'Sound detected';
        const detail =
          typeof payload?.detail === 'string' && payload.detail.trim()
            ? payload.detail.trim().slice(0, 120)
            : kind === 'motion'
              ? `Motion activity at ${level}%`
              : `Nursery noise peaked at ${level} dB`;

        const entry: ActivityLogEntry = {
          id,
          type: kind,
          title,
          detail,
          level,
          timestamp,
          actorRole: 'baby',
        };

        if (!appendLog(room, entry)) {
          return;
        }

        io.to(currentRoomId).emit('alert:new', {
          id,
          kind,
          title,
          detail,
          level,
          timestamp,
        });
        io.to(currentRoomId).emit('log:added', entry);
      },
    );

    // Real-time synced settings (Motion, Audio, Sensitivity, Night Vision, White Noise)
    socket.on('settings:update', (patch: Partial<RoomSettings>) => {
      if (!currentRoomId || !patch || typeof patch !== 'object') return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      const peer = room.peers.get(socket.id);
      if (!peer) return;

      const prev = { ...room.settings };
      const next: RoomSettings = {
        motionEnabled:
          typeof patch.motionEnabled === 'boolean' ? patch.motionEnabled : prev.motionEnabled,
        audioEnabled:
          typeof patch.audioEnabled === 'boolean' ? patch.audioEnabled : prev.audioEnabled,
        motionSensitivity:
          typeof patch.motionSensitivity === 'number'
            ? clampNumber(patch.motionSensitivity, 5, 95, prev.motionSensitivity)
            : prev.motionSensitivity,
        audioSensitivity:
          typeof patch.audioSensitivity === 'number'
            ? clampNumber(patch.audioSensitivity, 5, 95, prev.audioSensitivity)
            : prev.audioSensitivity,
        nightVision:
          typeof patch.nightVision === 'boolean' ? patch.nightVision : prev.nightVision,
        whiteNoise:
          typeof patch.whiteNoise === 'boolean' ? patch.whiteNoise : prev.whiteNoise,
      };

      room.settings = next;
      room.lastActiveAt = Date.now();

      io.to(currentRoomId).emit('settings:synced', next);

      // Log meaningful toggle transitions (avoid flooding logs during slider drags)
      const changes: string[] = [];
      if (next.motionEnabled !== prev.motionEnabled) {
        changes.push(`Motion detection ${next.motionEnabled ? 'enabled' : 'paused'}`);
      }
      if (next.audioEnabled !== prev.audioEnabled) {
        changes.push(`Sound alerts ${next.audioEnabled ? 'enabled' : 'paused'}`);
      }
      if (next.whiteNoise !== prev.whiteNoise) {
        changes.push(`Nursery white noise ${next.whiteNoise ? 'started' : 'stopped'}`);
      }

      if (changes.length > 0) {
        const entry: ActivityLogEntry = {
          id: makeServerId('cfg'),
          type: 'system',
          title: changes[0],
          detail: `Updated by ${peer.name}`,
          timestamp: Date.now(),
          actorRole: peer.role,
        };
        if (appendLog(room, entry)) {
          io.to(currentRoomId).emit('log:added', entry);
        }
      }
    });

    // Two-way talk state (Peer B speaking into Peer A)
    socket.on('talk:state', (payload: { talking?: boolean }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      const peer = room.peers.get(socket.id);
      if (!peer) return;

      const talking = Boolean(payload?.talking);
      if (peer.talking === talking) return;
      peer.talking = talking;

      io.to(currentRoomId).emit('peers:updated', Array.from(room.peers.values()));

      if (talking) {
        const entry: ActivityLogEntry = {
          id: makeServerId('talk'),
          type: 'talk',
          title: 'Two-way talk active',
          detail: `${peer.name} spoke to the nursery`,
          timestamp: Date.now(),
          actorRole: peer.role,
        };
        if (appendLog(room, entry)) {
          io.to(currentRoomId).emit('log:added', entry);
        }
      }
    });

    // Camera / 2-way video call toggle state
    socket.on('media:state', (payload: { videoEnabled?: boolean }) => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      const peer = room.peers.get(socket.id);
      if (!peer) return;

      const videoEnabled = Boolean(payload?.videoEnabled);
      if (peer.videoEnabled === videoEnabled) return;
      peer.videoEnabled = videoEnabled;

      io.to(currentRoomId).emit('peers:updated', Array.from(room.peers.values()));
    });

    // Clear history logs
    socket.on('logs:clear', () => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      room.logs = [];
      io.to(currentRoomId).emit('logs:cleared');
    });

    socket.on('disconnect', () => {
      leaveCurrentRoom();
    });
  });

  // Vite dev middleware or production static build
  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Serve @vite/client with working CSS/hot-context helpers but no unreachable HMR WebSocket
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const [pathname, rest] = url.split('?');
  const [search, hash] = (rest || '').split('#');
  return pathname + '?' + queryToInject + (search ? '&' + search : '') + (hash ? '#' + hash : '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Cradle server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Cradle server:', err);
  process.exit(1);
});
