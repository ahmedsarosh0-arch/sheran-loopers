import React from 'react';
import { AudioInputSource, EngineStatus, MeterLevels } from '../types/looper';
import { getPatternById } from '../audio/rhythmEngine';
import { formatSlot } from '../storage/patchStore';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface LcdDisplayProps {
  status: EngineStatus;
  meters: MeterLevels;
  patchSlot: number;
  patchName: string;
  inputSource: AudioInputSource;
  midiDeviceCount: number;
  onPatchStep: (delta: number) => void;
  onOpenPatches: () => void;
  onOpenRhythm: () => void;
  onOpenAudio: () => void;
  onToggleMode: () => void;
}

const MeterBar: React.FC<{ value: number; label: string }> = ({ value, label }) => {
  const segments = 12;
  const activeCount = Math.round(Math.min(1, value * 1.15) * segments);
  return (
    <div className="flex items-center gap-1.5">
      <span className="font-mono text-[9px] font-bold tracking-wider opacity-75 w-5">{label}</span>
      <div className="flex items-center gap-[2px]">
        {Array.from({ length: segments }).map((_, i) => (
          <div
            key={i}
            className="w-[4px] h-[9px] rounded-[1px] transition-opacity duration-75"
            style={{
              backgroundColor:
                i < activeCount
                  ? i >= 10
                    ? '#4d1a0a'
                    : '#1a240b'
                  : 'rgba(26,36,11,0.16)',
            }}
          />
        ))}
      </div>
    </div>
  );
};

export const LcdDisplay: React.FC<LcdDisplayProps> = ({
  status,
  meters,
  patchSlot,
  patchName,
  inputSource,
  midiDeviceCount,
  onPatchStep,
  onOpenPatches,
  onOpenRhythm,
  onOpenAudio,
  onToggleMode,
}) => {
  const pattern = getPatternById(status.rhythmPatternId);
  const sourceLabel =
    inputSource === 'usb' ? 'USB IN' : inputSource === 'mic' ? 'MIC IN' : 'PAD SYNTH';

  return (
    <div className="flex items-stretch gap-2 rounded-lg bg-[#0d0e10] p-2 border border-zinc-800 shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)]">
      {/* Patch Up/Down Hardware Rockers */}
      <div className="flex flex-col justify-between gap-1 shrink-0">
        <button
          type="button"
          onClick={() => onPatchStep(-1)}
          className="rc-hw-btn flex-1 min-w-[38px] min-h-[38px] rounded-md flex items-center justify-center text-zinc-200 hover:text-white cursor-pointer"
          aria-label="Previous Patch"
          title="Previous Patch"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onPatchStep(1)}
          className="rc-hw-btn flex-1 min-w-[38px] min-h-[38px] rounded-md flex items-center justify-center text-zinc-200 hover:text-white cursor-pointer"
          aria-label="Next Patch"
          title="Next Patch"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Authentic Backlit Dot-Matrix LCD */}
      <div className="rc-lcd-screen rc-lcd-grid flex-1 min-w-0 rounded-md px-3.5 py-2.5 flex flex-col justify-between gap-2 relative overflow-hidden">
        {/* Top Row: Patch Number, Patch Name, Mode, BPM */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onOpenPatches}
            className="flex items-baseline gap-2.5 min-w-0 text-left hover:opacity-80 transition-opacity cursor-pointer"
            title="Open Patch Memory"
          >
            <span className="font-mono text-2xl sm:text-[26px] font-bold leading-none tabular-nums tracking-tight shrink-0">
              {formatSlot(patchSlot)}
            </span>
            <span className="font-mono text-sm sm:text-base font-semibold tracking-wide uppercase truncate max-w-[150px] sm:max-w-[200px]">
              {patchName}
            </span>
          </button>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onToggleMode}
              className="font-mono text-[11px] font-bold px-1.5 py-0.5 border border-[#1a240b]/50 rounded-[2px] hover:bg-[#1a240b] hover:text-[#9eb86b] transition-colors cursor-pointer whitespace-nowrap"
              title="Toggle Single / Multi Phrase Mode"
            >
              {status.mode === 'multi' ? 'MULTI' : 'SINGLE'}
            </button>
            <button
              type="button"
              onClick={onOpenRhythm}
              className="flex items-baseline gap-1 hover:opacity-80 transition-opacity cursor-pointer"
              title="Open Rhythm Guide & Tempo"
            >
              <span className="font-mono text-lg sm:text-xl font-bold leading-none tabular-nums">
                {status.bpm}
              </span>
              <span className="font-mono text-[9px] font-bold opacity-80">BPM</span>
            </button>
          </div>
        </div>

        {/* Hairline LCD divider */}
        <div className="h-[1px] bg-[#1a240b]/25 w-full" />

        {/* Bottom Row: Rhythm, Beat Dots, Input Source & Stereo Meters */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onOpenRhythm}
              className="font-mono text-[11px] font-semibold truncate hover:underline cursor-pointer"
            >
              {status.rhythmEnabled ? `▶ ${pattern.name}` : `□ ${pattern.name}`}
            </button>
            <span className="font-mono text-[10px] font-bold opacity-70 whitespace-nowrap">
              {status.quantize ? 'Q:BAR' : 'Q:FREE'}
            </span>
            {/* Real beat position indicators */}
            <div className="hidden sm:flex items-center gap-1" aria-label={`Beat ${status.currentBeat + 1}`}>
              {Array.from({ length: pattern.beatsPerBar }).map((_, b) => {
                const active = (status.rhythmEnabled || status.allPlaying) && status.currentBeat === b;
                return (
                  <span
                    key={b}
                    className={`w-2 h-2 rounded-[1px] border border-[#1a240b]/60 ${
                      active ? 'bg-[#1a240b]' : 'bg-transparent'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenAudio}
              className="font-mono text-[10px] font-bold border border-[#1a240b]/35 px-1.5 py-0.5 rounded-[2px] hover:bg-[#1a240b] hover:text-[#9eb86b] transition-colors cursor-pointer whitespace-nowrap"
            >
              {sourceLabel}
              {midiDeviceCount > 0 ? ` · MIDI ${midiDeviceCount}` : ''}
            </button>
            <div className="hidden lg:flex flex-col gap-0.5">
              <MeterBar value={Math.max(meters.inputL, meters.inputR)} label="IN" />
              <MeterBar value={Math.max(meters.outputL, meters.outputR)} label="OUT" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
