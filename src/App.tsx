/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { TopBar } from './components/TopBar';
import { MonitorStage } from './components/MonitorStage';
import { ControlDeck } from './components/ControlDeck';
import { PairModal } from './components/PairModal';
import { generateRoomCode, useBabyMonitor } from './hooks/useBabyMonitor';
import { useNurseryDetectors } from './hooks/useNurseryDetectors';
import type { PeerRole } from './types/monitor';

function readInitialUrlParams(): { room: string; role: PeerRole; fromLink: boolean } {
  if (typeof window === 'undefined') {
    return { room: generateRoomCode(), role: 'baby', fromLink: false };
  }
  const params = new URLSearchParams(window.location.search);
  const rawRoom = (params.get('room') ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 12);
  const rawRole = params.get('role');
  const role: PeerRole =
    rawRole === 'parent' ? 'parent' : rawRole === 'baby' ? 'baby' : 'baby';

  return {
    room: rawRoom.length >= 4 ? rawRoom : generateRoomCode(),
    role,
    fromLink: rawRoom.length >= 4,
  };
}

export default function App() {
  const [initial] = useState(readInitialUrlParams);
  const [draftRoomCode, setDraftRoomCode] = useState(initial.room);
  const [pairModalOpen, setPairModalOpen] = useState(false);

  const babyVideoRef = useRef<HTMLVideoElement | null>(null);
  const monitor = useBabyMonitor();

  // Sync initial role from invite link on mount
  const initializedRoleRef = useRef(false);
  useEffect(() => {
    if (!initializedRoleRef.current) {
      initializedRoleRef.current = true;
      monitor.setRole(initial.role);
    }
  }, [initial.role, monitor]);

  // Run genuine motion + audio detectors when this device is the active Baby Station (Peer A)
  useNurseryDetectors({
    active: monitor.sessionStatus === 'active' && monitor.role === 'baby',
    videoRef: babyVideoRef,
    stream: monitor.localVideoStream,
    settings: monitor.settings,
    onTelemetry: monitor.reportTelemetry,
    onAlert: monitor.reportAlert,
  });

  const syncUrlRoom = (code: string, selectedRole: PeerRole) => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', code);
      url.searchParams.set('role', selectedRole);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore history errors inside restricted sandboxes
    }
  };

  const handleStartBaby = async () => {
    const ok = await monitor.startSession({
      roomCode: draftRoomCode,
      peerRole: 'baby',
    });
    if (ok) {
      syncUrlRoom(draftRoomCode, 'baby');
    }
  };

  const handleStartParent = async (withVideoCall: boolean) => {
    const ok = await monitor.startSession({
      roomCode: draftRoomCode,
      peerRole: 'parent',
      enableParentVideo: withVideoCall,
    });
    if (ok) {
      syncUrlRoom(draftRoomCode, 'parent');
    }
  };

  const activeCode =
    monitor.sessionStatus === 'active' && monitor.roomId
      ? monitor.roomId
      : draftRoomCode;

  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-[#F7F2EA] text-[#2E241C]">
      <TopBar
        role={monitor.role}
        sessionStatus={monitor.sessionStatus}
        onSelectRole={(nextRole) => {
          if (monitor.sessionStatus !== 'active') {
            monitor.setRole(nextRole);
          }
        }}
        onOpenPairModal={() => setPairModalOpen(true)}
        onEndSession={monitor.endSession}
      />

      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Top 3/4 Viewport: Live Baby Monitor & Video Call Stage */}
        <MonitorStage
          sessionStatus={monitor.sessionStatus}
          role={monitor.role}
          roomId={monitor.roomId}
          draftRoomCode={draftRoomCode}
          onDraftRoomCodeChange={setDraftRoomCode}
          onRegenerateRoomCode={() => setDraftRoomCode(generateRoomCode())}
          onStartBaby={handleStartBaby}
          onStartParent={handleStartParent}
          onOpenPairModal={() => setPairModalOpen(true)}
          linkQuality={monitor.linkQuality}
          peers={monitor.peers}
          settings={monitor.settings}
          telemetry={monitor.telemetry}
          activeAlert={monitor.activeAlert}
          onDismissAlert={monitor.dismissAlert}
          mediaError={monitor.mediaError}
          onDismissError={() => monitor.setMediaError(null)}
          localVideoStream={monitor.localVideoStream}
          remoteStreams={monitor.remoteStreams}
          babyVideoRef={babyVideoRef}
          speakerMuted={monitor.speakerMuted}
          onToggleSpeakerMute={() => monitor.setSpeakerMuted((m) => !m)}
          parentVideoCallOn={monitor.parentVideoCallOn}
          onToggleParentVideoCall={monitor.toggleParentVideoCall}
          onFlipCamera={monitor.flipBabyCamera}
          onToggleNightVision={() =>
            monitor.updateSettings({ nightVision: !monitor.settings.nightVision })
          }
          onToggleWhiteNoise={() =>
            monitor.updateSettings({ whiteNoise: !monitor.settings.whiteNoise })
          }
          isTalking={monitor.isTalking}
          screenFlashActive={monitor.screenFlashActive}
        />

        {/* Bottom 1/4 Viewport: Mic / Motion / Sensitivity Settings & Real-Time History Logs */}
        <ControlDeck
          sessionStatus={monitor.sessionStatus}
          role={monitor.role}
          settings={monitor.settings}
          telemetry={monitor.telemetry}
          logs={monitor.logs}
          peers={monitor.peers}
          isTalking={monitor.isTalking}
          continuousTalk={monitor.continuousTalk}
          nurseryMicMuted={monitor.nurseryMicMuted}
          parentVideoCallOn={monitor.parentVideoCallOn}
          chimeEnabled={monitor.chimeEnabled}
          vibrateEnabled={monitor.vibrateEnabled}
          flashlightEnabled={monitor.flashlightEnabled}
          flashlightMode={monitor.flashlightMode}
          onTalkingChange={monitor.setTalkingActive}
          onToggleContinuousTalk={monitor.toggleContinuousTalk}
          onToggleNurseryMic={monitor.toggleNurseryMic}
          onToggleParentVideoCall={monitor.toggleParentVideoCall}
          onToggleChime={() => monitor.setChimeEnabled((c) => !c)}
          onToggleVibrate={() => monitor.setVibrateEnabled((v) => !v)}
          onToggleFlashlight={monitor.toggleFlashlight}
          onTestAlert={monitor.testParentAlert}
          onUpdateSettings={monitor.updateSettings}
          onClearLogs={monitor.clearLogs}
        />
      </main>

      <PairModal
        open={pairModalOpen}
        onClose={() => setPairModalOpen(false)}
        roomCode={activeCode}
        currentRole={monitor.role}
        peers={monitor.peers}
      />
    </div>
  );
}
