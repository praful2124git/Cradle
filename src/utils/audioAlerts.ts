// Pure Web Audio API, Vibration API, and Camera Torch/Flashlight utilities for Cradle

let sharedAudioCtx: AudioContext | null = null;
let noiseSource: AudioBufferSourceNode | null = null;
let noiseGain: GainNode | null = null;
let activeBeamRunId = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Unlocks Web Audio on explicit user gesture so loud alerts play reliably on mobile browsers.
 */
export function unlockAlertAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
}

/**
 * Plays a high-volume, attention-grabbing multi-harmonic alert tone on the Parent device.
 * Uses a DynamicsCompressor and presence-boosted harmonics (2-3 kHz) to cut through ambient noise
 * cleanly at maximum smartphone speaker output without digital clipping.
 */
export function playAlertChime(kind: 'motion' | 'sound'): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-10, now);
  compressor.knee.setValueAtTime(12, now);
  compressor.ratio.setValueAtTime(8, now);
  compressor.attack.setValueAtTime(0.003, now);
  compressor.release.setValueAtTime(0.15, now);

  const presenceBoost = ctx.createBiquadFilter();
  presenceBoost.type = 'peaking';
  presenceBoost.frequency.setValueAtTime(2400, now);
  presenceBoost.Q.setValueAtTime(1.2, now);
  presenceBoost.gain.setValueAtTime(6, now);

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.95, now);

  presenceBoost.connect(compressor);
  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  // Urgent multi-pulse patterns tuned for high phone speaker audibility
  const pulses =
    kind === 'sound'
      ? [
          { start: 0.0, dur: 0.2, freq: 880, overtone: 1760 },
          { start: 0.22, dur: 0.22, freq: 1174.66, overtone: 2349.32 },
          { start: 0.52, dur: 0.2, freq: 880, overtone: 1760 },
          { start: 0.74, dur: 0.22, freq: 1318.51, overtone: 2637.02 },
          { start: 1.04, dur: 0.22, freq: 1046.5, overtone: 2093.0 },
          { start: 1.28, dur: 0.28, freq: 1396.91, overtone: 2793.83 },
        ]
      : [
          { start: 0.0, dur: 0.18, freq: 783.99, overtone: 1567.98 },
          { start: 0.2, dur: 0.22, freq: 1046.5, overtone: 2093.0 },
          { start: 0.5, dur: 0.18, freq: 783.99, overtone: 1567.98 },
          { start: 0.7, dur: 0.26, freq: 1174.66, overtone: 2349.32 },
        ];

  for (const p of pulses) {
    const t0 = now + p.start;
    const t1 = t0 + p.dur;

    const oscMain = ctx.createOscillator();
    const oscHarm = ctx.createOscillator();
    const env = ctx.createGain();

    oscMain.type = 'sawtooth';
    oscMain.frequency.setValueAtTime(p.freq, t0);

    oscHarm.type = 'triangle';
    oscHarm.frequency.setValueAtTime(p.overtone, t0);

    const mainMix = ctx.createGain();
    mainMix.gain.setValueAtTime(0.65, t0);
    const harmMix = ctx.createGain();
    harmMix.gain.setValueAtTime(0.45, t0);

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(0.9, t0 + 0.015);
    env.gain.setValueAtTime(0.82, Math.max(t0 + 0.02, t1 - 0.04));
    env.gain.exponentialRampToValueAtTime(0.0001, t1);

    oscMain.connect(mainMix);
    oscHarm.connect(harmMix);
    mainMix.connect(env);
    harmMix.connect(env);
    env.connect(presenceBoost);

    oscMain.start(t0);
    oscHarm.start(t0);
    oscMain.stop(t1 + 0.02);
    oscHarm.stop(t1 + 0.02);
  }
}

/**
 * Triggers strong smartphone vibration patterns via the Web Vibration API.
 */
export function triggerAlertVibration(kind: 'motion' | 'sound'): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return false;
  }
  try {
    const pattern =
      kind === 'sound'
        ? [380, 120, 380, 120, 520, 120, 380]
        : [260, 110, 300, 110, 260];
    return navigator.vibrate(pattern);
  } catch {
    return false;
  }
}

export function stopAlertVibration(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {
      // ignore
    }
  }
}

type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };
type TorchConstraintSet = MediaTrackConstraintSet & { torch?: boolean };

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * Checks if the parent device camera exposes hardware LED torch/flashlight control
 * (requests rear camera permission during a user gesture and releases immediately).
 */
