import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { LiveTelemetry, MotionBox, RoomSettings } from '../types/monitor';

interface UseNurseryDetectorsParams {
  active: boolean; // true only on Peer A (Baby Station) while streaming
  videoRef: RefObject<HTMLVideoElement | null>;
  stream: MediaStream | null;
  settings: RoomSettings;
  onTelemetry: (telemetry: LiveTelemetry) => void;
  onAlert: (alert: {
    id: string;
    kind: 'motion' | 'sound';
    title: string;
    detail: string;
    level: number;
    timestamp: number;
  }) => void;
}

const CANVAS_W = 160;
const CANVAS_H = 120;
const ALERT_COOLDOWN_MS = 4500;

/**
 * Runs genuine, low-overhead frame-differencing motion detection on the nursery camera
 * and Web Audio AnalyserNode RMS sound detection on the nursery microphone.
 */
export function useNurseryDetectors({
  active,
  videoRef,
  stream,
  settings,
  onTelemetry,
  onAlert,
}: UseNurseryDetectorsParams) {
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const onTelemetryRef = useRef(onTelemetry);
  onTelemetryRef.current = onTelemetry;

  const onAlertRef = useRef(onAlert);
  onAlertRef.current = onAlert;

  useEffect(() => {
    if (!active || !stream) return;

    const canvas = document.createElement('canvas');
    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    let prevLuma: Uint8ClampedArray | null = null;
    let lastMotionAlertAt = 0;
    let lastSoundAlertAt = 0;

    // Web Audio AnalyserNode for real-time microphone noise level
    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let audioData: Uint8Array<ArrayBuffer> | null = null;

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length > 0) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.45;
        source.connect(analyser);
        audioData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      } catch {
        analyser = null;
      }
    }

    const tick = () => {
      const cfg = settingsRef.current;
      const now = Date.now();

      // 1. Real Audio Level Detection
      let audioLevel = 0;
      let audioDb = 26;
      const micEnabled = stream.getAudioTracks().some((t) => t.enabled && t.readyState === 'live');

      if (analyser && audioData && micEnabled) {
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        analyser.getByteTimeDomainData(audioData);
        let sumSq = 0;
        for (let i = 0; i < audioData.length; i++) {
          const norm = (audioData[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / audioData.length);
        // Map RMS (0..0.45) smoothly into 0..100 scale and realistic ~26..92 dB nursery scale
        audioLevel = Math.min(100, Math.round(rms * 280));
        audioDb = Math.min(96, Math.max(26, Math.round(26 + Math.log10(1 + rms * 55) * 38)));

        // Higher sensitivity => lower threshold to trigger alert
        const soundThreshold = Math.max(8, Math.round(92 - cfg.audioSensitivity * 0.84));
        if (
          cfg.audioEnabled &&
          audioLevel >= soundThreshold &&
          now - lastSoundAlertAt > ALERT_COOLDOWN_MS
        ) {
          lastSoundAlertAt = now;
          const isLoud = audioDb >= 62;
          onAlertRef.current({
            id: `sound_${now}_${Math.random().toString(36).slice(2, 6)}`,
            kind: 'sound',
            title: isLoud ? 'Loud noise or crying' : 'Nursery sound detected',
            detail: `Audio peaked at ${audioDb} dB (${audioLevel}% level)`,
            level: audioDb,
            timestamp: now,
          });
        }
      }

      // 2. Real Camera Frame-Differencing Motion Detection
      let motionLevel = 0;
      let motionBox: MotionBox | null = null;
      const videoEl = videoRef.current;

      if (ctx && videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
        ctx.drawImage(videoEl, 0, 0, CANVAS_W, CANVAS_H);
        const frame = ctx.getImageData(0, 0, CANVAS_W, CANVAS_H).data;
        const currLuma = new Uint8ClampedArray(CANVAS_W * CANVAS_H);

        for (let i = 0, p = 0; i < frame.length; i += 4, p++) {
          // Fast luminance approximation
          currLuma[p] = (frame[i] * 77 + frame[i + 1] * 150 + frame[i + 2] * 29) >> 8;
        }

        if (prevLuma) {
          // Higher motion sensitivity => smaller pixel luminance diff counts as motion
          const pixelDiffThreshold = Math.max(12, Math.round(46 - cfg.motionSensitivity * 0.34));
          let changedPixels = 0;
          let minX = CANVAS_W;
          let minY = CANVAS_H;
          let maxX = 0;
          let maxY = 0;

          // Sample every 2nd pixel for ultra-low battery consumption
          for (let y = 0; y < CANVAS_H; y += 2) {
            const rowOffset = y * CANVAS_W;
            for (let x = 0; x < CANVAS_W; x += 2) {
              const idx = rowOffset + x;
              const diff = Math.abs(currLuma[idx] - prevLuma[idx]);
              if (diff > pixelDiffThreshold) {
                changedPixels++;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }

          const totalSampled = (CANVAS_W / 2) * (CANVAS_H / 2);
          const pctChanged = (changedPixels / totalSampled) * 100;
          // Scale up small crib movements so 0-100 meter reads intuitively
          motionLevel = Math.min(100, Math.round(pctChanged * 3.8));

          if (motionLevel >= 8 && maxX > minX && maxY > minY) {
            motionBox = {
              x: Math.max(0, minX / CANVAS_W),
              y: Math.max(0, minY / CANVAS_H),
              w: Math.min(1, (maxX - minX) / CANVAS_W),
              h: Math.min(1, (maxY - minY) / CANVAS_H),
            };
          }

          const motionTriggerThreshold = Math.max(6, Math.round(72 - cfg.motionSensitivity * 0.66));
          if (
            cfg.motionEnabled &&
            motionLevel >= motionTriggerThreshold &&
            now - lastMotionAlertAt > ALERT_COOLDOWN_MS
          ) {
            lastMotionAlertAt = now;
            onAlertRef.current({
              id: `motion_${now}_${Math.random().toString(36).slice(2, 6)}`,
              kind: 'motion',
              title: motionLevel > 45 ? 'Active movement detected' : 'Subtle movement detected',
              detail: `Motion intensity reached ${motionLevel}%`,
              level: motionLevel,
              timestamp: now,
            });
          }
        }

        prevLuma = currLuma;
      }

      onTelemetryRef.current({
        motionLevel,
        audioLevel,
        audioDb,
        motionBox,
        updatedAt: now,
      });
    };

    const intervalId = window.setInterval(tick, 220);

    return () => {
      window.clearInterval(intervalId);
      if (audioCtx) {
        audioCtx.close().catch(() => {});
      }
    };
  }, [active, stream, videoRef]);
}
