import type { PeerRole } from '../types/monitor';
import type { SessionStatus } from '../hooks/useBabyMonitor';

interface TopBarProps {
  role: PeerRole;
  sessionStatus: SessionStatus;
  onSelectRole: (role: PeerRole) => void;
  onOpenPairModal: () => void;
  onEndSession: () => void;
}

export function TopBar({
  role,
  sessionStatus,
  onSelectRole,
  onOpenPairModal,
  onEndSession,
}: TopBarProps) {
  return (
    <header className="h-12 shrink-0 flex items-center justify-between gap-6 px-4 sm:px-6 bg-[#F7F2EA] border-b border-[#E3D7C5] z-30">
      {/* Zone 1: Brand Wordmark */}
      <span className="font-display text-base sm:text-lg font-semibold tracking-tight text-[#2E241C] whitespace-nowrap shrink-0">
        Cradle
      </span>

      {/* Zone 2: Minimal Role Switcher */}
      <nav aria-label="Role" className="flex items-center gap-5 text-sm font-medium">
        <button
          type="button"
          onClick={() => onSelectRole('baby')}
          disabled={sessionStatus === 'active' && role !== 'baby'}
          className={`min-h-[44px] flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            role === 'baby'
              ? 'border-[#EC7F46] text-[#2E241C]'
              : sessionStatus === 'active'
                ? 'border-transparent text-[#BEB09E] cursor-not-allowed'
                : 'border-transparent text-[#7C6B5C] hover:text-[#2E241C]'
          }`}
        >
          Baby
        </button>

        <button
          type="button"
          onClick={() => onSelectRole('parent')}
          disabled={sessionStatus === 'active' && role !== 'parent'}
          className={`min-h-[44px] flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            role === 'parent'
              ? 'border-[#EC7F46] text-[#2E241C]'
              : sessionStatus === 'active'
                ? 'border-transparent text-[#BEB09E] cursor-not-allowed'
                : 'border-transparent text-[#7C6B5C] hover:text-[#2E241C]'
          }`}
        >
          Parent
        </button>
      </nav>

      {/* Zone 3: Single Action */}
      <div className="flex items-center shrink-0">
        {sessionStatus === 'active' ? (
          <button
            type="button"
            onClick={onEndSession}
            className="min-h-[36px] px-3.5 py-1.5 text-xs sm:text-sm font-medium text-white bg-[#D94E3B] hover:bg-[#C44230] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            End
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenPairModal}
            className="min-h-[36px] px-3.5 py-1.5 text-xs sm:text-sm font-medium text-[#2E241C] bg-[#FDE4D4] hover:bg-[#FAD6BF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Pair
          </button>
        )}
      </div>
    </header>
  );
}