export async function probeCameraFlashlight(): Promise<'hardware' | 'screen'> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return 'screen';
  }

  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    const track = stream.getVideoTracks()[0];
    if (!track) return 'screen';
    const caps =
      typeof track.getCapabilities === 'function'
        ? (track.getCapabilities() as TorchCapabilities)
        : null;
    if (caps && caps.torch) {
      return 'hardware';
    }
    return 'screen';
  } catch {
    return 'screen';
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
  }
}

/**
 * Beams/strobes the rear camera LED flashlight on the parent smartphone during an alert.
 * Always drives an optional screen-flash callback in sync when hardware torch is unavailable
 * (or alongside hardware torch as a subtle pulse) and cleanly releases the camera track afterward.
 */
export async function beamParentFlashlight(
  kind: 'motion' | 'sound',
  onPulseChange?: (lit: boolean, isHardware: boolean) => void,
): Promise<'hardware' | 'screen'> {
  const runId = ++activeBeamRunId;
  const pulseCount = kind === 'sound' ? 4 : 3;
  const onMs = kind === 'sound' ? 280 : 240;
  const offMs = 150;

  let stream: MediaStream | null = null;
  let track: MediaStreamTrack | null = null;
  let hasHardwareTorch = false;

  if (
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  ) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      track = stream.getVideoTracks()[0] ?? null;
      if (track && typeof track.getCapabilities === 'function') {
        const caps = track.getCapabilities() as TorchCapabilities;
        hasHardwareTorch = Boolean(caps?.torch);
      }
    } catch {
      hasHardwareTorch = false;
    }
  }

  try {
    for (let i = 0; i < pulseCount; i++) {
      if (activeBeamRunId !== runId) break;

      if (hasHardwareTorch && track) {
        try {
          await track.applyConstraints({
            advanced: [{ torch: true } as TorchConstraintSet],
          });
        } catch {
          hasHardwareTorch = false;
        }
      }
      onPulseChange?.(true, hasHardwareTorch);
      await waitMs(onMs);

      if (hasHardwareTorch && track) {
        try {
          await track.applyConstraints({
            advanced: [{ torch: false } as TorchConstraintSet],
          });
        } catch {
          // ignore
        }
      }
      onPulseChange?.(false, hasHardwareTorch);

      if (i < pulseCount - 1) {
        await waitMs(offMs);
      }
    }
  } finally {
    if (hasHardwareTorch && track) {
      try {
        await track.applyConstraints({
          advanced: [{ torch: false } as TorchConstraintSet],
        });
      } catch {
        // ignore
      }
    }
    onPulseChange?.(false, hasHardwareTorch);
    stream?.getTracks().forEach((t) => t.stop());
  }

  return hasHardwareTorch ? 'hardware' : 'screen';
}

export function cancelParentFlashlight(): void {
  activeBeamRunId++;
}

/**
 * Starts or stops gentle pink-filtered soothing white noise on the Baby Station speaker.
 */
export function setNurseryWhiteNoise(enabled: boolean): void {
  if (!enabled) {
    if (noiseGain && sharedAudioCtx) {
      const now = sharedAudioCtx.currentTime;
      noiseGain.gain.cancelScheduledValues(now);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
      const srcToStop = noiseSource;
      setTimeout(() => {
        try {
          srcToStop?.stop();
          srcToStop?.disconnect();
        } catch {
          // ignore already stopped
        }
      }, 380);
    }
    noiseSource = null;
    noiseGain = null;
    return;
  }

  if (noiseSource) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const bufferSize = ctx.sampleRate * 4;
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const output = buffer.getChannelData(0);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;

  for (let i = 0; i < bufferSize; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    output[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.05;
    b6 = white * 0.115926;
  }

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 650;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.28, ctx.currentTime + 0.8);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  source.start();

  noiseSource = source;
  noiseGain = gain;
}

/**
 * Requests browser Notification permission on explicit user interaction.
 */
export async function requestBrowserNotifications(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

/**
 * Fires a real OS/browser notification if permission was granted.
 */
export function showBrowserNotification(title: string, body: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
      body,
      tag: 'cradle-alert',
      silent: false,
      renotify: true,
      vibrate: [350, 120, 350, 120, 500],
    };
    new Notification(title, options);
  } catch {
    // Ignore in environments restricting Notification constructor
  }
}
