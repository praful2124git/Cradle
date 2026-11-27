import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  ChevronDown,
  ChevronUp,
  Flashlight,
  Mic,
  Smartphone,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  ActivityLogType,
  LiveTelemetry,
  PeerInfo,
  PeerRole,
  RoomSettings,
} from '../types/monitor';
import type { SessionStatus } from '../hooks/useBabyMonitor';
import { requestBrowserNotifications } from '../utils/audioAlerts';

interface ControlDeckProps {
  sessionStatus: SessionStatus;
  role: PeerRole;
  settings: RoomSettings;
  telemetry: LiveTelemetry;
  logs: ActivityLogEntry[];
  peers: PeerInfo[];
  isTalking: boolean;
  continuousTalk: boolean;
  nurseryMicMuted: boolean;
  parentVideoCallOn: boolean;
  chimeEnabled: boolean;
  vibrateEnabled: boolean;
  flashlightEnabled: boolean;
  flashlightMode: 'unknown' | 'hardware' | 'screen';
  onTalkingChange: (talking: boolean) => void;
  onToggleContinuousTalk: () => void;
  onToggleNurseryMic: () => void;
  onToggleParentVideoCall: () => void;
  onToggleChime: () => void;
  onToggleVibrate: () => void;
  onToggleFlashlight: () => void;
  onTestAlert: () => void;
  onUpdateSettings: (patch: Partial<RoomSettings>) => void;
  onClearLogs: () => void;
}

type MobileView = 'mic' | 'settings' | 'logs';
type LogFilter = 'all' | 'motion' | 'sound' | 'talk';

function formatLogTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function logMatchesFilter(entry: ActivityLogEntry, filter: LogFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'talk') return entry.type === 'talk' || entry.type === 'call';
  return entry.type === filter;
}

