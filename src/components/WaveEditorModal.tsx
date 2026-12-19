import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PhraseIndex } from '../types/looper';
import {
  Check,
  Loader2,
  Play,
  RotateCcw,
  Scissors,
  Sparkles,
  Square,
  Undo2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';

export interface WaveEditorData {
  index: PhraseIndex;
  sampleRate: number;
  loopLength: number;
  durationSec: number;
  peaks: number[];
  reverse: boolean;
}

export interface AiRepairReport {
  phraseIndex: PhraseIndex;
  diagnosis: string;
  issuesDetected: string[];
  appliedSteps: string[];
  summary: string;
}

interface WaveEditorModalProps {
  open: boolean;
  data: WaveEditorData | null;
  availablePhrases: [boolean, boolean, boolean];
  canUndo: boolean;
  bpm: number;
  beatsPerBar: number;
  onClose: () => void;
  onSelectPhrase: (index: PhraseIndex) => void;
  onStartPreview: (
    index: PhraseIndex,
    startNorm: number,
    endNorm: number,
    onProgress: (norm: number) => void
  ) => Promise<boolean>;
  onStopPreview: () => void;
  onApplyCut: (
    index: PhraseIndex,
    startNorm: number,
    endNorm: number,
    options: { snapZeroCross: boolean; applyFade: boolean }
  ) => void;
  onSilenceRange: (
    index: PhraseIndex,
    startNorm: number,
    endNorm: number,
    options: { snapZeroCross: boolean; applyFade: boolean }
  ) => void;
  onDeClick: (index: PhraseIndex) => void;
  onAiRepair: (index: PhraseIndex) => void;
  isAiRepairing: boolean;
  aiReport: AiRepairReport | null;
  onDismissAiReport: () => void;
  onUndo: (index: PhraseIndex) => void;
}

function fmtSec(sec: number): string {
  return `${Math.max(0, sec).toFixed(2)}s`;
}

export const WaveEditorModal: React.FC<WaveEditorModalProps> = ({
  open,
  data,
  availablePhrases,
  canUndo,
  bpm,
  beatsPerBar,
  onClose,
  onSelectPhrase,
  onStartPreview,
  onStopPreview,
  onApplyCut,
  onSilenceRange,
  onDeClick,
  onAiRepair,
  isAiRepairing,
  aiReport,
  onDismissAiReport,
  onUndo,
}) => {
  const [startNorm, setStartNorm] = useState(0);
  const [endNorm, setEndNorm] = useState(1);
  const [snapZeroCross, setSnapZeroCross] = useState(true);
  const [applyFade, setApplyFade] = useState(true);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewPos, setPreviewPos] = useState<number | null>(null);
  const [dragging, setDragging] = useState<'start' | 'end' | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const onStopPreviewRef = useRef(onStopPreview);
  onStopPreviewRef.current = onStopPreview;

  // Reset trim markers ONLY when opening modal or switching to a different phrase/buffer
  useEffect(() => {
    if (open && data) {
      setStartNorm(0);
      setEndNorm(1);
      setIsPreviewing(false);
      setPreviewPos(null);
      setDragging(null);
    } else {
      onStopPreviewRef.current();
      setIsPreviewing(false);
      setPreviewPos(null);
    }
  }, [open, data?.index, data?.loopLength]);

  // Draw crisp hardware waveform with cut regions dimmed
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle grid lines every 25%
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let g = 1; g < 4; g++) {
      const gx = (g / 4) * w;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }

    // Center zero line
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const startX = startNorm * w;
    const endX = endNorm * w;
    const barCount = data.peaks.length;
    const barW = w / barCount;

    for (let i = 0; i < barCount; i++) {
      const raw = data.peaks[i];
      const peak = raw > 0.002 ? Math.min(1, Math.pow(raw * 1.35, 0.72)) : 0;
      const bh = Math.max(2, peak * (h * 0.86));
      const x = i * barW;
      const inside = x >= startX && x <= endX;

      ctx.fillStyle = inside ? '#4ade80' : 'rgba(113,113,122,0.3)';
      ctx.fillRect(x + 0.5, (h - bh) / 2, Math.max(1.2, barW - 1), bh);
    }

    // Darken cut regions outside Start / End handles
    ctx.fillStyle = 'rgba(0,0,0,0.52)';
    if (startX > 0) ctx.fillRect(0, 0, startX, h);
    if (endX < w) ctx.fillRect(endX, 0, w - endX, h);

    // Highlight active preview playhead
    if (previewPos !== null) {
      const px = previewPos * w;
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(px - 1, 0, 2, h);
    }
  }, [data, startNorm, endNorm, previewPos]);

  const normFromClientX = useCallback((clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  }, []);

  // Keep dragging rock-solid on mouse, trackpad & Android touch even outside waveform bounds
  useEffect(() => {
    if (!dragging || !data) return;

    const minGap = Math.min(0.5, 0.15 / Math.max(0.2, data.durationSec));
    const onMove = (e: PointerEvent) => {
      e.preventDefault();
      const n = normFromClientX(e.clientX);
      if (dragging === 'start') {
        setStartNorm((prev) => {
          void prev;
          return Math.max(0, Math.min(endNorm - minGap, n));
        });
      } else {
        setEndNorm((prev) => {
          void prev;
          return Math.min(1, Math.max(startNorm + minGap, n));
        });
      }
    };

    const onUp = () => setDragging(null);

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragging, data, endNorm, startNorm, normFromClientX]);

  const handleTrackPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!data) return;
      e.preventDefault();
      const minGap = Math.min(0.5, 0.15 / Math.max(0.2, data.durationSec));
      const n = normFromClientX(e.clientX);
      const distStart = Math.abs(n - startNorm);
      const distEnd = Math.abs(n - endNorm);
      if (distStart <= distEnd) {
        setStartNorm(Math.max(0, Math.min(endNorm - minGap, n)));
        setDragging('start');
      } else {
        setEndNorm(Math.min(1, Math.max(startNorm + minGap, n)));
        setDragging('end');
      }
    },
    [data, startNorm, endNorm, normFromClientX]
  );

  if (!open || !data) return null;

  const minGap = Math.min(0.5, 0.15 / Math.max(0.2, data.durationSec));
  const startSec = startNorm * data.durationSec;
  const endSec = endNorm * data.durationSec;
  const newDurSec = Math.max(0, endSec - startSec);
  const barSec = (60 / Math.max(40, bpm)) * beatsPerBar;
  const estBars = newDurSec / barSec;
  const hasChange = startNorm > 0.002 || endNorm < 0.998;

  const nudgeStart = (deltaMs: number) => {
    const delta = (deltaMs / 1000) / Math.max(0.2, data.durationSec);
    setStartNorm((prev) => Math.max(0, Math.min(endNorm - minGap, prev + delta)));
  };

  const nudgeEnd = (deltaMs: number) => {
    const delta = (deltaMs / 1000) / Math.max(0.2, data.durationSec);
    setEndNorm((prev) => Math.min(1, Math.max(startNorm + minGap, prev + delta)));
  };

  const togglePreview = async () => {
    if (isPreviewing) {
      onStopPreview();
      setIsPreviewing(false);
      setPreviewPos(null);
    } else {
      const ok = await onStartPreview(data.index, startNorm, endNorm, (pos) => {
        setPreviewPos(pos);
      });
      if (ok) setIsPreviewing(true);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-[2px]">
      <div
        className="absolute inset-0"
        onClick={() => {
          onStopPreview();
          onClose();
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-2xl bg-[#16171a] border border-zinc-700 rounded-xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header with Phrase Track Selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-zinc-800 bg-[#1a1b1f]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Scissors className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <h2 className="font-display text-xl font-bold tracking-wider uppercase text-zinc-100 leading-none">
                Wave Editor · Phrase {data.index + 1}
              </h2>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Drag IN &amp; OUT to silence a section or trim the edges
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Quick Phrase Track Switcher */}
            <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-[#0f1012] border border-zinc-800">
              {([0, 1, 2] as PhraseIndex[]).map((pIdx) => {
                const active = data.index === pIdx;
                const enabled = availablePhrases[pIdx];
                return (
                  <button
                    key={pIdx}
                    type="button"
                    disabled={!enabled}
                    onClick={() => {
                      onStopPreview();
                      onSelectPhrase(pIdx);
                    }}
                    className={`min-w-[34px] h-8 rounded font-mono text-xs font-bold transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                      active
                        ? 'bg-amber-400 text-zinc-950'
                        : 'text-zinc-300 hover:bg-zinc-800'
                    }`}
                    title={enabled ? `Edit Phrase ${pIdx + 1}` : `Phrase ${pIdx + 1} is empty`}
                  >
                    P{pIdx + 1}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                onStopPreview();
                onClose();
              }}
              className="min-w-[38px] min-h-[38px] rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
              aria-label="Close Wave Editor"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Interactive Waveform Trim Canvas */}
        <div className="p-4 sm:p-5 space-y-4">
          <div
            ref={trackRef}
            onPointerDown={handleTrackPointerDown}
            className="relative h-36 sm:h-44 w-full rounded-lg bg-[#0b0c0e] border border-zinc-700 overflow-hidden select-none touch-none cursor-crosshair shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)]"
          >
            <canvas
              ref={canvasRef}
              width={640}
              height={176}
              className="w-full h-full block pointer-events-none"
            />

            {/* Draggable START Handle */}
            <div
              role="slider"
              aria-label="Trim Start"
              aria-valuemin={0}
              aria-valuemax={Math.round(data.durationSec * 100)}
              aria-valuenow={Math.round(startSec * 100)}
              tabIndex={0}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragging('start');
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  nudgeStart(-10);
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  nudgeStart(10);
                }
              }}
              style={{ left: `${startNorm * 100}%` }}
              className="absolute top-0 bottom-0 -translate-x-1/2 w-11 flex items-center justify-center cursor-ew-resize z-10 touch-none"
            >
              <div className="w-[3px] h-full bg-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.8)] pointer-events-none" />
              <div className="absolute top-1.5 px-1.5 py-0.5 rounded bg-amber-400 text-zinc-950 font-mono text-[9px] font-bold tracking-wider pointer-events-none">
                IN
              </div>
            </div>

            {/* Draggable END Handle */}
            <div
              role="slider"
              aria-label="Trim End"
              aria-valuemin={0}
              aria-valuemax={Math.round(data.durationSec * 100)}
              aria-valuenow={Math.round(endSec * 100)}
              tabIndex={0}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragging('end');
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  nudgeEnd(-10);
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  nudgeEnd(10);
                }
              }}
              style={{ left: `${endNorm * 100}%` }}
              className="absolute top-0 bottom-0 -translate-x-1/2 w-11 flex items-center justify-center cursor-ew-resize z-10 touch-none"
            >
              <div className="w-[3px] h-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.8)] pointer-events-none" />
              <div className="absolute bottom-1.5 px-1.5 py-0.5 rounded bg-red-500 text-white font-mono text-[9px] font-bold tracking-wider pointer-events-none">
                OUT
              </div>
            </div>
          </div>

          {/* Fine Nudge Readouts */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Start Nudge */}
            <div className="p-3 rounded-lg bg-[#1c1d21] border border-zinc-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold text-amber-300 uppercase">
                  Start (In)
                </span>
                <span className="font-mono text-xs font-bold tabular-nums text-zinc-100">
                  {fmtSec(startSec)}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {[-50, -10, 10, 50].map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    onClick={() => nudgeStart(ms)}
                    className="h-8 rounded bg-[#0f1012] hover:bg-zinc-800 border border-zinc-700 font-mono text-[10px] text-zinc-200 cursor-pointer"
                  >
                    {ms > 0 ? `+${ms}` : ms}
                  </button>
                ))}
              </div>
            </div>

            {/* New Loop Length Summary */}
            <div className="p-3 rounded-lg bg-[#1c1d21] border border-zinc-800 flex flex-col justify-center items-center text-center gap-0.5">
              <span className="font-mono text-[10px] text-zinc-400 uppercase">
                Trimmed Length
              </span>
              <span className="font-mono text-xl font-bold tabular-nums text-emerald-400">
                {fmtSec(newDurSec)}
              </span>
              <span className="font-mono text-[10px] tabular-nums text-zinc-500">
                {estBars.toFixed(1)} bars · {bpm} BPM
              </span>
            </div>

            {/* End Nudge */}
            <div className="p-3 rounded-lg bg-[#1c1d21] border border-zinc-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold text-red-400 uppercase">
                  End (Out)
                </span>
                <span className="font-mono text-xs font-bold tabular-nums text-zinc-100">
                  {fmtSec(endSec)}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {[-50, -10, 10, 50].map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    onClick={() => nudgeEnd(ms)}
                    className="h-8 rounded bg-[#0f1012] hover:bg-zinc-800 border border-zinc-700 font-mono text-[10px] text-zinc-200 cursor-pointer"
                  >
                    {ms > 0 ? `+${ms}` : ms}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* AI Repair Diagnosis Report (shown after Gemini analyzes & repairs this phrase) */}
          {aiReport && aiReport.phraseIndex === data.index && (
            <div className="p-3 rounded-lg bg-emerald-950/35 border border-emerald-700/50 flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                    AI Repair Complete
                  </span>
                  {aiReport.issuesDetected.length > 0 && (
                    <span className="font-mono text-[10px] text-amber-300/90">
                      {aiReport.issuesDetected.join(' · ')}
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-200 leading-snug">{aiReport.diagnosis}</p>
                {aiReport.appliedSteps.length > 0 && (
                  <p className="font-mono text-[10px] text-emerald-200/80">
                    Applied: {aiReport.appliedSteps.join(' · ')}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onDismissAiReport}
                className="p-1 text-zinc-400 hover:text-zinc-100 cursor-pointer shrink-0"
                aria-label="Dismiss AI report"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Options & Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-300">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={snapZeroCross}
                  onChange={(e) => setSnapZeroCross(e.target.checked)}
                  className="accent-amber-500"
                />
                <span>Snap zero-crossing</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyFade}
                  onChange={(e) => setApplyFade(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Smooth cut fade</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={togglePreview}
                className={`min-h-[40px] px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                  isPreviewing
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-100'
                }`}
              >
                {isPreviewing ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{isPreviewing ? 'Stop' : 'Preview'}</span>
              </button>

              <button
                type="button"
                disabled={isAiRepairing}
                onClick={() => {
                  onStopPreview();
                  onAiRepair(data.index);
                }}
                className="min-h-[40px] px-3.5 rounded-md bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-60 disabled:cursor-wait text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shadow-sm"
                title="Analyze this recording with AI and repair noise, clicks, hum, clipping, tone & level automatically"
              >
                {isAiRepairing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{isAiRepairing ? 'Repairing...' : 'AI Fix & Repair'}</span>
              </button>

              <button
                type="button"
                disabled={isAiRepairing}
                onClick={() => {
                  onStopPreview();
                  onDeClick(data.index);
                }}
                className="min-h-[40px] px-3 rounded-md bg-emerald-950/70 hover:bg-emerald-900/70 border border-emerald-700/70 disabled:opacity-40 text-xs font-medium text-emerald-300 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                title="Remove sharp clicks, pops, and snaps across this phrase"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>De-Click</span>
              </button>

              <button
                type="button"
                disabled={!canUndo || isAiRepairing}
                onClick={() => {
                  onStopPreview();
                  onUndo(data.index);
                }}
                className="min-h-[40px] px-3 rounded-md bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 disabled:cursor-not-allowed text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
                title="Undo last trim, silence, or repair edit"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Undo</span>
              </button>

              <button
                type="button"
                disabled={!hasChange || isAiRepairing}
                onClick={() => {
                  setStartNorm(0);
                  setEndNorm(1);
                }}
                className="min-h-[40px] px-2.5 rounded-md bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 disabled:cursor-not-allowed text-xs text-zinc-200 flex items-center gap-1 cursor-pointer"
                title="Reset handles"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                disabled={isAiRepairing}
                onClick={() => {
                  onStopPreview();
                  onSilenceRange(data.index, startNorm, endNorm, { snapZeroCross, applyFade });
                }}
                className="min-h-[40px] px-3.5 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-zinc-950 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                title="Mute audio inside IN–OUT while keeping loop length and tempo intact"
              >
                <VolumeX className="w-3.5 h-3.5" />
                <span>Silence Part</span>
              </button>

              <button
                type="button"
                disabled={!hasChange || isAiRepairing}
                onClick={() => {
                  onStopPreview();
                  onApplyCut(data.index, startNorm, endNorm, { snapZeroCross, applyFade });
                }}
                className="min-h-[40px] px-3.5 rounded-md bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                title="Keep audio inside IN–OUT and remove outside edges"
              >
                <Check className="w-4 h-4" />
                <span>Apply Cut</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
