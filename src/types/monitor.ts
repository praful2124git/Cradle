export type PeerRole = 'baby' | 'parent';

export interface RoomSettings {
  motionEnabled: boolean;
  audioEnabled: boolean;
  motionSensitivity: number; // 0-100 (higher = more sensitive)
  audioSensitivity: number; // 0-100 (higher = more sensitive)
  nightVision: boolean;
  whiteNoise: boolean;
}

export type ActivityLogType = 'motion' | 'sound' | 'talk' | 'call' | 'system';

export interface ActivityLogEntry {
  id: string;
  type: ActivityLogType;
  title: string;
  detail: string;
  level?: number;
  timestamp: number;
  actorRole?: PeerRole;
}

export interface PeerInfo {
  socketId: string;
  role: PeerRole;
  name: string;
  joinedAt: number;
  videoEnabled: boolean;
  talking: boolean;
}

export interface MotionBox {
  x: number; // 0..1 normalized
  y: number;
  w: number;
  h: number;
}

export interface LiveTelemetry {
  motionLevel: number; // 0-100
  audioLevel: number; // 0-100
  audioDb: number; // ~25-95 dB
  motionBox: MotionBox | null;
  updatedAt: number;
}

export interface RoomStateSnapshot {
  roomId: string;
  peers: PeerInfo[];
  settings: RoomSettings;
  logs: ActivityLogEntry[];
  telemetry: LiveTelemetry;
}

export interface AlertEvent {
  id: string;
  kind: 'motion' | 'sound';
  title: string;
  detail: string;
  level: number;
  timestamp: number;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  motionEnabled: true,
  audioEnabled: true,
  motionSensitivity: 62,
  audioSensitivity: 58,
  nightVision: false,
  whiteNoise: false,
};

export const DEFAULT_TELEMETRY: LiveTelemetry = {
  motionLevel: 0,
  audioLevel: 0,
  audioDb: 28,
  motionBox: null,
  updatedAt: 0,
};