function logAccentText(type: ActivityLogType): string {
  switch (type) {
    case 'motion':
      return 'text-[#C45D27]';
    case 'sound':
      return 'text-[#C63D2B]';
    case 'talk':
      return 'text-[#3B7A5E]';
    default:
      return 'text-[#5C4C3F]';
  }
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`w-8 h-4.5 rounded-full transition-colors inline-flex items-center px-0.5 shrink-0 cursor-pointer ${
        checked ? 'bg-[#EC7F46]' : 'bg-[#D3C5B3]'
      }`}
    >
      <span
        className={`w-3.5 h-3.5 rounded-full bg-[#FCF9F4] shadow-xs transition-transform ${
          checked ? 'translate-x-3.5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

export function ControlDeck({
  sessionStatus,
  role,
  settings,
  telemetry,
  logs,
  peers,
  isTalking,
  continuousTalk,
  nurseryMicMuted,
  chimeEnabled,
  vibrateEnabled,
  flashlightEnabled,
  onTalkingChange,
  onToggleContinuousTalk,
  onToggleNurseryMic,
  onToggleChime,
  onToggleVibrate,
  onToggleFlashlight,
  onTestAlert,
  onUpdateSettings,
  onClearLogs,
}: ControlDeckProps) {
  const [mobileView, setMobileView] = useState<MobileView>('mic');
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [expanded, setExpanded] = useState(false);
  const [alertsMenuOpen, setAlertsMenuOpen] = useState(false);
  const alertsMenuRef = useRef<HTMLDivElement | null>(null);

  const [notifPermission, setNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported',
  );

  // Close Alerts dropdown on outside click
  useEffect(() => {
    if (!alertsMenuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (
        alertsMenuRef.current &&
        !alertsMenuRef.current.contains(e.target as Node)
      ) {
        setAlertsMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    return () => window.removeEventListener('pointerdown', handleOutside);
  }, [alertsMenuOpen]);

  // Spacebar push-to-talk shortcut for Parent Viewer
  useEffect(() => {
    if (sessionStatus !== 'active' || role !== 'parent' || continuousTalk) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'SELECT') return;
      e.preventDefault();
      onTalkingChange(true);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'SELECT') return;
      e.preventDefault();
      onTalkingChange(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [continuousTalk, onTalkingChange, role, sessionStatus]);

  const handleEnableBrowserNotifs = async () => {
    const perm = await requestBrowserNotifications();
    setNotifPermission(perm);
  };

  const filteredLogs = logs.filter((entry) => logMatchesFilter(entry, logFilter));
  const speakingParent = peers.find((p) => p.role === 'parent' && p.talking);
  const disabled = sessionStatus !== 'active';

  const MicPanel = (
    <div className="flex flex-col justify-center gap-3 h-full">
      {role === 'parent' ? (
        <>
          <button
            type="button"
            disabled={disabled}
            onPointerDown={(e) => {
              if (disabled || continuousTalk) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              onTalkingChange(true);
            }}
            onPointerUp={() => {
              if (!continuousTalk) onTalkingChange(false);
            }}
            onPointerCancel={() => {
              if (!continuousTalk) onTalkingChange(false);
            }}
            onClick={() => {
              if (continuousTalk) onToggleContinuousTalk();
            }}
            className={`w-full min-h-[48px] px-4 rounded-xl font-medium text-sm transition-all flex items-center justify-center gap-2 cursor-pointer select-none ${
              disabled
                ? 'bg-[#E5DBCC] text-[#9E8F7F] cursor-not-allowed'
                : isTalking
                  ? 'bg-[#EC7F46] text-white shadow-sm scale-[0.99]'
                  : 'bg-[#FCF9F4] text-[#2E241C] border border-[#DDD1BE] hover:border-[#EC7F46]'
            }`}
          >
            <Mic className="w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">
              {isTalking ? 'Speaking...' : 'Hold to Talk'}
            </span>
          </button>

          <div className="flex items-center justify-between text-xs text-[#6E5D4F] px-0.5">
            <span>Hands-Free Mic</span>
            <Toggle
              checked={continuousTalk}
              onChange={() => {
                if (!disabled) onToggleContinuousTalk();
              }}
              label="Hands-free microphone"
            />
          </div>
        </>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-sm text-[#2E241C]">
            <span className="font-medium">Nursery Mic</span>
            <Toggle
              checked={!nurseryMicMuted}
              onChange={() => {
                if (!disabled) onToggleNurseryMic();
              }}
              label="Nursery microphone"
            />
          </div>
          <div className="flex items-center justify-between text-xs text-[#6E5D4F]">
            <span>Parent Audio</span>
            <span
              className={
                speakingParent ? 'text-[#C45D27] font-medium' : 'text-[#8A7969]'
              }
            >
              {speakingParent ? 'Speaking' : 'Quiet'}
            </span>
          </div>
        </div>
      )}
    </div>
  );

  const SettingsPanel = (
    <div className="flex flex-col justify-center gap-2.5 h-full">
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-xs font-semibold text-[#5C4C3F] tracking-wide">
          Sensitivity
        </span>

        {role === 'parent' && (
          <div className="relative" ref={alertsMenuRef}>
            <button
              type="button"
              onClick={() => setAlertsMenuOpen((o) => !o)}
              aria-expanded={alertsMenuOpen}
              className="min-h-[32px] px-2.5 rounded-lg bg-[#FCF9F4] border border-[#DDD1BE] hover:border-[#EC7F46] text-xs font-medium text-[#2E241C] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5 text-[#EC7F46]" />
              <span>Alerts</span>
              <ChevronDown className="w-3.5 h-3.5 text-[#7C6B5C]" />
            </button>

            {alertsMenuOpen && (
              <div className="absolute right-0 bottom-10 w-52 rounded-xl bg-[#FCF9F4] border border-[#E3D7C5] shadow-xl py-1.5 text-xs text-[#2E241C] z-40">
                <div className="min-h-[38px] px-3.5 flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <Bell className="w-3.5 h-3.5 text-[#7C6B5C]" />
                    Loud Alarm
                  </span>
                  <Toggle
                    checked={chimeEnabled}
                    onChange={onToggleChime}
                    label="Loud alarm"
                  />
                </div>

                <div className="min-h-[38px] px-3.5 flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <Smartphone className="w-3.5 h-3.5 text-[#7C6B5C]" />
                    Vibration
                  </span>
                  <Toggle
                    checked={vibrateEnabled}
                    onChange={onToggleVibrate}
                    label="Vibration"
                  />
                </div>

                <div className="min-h-[38px] px-3.5 flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <Flashlight className="w-3.5 h-3.5 text-[#7C6B5C]" />
                    Flashlight
                  </span>
                  <Toggle
                    checked={flashlightEnabled}
                    onChange={onToggleFlashlight}
                    label="Camera flashlight"
                  />
                </div>

                <div className="my-1 border-t border-[#E8DEC9]" />

                {notifPermission === 'default' && (
                  <button
                    type="button"
                    onClick={handleEnableBrowserNotifs}
                    className="w-full min-h-[36px] px-3.5 text-left font-medium text-[#C45D27] hover:bg-[#F3EBE0] transition-colors cursor-pointer"
                  >
                    Enable Push Alerts
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onTestAlert();
                    setAlertsMenuOpen(false);
                  }}
                  className="w-full min-h-[38px] px-3.5 flex items-center gap-2 font-medium text-[#2E241C] hover:bg-[#F3EBE0] transition-colors cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5 text-[#EC7F46]" />
                  <span>Test Alert</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Motion Row */}
      <div className="flex items-center gap-2.5 text-xs">
        <Toggle
          checked={settings.motionEnabled}
          onChange={() =>
            onUpdateSettings({ motionEnabled: !settings.motionEnabled })
          }
          label="Motion tracking"
        />
        <span className="w-12 text-[#2E241C] font-medium shrink-0">Motion</span>
        <input
          type="range"
          min={10}
          max={95}
          value={settings.motionSensitivity}
          aria-label="Motion sensitivity"
          onChange={(e) =>
            onUpdateSettings({ motionSensitivity: Number(e.target.value) })
          }
          className="cradle-slider flex-1"
        />
        <span className="w-9 text-right font-mono tabular-nums text-[#6E5D4F] shrink-0">
          {settings.motionSensitivity}%
        </span>
      </div>

      {/* Sound Row */}
      <div className="flex items-center gap-2.5 text-xs">
        <Toggle
          checked={settings.audioEnabled}
          onChange={() =>
            onUpdateSettings({ audioEnabled: !settings.audioEnabled })
          }
          label="Sound alerts"
        />
        <span className="w-12 text-[#2E241C] font-medium shrink-0">Sound</span>
        <input
          type="range"
          min={10}
          max={95}
          value={settings.audioSensitivity}
          aria-label="Sound sensitivity"
          onChange={(e) =>
            onUpdateSettings({ audioSensitivity: Number(e.target.value) })
          }
          className="cradle-slider flex-1"
        />
        <span className="w-9 text-right font-mono tabular-nums text-[#6E5D4F] shrink-0">
          {telemetry.audioDb}dB
        </span>
      </div>
    </div>
  );

  const LogsPanel = (
    <div className="flex flex-col gap-1.5 h-full min-h-0">
      <div className="flex items-center justify-between gap-2 shrink-0">
        <span className="font-display text-xs font-semibold text-[#5C4C3F] tracking-wide">
          History
        </span>

        <div className="flex items-center gap-1.5">
          <select
            aria-label="Filter history"
            value={logFilter}
            onChange={(e) => setLogFilter(e.target.value as LogFilter)}
            className="min-h-[30px] px-2 rounded-lg bg-[#FCF9F4] border border-[#DDD1BE] text-xs font-medium text-[#2E241C] focus:outline-none focus:border-[#EC7F46] cursor-pointer"
          >
            <option value="all">All</option>
            <option value="motion">Motion</option>
            <option value="sound">Sound</option>
            <option value="talk">Talk</option>
          </select>

          {logs.length > 0 && (
            <button
              type="button"
              onClick={onClearLogs}
              aria-label="Clear history"
              className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-lg text-[#7C6B5C] hover:text-[#2E241C] hover:bg-[#E6DBCB] transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            aria-label={expanded ? 'Compact history' : 'Expand history'}
            className="hidden lg:flex min-h-[30px] min-w-[30px] items-center justify-center rounded-lg text-[#7C6B5C] hover:text-[#2E241C] hover:bg-[#E6DBCB] transition-colors cursor-pointer"
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto cradle-scroll divide-y divide-[#E3D7C5] pr-1">
        {filteredLogs.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-[#8F7E6F] py-3">
            No events yet.
          </div>
        ) : (
          filteredLogs.map((entry) => (
            <div
              key={entry.id}
              className="py-1.5 flex items-baseline justify-between gap-2 text-xs"
            >
              <span className={`font-medium truncate ${logAccentText(entry.type)}`}>
                {entry.title}
              </span>
              <span className="font-mono tabular-nums text-[11px] text-[#8A7969] shrink-0">
                {formatLogTime(entry.timestamp)}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );

  return (
    <section
      aria-label="Controls and History"
      className={`shrink-0 bg-[#EFE7DA] border-t border-[#E3D7C5] flex flex-col transition-all duration-200 ${
        expanded
          ? 'h-[44dvh] lg:h-[36dvh]'
          : 'flex-[1] min-h-[168px] max-h-[212px] lg:min-h-[168px] lg:max-h-[196px]'
      }`}
    >
      {/* Mobile Minimal Header (< lg) */}
      <div className="flex lg:hidden items-center justify-between gap-2 px-4 pt-1.5 border-b border-[#E3D7C5] shrink-0">
        <div className="flex items-center gap-4 text-xs font-medium">
          {(
            [
              ['mic', 'Mic'],
              ['settings', 'Sensitivity'],
              ['logs', `History (${logs.length})`],
            ] as [MobileView, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMobileView(id)}
              className={`min-h-[36px] border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                mobileView === id
                  ? 'border-[#EC7F46] text-[#2E241C]'
                  : 'border-transparent text-[#7C6B5C]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-label={expanded ? 'Collapse panel' : 'Expand panel'}
          className="min-h-[36px] min-w-[36px] flex items-center justify-center text-[#7C6B5C] hover:text-[#2E241C] cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="w-4 h-4" />
          ) : (
            <ChevronUp className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Mobile Body */}
      <div className="flex-1 min-h-0 px-4 py-3 lg:hidden overflow-y-auto">
        {mobileView === 'mic' && MicPanel}
        {mobileView === 'settings' && SettingsPanel}
        {mobileView === 'logs' && LogsPanel}
      </div>

      {/* Desktop 3-Zone Compact Deck (>= lg) */}
      <div className="hidden lg:grid lg:grid-cols-12 flex-1 min-h-0 divide-x divide-[#E3D7C5]">
        <div className="col-span-3 px-6 py-3.5 min-h-0">{MicPanel}</div>
        <div className="col-span-5 px-6 py-3.5 min-h-0">{SettingsPanel}</div>
        <div className="col-span-4 px-6 py-3.5 min-h-0">{LogsPanel}</div>
      </div>
    </section>
  );
}
