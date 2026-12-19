import React from 'react';
import { RHYTHM_PATTERNS } from '../audio/rhythmEngine';
import { AutoCorrectConfig } from '../audio/autoLoopCorrector';
import { Play, Square, Wand2, X } from 'lucide-react';

interface RhythmModalProps {
  open: boolean;
  enabled: boolean;
  patternId: string;
  bpm: number;
  level: number;
  quantize: boolean;
  currentBeat: number;
  autoCorrect: AutoCorrectConfig;
  hasRecordedLoops: boolean;
  onClose: () => void;
  onToggleEnabled: () => void;
  onSelectPattern: (id: string) => void;
  onBpmChange: (bpm: number) => void;
  onTapTempo: () => void;
  onLevelChange: (level: number) => void;
  onQuantizeChange: (q: boolean) => void;
  onUpdateAutoCorrect: (partial: Partial<AutoCorrectConfig>) => void;
  onAutoSyncNow: () => void;
}

export const RhythmModal: React.FC<RhythmModalProps> = ({
  open,
  enabled,
  patternId,
  bpm,
  level,
  quantize,
  currentBeat,
  autoCorrect,
  hasRecordedLoops,
  onClose,
  onToggleEnabled,
  onSelectPattern,
  onBpmChange,
  onTapTempo,
  onLevelChange,
  onQuantizeChange,
  onUpdateAutoCorrect,
  onAutoSyncNow,
}) => {
  if (!open) return null;

  const activePattern = RHYTHM_PATTERNS.find((p) => p.id === patternId) ?? RHYTHM_PATTERNS[0];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 w-full max-w-md h-full bg-[#16171a] border-l border-zinc-800 flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
          <div>
            <h2 className="font-display text-xl font-bold tracking-wider uppercase text-zinc-100">
              Rhythm Guide & Tempo
            </h2>
            <p className="text-xs text-zinc-400">
              Built-in synthesized drum grooves synced to loop quantization
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
            aria-label="Close Rhythm Guide"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tempo & Audition Controls */}
        <div className="p-5 border-b border-zinc-800 bg-[#1a1b1f] space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="font-mono text-3xl font-bold tabular-nums text-amber-300 leading-none">
                {bpm}
              </div>
              <div className="text-[11px] font-mono text-zinc-400 mt-1">
                BPM · {activePattern.beatsPerBar}/4
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onTapTempo}
                className="rc-hw-btn h-11 px-4 rounded-lg font-display text-sm font-bold tracking-wider uppercase text-amber-300 cursor-pointer"
              >
                Tap Tempo
              </button>
              <button
                type="button"
                onClick={onToggleEnabled}
                className={`h-11 px-4 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                  enabled
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    : 'bg-zinc-200 hover:bg-white text-zinc-950'
                }`}
              >
                {enabled ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{enabled ? 'Stop' : 'Play'}</span>
              </button>
            </div>
          </div>

          <input
            type="range"
            min={40}
            max={240}
            value={bpm}
            onChange={(e) => onBpmChange(parseInt(e.target.value, 10))}
            className="w-full accent-amber-500"
          />

          <div className="flex items-center justify-between gap-4">
            <div className="flex-1 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Rhythm Level</span>
                <span className="font-mono tabular-nums">{Math.round(level * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1.25}
                step={0.02}
                value={level}
                onChange={(e) => onLevelChange(parseFloat(e.target.value))}
                className="w-full accent-emerald-500"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0 pt-3">
              {Array.from({ length: activePattern.beatsPerBar }).map((_, b) => (
                <span
                  key={b}
                  className={`w-3 h-3 rounded-full border border-zinc-700 ${
                    enabled && currentBeat === b
                      ? b === 0
                        ? 'bg-red-500 border-red-400'
                        : 'bg-amber-400 border-amber-300'
                      : 'bg-zinc-900'
                  }`}
                />
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
            <div>
              <div className="text-xs font-semibold text-zinc-200">Loop Bar Quantize</div>
              <div className="text-[11px] text-zinc-400">
                Snap recorded phrase length to the nearest full bar at current BPM
              </div>
            </div>
            <input
              type="checkbox"
              checked={quantize}
              onChange={(e) => onQuantizeChange(e.target.checked)}
              className="w-4 h-4 accent-amber-500 shrink-0"
            />
          </label>

          {/* Autonomous Background Loop Corrector */}
          <div className="pt-3 border-t border-zinc-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-zinc-100">Auto-Loop Corrector</div>
                <div className="text-[11px] text-zinc-400">
                  Fixes timing lag, drift, clicks &amp; levels behind every take
                </div>
              </div>
              <button
                type="button"
                onClick={() => onUpdateAutoCorrect({ enabled: !autoCorrect.enabled })}
                className={`px-2.5 py-1 rounded font-mono text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                  autoCorrect.enabled
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {autoCorrect.enabled ? 'ON' : 'OFF'}
              </button>
            </div>

            {autoCorrect.enabled && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] text-zinc-300">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoCorrect.trimStartLatency}
                      onChange={(e) =>
                        onUpdateAutoCorrect({ trimStartLatency: e.target.checked })
                      }
                      className="accent-amber-500"
                    />
                    <span>Trim start lag</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoCorrect.lockToMasterLength}
                      onChange={(e) =>
                        onUpdateAutoCorrect({ lockToMasterLength: e.target.checked })
                      }
                      className="accent-amber-500"
                    />
                    <span>Lock to master</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoCorrect.seamCrossfade}
                      onChange={(e) =>
                        onUpdateAutoCorrect({ seamCrossfade: e.target.checked })
                      }
                      className="accent-amber-500"
                    />
                    <span>Smooth loop seam</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoCorrect.autoLevelBalance}
                      onChange={(e) =>
                        onUpdateAutoCorrect({ autoLevelBalance: e.target.checked })
                      }
                      className="accent-amber-500"
                    />
                    <span>Auto-level balance</span>
                  </label>
                </div>

                <button
                  type="button"
                  disabled={!hasRecordedLoops}
                  onClick={onAutoSyncNow}
                  className="w-full min-h-[38px] rounded-md bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-amber-200 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Auto-Sync Existing Loops</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Pattern Library */}
        <div className="flex-1 overflow-y-auto divide-y divide-zinc-800/80">
          {RHYTHM_PATTERNS.map((pattern) => {
            const active = pattern.id === patternId;
            return (
              <button
                key={pattern.id}
                type="button"
                onClick={() => onSelectPattern(pattern.id)}
                className={`w-full flex items-center justify-between px-5 py-3 text-left transition-colors cursor-pointer ${
                  active ? 'bg-amber-950/30 text-amber-200' : 'hover:bg-zinc-900/60 text-zinc-200'
                }`}
              >
                <div>
                  <div className="font-mono text-sm font-semibold">{pattern.name}</div>
                  <div className="text-[11px] text-zinc-400">
                    {pattern.genre} · {pattern.beatsPerBar}/4 · {pattern.steps} steps
                  </div>
                </div>
                {active && (
                  <span className="font-mono text-[10px] font-bold text-amber-400 uppercase">
                    Active
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
};
