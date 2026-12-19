import React, { useEffect, useRef } from 'react';
import { PhraseIndex, PhraseSnapshot } from '../types/looper';
import { RotaryKnob } from './RotaryKnob';
import { Redo2, RotateCcw, Scissors, Trash2, Undo2, Volume2, VolumeX } from 'lucide-react';

interface PhraseChannelProps {
  phrase: PhraseSnapshot;
  isSelected: boolean;
  recKeyHint: string;
  stopKeyHint: string;
  midiRecHint?: string;
  meterLevel: number;
  onRecPlay: (index: PhraseIndex) => void;
  onOverdub: (index: PhraseIndex) => void;
  onStop: (index: PhraseIndex) => void;
  onUndo: (index: PhraseIndex) => void;
  onRedo: (index: PhraseIndex) => void;
  onClear: (index: PhraseIndex) => void;
  onToggleReverse: (index: PhraseIndex) => void;
  onToggleMute: (index: PhraseIndex) => void;
  onLevelChange: (index: PhraseIndex, value: number) => void;
  onPanChange: (index: PhraseIndex, value: number) => void;
  onSelect: (index: PhraseIndex) => void;
  onOpenWaveEditor: (index: PhraseIndex) => void;
}

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '0.0s';
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(0).padStart(2, '0');
  return `${m}:${s}`;
}

export const PhraseChannel: React.FC<PhraseChannelProps> = ({
  phrase,
  isSelected,
  recKeyHint,
  stopKeyHint,
  midiRecHint,
  meterLevel,
  onRecPlay,
  onOverdub,
  onStop,
  onUndo,
  onRedo,
  onClear,
  onToggleReverse,
  onToggleMute,
  onLevelChange,
  onPanChange,
  onSelect,
  onOpenWaveEditor,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle center baseline
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const barCount = phrase.peaks.length;
    const barW = w / barCount;
    const playX = phrase.reverse
      ? (1 - phrase.progress) * w
      : phrase.progress * w;

    if (phrase.state === 'recording') {
      // Live recording animated input bars
      ctx.fillStyle = '#ef4444';
      const now = performance.now() / 120;
      const displayLvl = Math.pow(Math.min(1, meterLevel * 1.4), 0.72);
      for (let i = 0; i < barCount; i++) {
        const fakeWave = 0.25 + 0.75 * Math.abs(Math.sin(now - i * 0.28));
        const bh = Math.max(2.5, displayLvl * fakeWave * (h * 0.88) + (i % 2 === 0 ? 3 : 1));
        ctx.fillRect(i * barW + 1, (h - bh) / 2, Math.max(1.5, barW - 2), bh);
      }
      return;
    }

    if (phrase.state === 'empty') {
      return;
    }

    for (let i = 0; i < barCount; i++) {
      const rawPeak = phrase.peaks[i];
      const peak = rawPeak > 0.002 ? Math.min(1, Math.pow(rawPeak * 1.35, 0.72)) : 0;
      const bh = Math.max(2, peak * (h * 0.88));
      const x = i * barW;

      if (phrase.muted) {
        ctx.fillStyle = 'rgba(113,113,122,0.45)';
      } else if (phrase.state === 'overdubbing') {
        ctx.fillStyle = x <= playX ? '#f59e0b' : 'rgba(245,158,11,0.42)';
      } else if (phrase.state === 'playing') {
        ctx.fillStyle = x <= playX ? '#4ade80' : 'rgba(74,222,128,0.34)';
      } else {
        ctx.fillStyle = 'rgba(161,161,170,0.52)';
      }

      ctx.fillRect(x + 0.75, (h - bh) / 2, Math.max(1.5, barW - 1.5), bh);
    }

    // Playhead cursor
    if (phrase.state === 'playing' || phrase.state === 'overdubbing') {
      ctx.fillStyle = phrase.state === 'overdubbing' ? '#fef08a' : '#ffffff';
      ctx.fillRect(Math.max(0, Math.min(w - 2, playX - 1)), 0, 2, h);
    }
  }, [phrase, meterLevel]);

  // Authentic RC-50 LED States
  const recLedClass =
    phrase.state === 'recording'
      ? 'rc-led-red-on rc-led-blink'
      : phrase.state === 'overdubbing'
        ? 'rc-led-amber-on rc-led-blink'
        : 'rc-led-off';

  const playLedClass =
    phrase.state === 'playing' || phrase.state === 'overdubbing'
      ? 'rc-led-green-on'
      : phrase.state === 'stopped'
        ? 'rc-led-amber-on'
        : 'rc-led-off';

  const statusText =
    phrase.state === 'recording'
      ? 'REC'
      : phrase.state === 'overdubbing'
        ? 'OVERDUB'
        : phrase.state === 'playing'
          ? 'PLAY'
          : phrase.state === 'stopped'
            ? 'READY'
            : 'EMPTY';

  const statusTextClass =
    phrase.state === 'recording'
      ? 'text-red-400'
      : phrase.state === 'overdubbing'
        ? 'text-amber-400'
        : phrase.state === 'playing'
          ? 'text-emerald-400'
          : phrase.state === 'stopped'
            ? 'text-amber-200/80'
            : 'text-zinc-500';

  return (
    <div
      onClick={() => onSelect(phrase.index)}
      className={`flex flex-col justify-between gap-3 rounded-xl p-3 sm:p-3.5 transition-colors border ${
        isSelected
          ? 'bg-[#1a1b1f] border-zinc-600/80'
          : 'bg-[#16171a] border-zinc-800/80 hover:border-zinc-700'
      }`}
    >
      {/* Channel Header & Phrase Label */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-display text-lg font-bold tracking-wider text-zinc-100 uppercase leading-none whitespace-nowrap">
            Phrase {phrase.index + 1}
          </span>
          <span className={`font-mono text-[10px] font-semibold tracking-wider ${statusTextClass}`}>
            {statusText}
          </span>
        </div>

        <div className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums text-zinc-400 shrink-0">
          <span>{formatDuration(phrase.durationSec)}</span>
          {phrase.bars > 0 && (
            <>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span>{phrase.bars}B</span>
            </>
          )}
          {phrase.overdubLayers > 1 && (
            <>
              <span aria-hidden="true" className="text-zinc-600">·</span>
              <span className="text-amber-400">L{phrase.overdubLayers}</span>
            </>
          )}
        </div>
      </div>

      {/* Stereo Waveform Display Window (click to open Mini Wave Editor) */}
      <div
        role={phrase.state !== 'empty' && phrase.state !== 'recording' ? 'button' : undefined}
        tabIndex={phrase.state !== 'empty' && phrase.state !== 'recording' ? 0 : undefined}
        onClick={(e) => {
          if (phrase.state !== 'empty' && phrase.state !== 'recording') {
            e.stopPropagation();
            onOpenWaveEditor(phrase.index);
          }
        }}
        onKeyDown={(e) => {
          if (
            (e.key === 'Enter' || e.key === ' ') &&
            phrase.state !== 'empty' &&
            phrase.state !== 'recording'
          ) {
            e.preventDefault();
            e.stopPropagation();
            onOpenWaveEditor(phrase.index);
          }
        }}
        title={
          phrase.state !== 'empty' && phrase.state !== 'recording'
            ? `Click to trim start & end of Phrase ${phrase.index + 1}`
            : undefined
        }
        className={`group relative h-14 sm:h-16 w-full rounded-md bg-[#0c0d0f] border border-zinc-800 overflow-hidden shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] ${
          phrase.state !== 'empty' && phrase.state !== 'recording'
            ? 'cursor-pointer hover:border-amber-500/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400'
            : ''
        }`}
      >
        <canvas
          ref={canvasRef}
          width={320}
          height={64}
          className="w-full h-full block"
        />
        {phrase.state === 'empty' && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="font-mono text-[10px] tracking-widest text-zinc-600 uppercase">
              Press Rec to Record Loop
            </span>
          </div>
        )}
        {phrase.state !== 'empty' && phrase.state !== 'recording' && (
          <span className="absolute bottom-1 right-1.5 flex items-center gap-1 font-mono text-[9px] font-semibold text-zinc-300/90 group-hover:text-amber-300 bg-black/75 px-1.5 py-0.5 rounded pointer-events-none">
            <Scissors className="w-2.5 h-2.5" />
            <span>TRIM</span>
          </span>
        )}
        {phrase.reverse && phrase.state !== 'empty' && (
          <span className="absolute top-1 left-1.5 font-mono text-[9px] font-bold text-amber-300 bg-black/70 px-1 rounded">
            REV
          </span>
        )}
        {phrase.muted && phrase.state !== 'empty' && (
          <span className="absolute top-1 right-1.5 font-mono text-[9px] font-bold text-zinc-300 bg-black/75 px-1 rounded">
            MUTE
          </span>
        )}
      </div>

      {/* Per-Phrase Rotary Level, Pan & Mini Utility Controls */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-2.5 shrink-0">
          <RotaryKnob
            label="Level"
            value={phrase.level}
            min={0}
            max={1.25}
            defaultValue={0.85}
            size={42}
            accent={phrase.state === 'overdubbing' ? 'amber' : phrase.state === 'playing' ? 'green' : 'red'}
            onChange={(val) => onLevelChange(phrase.index, val)}
            formatValue={(v) => `${Math.round(v * 100)}`}
          />
          <RotaryKnob
            label="Pan"
            value={phrase.pan}
            min={-1}
            max={1}
            defaultValue={0}
            size={36}
            accent="silver"
            onChange={(val) => onPanChange(phrase.index, val)}
            formatValue={(v) =>
              Math.abs(v) < 0.05 ? 'C' : v < 0 ? `L${Math.round(Math.abs(v) * 50)}` : `R${Math.round(v * 50)}`
            }
          />
        </div>

        {/* Tactile Mini Hardware Buttons */}
        <div className="grid grid-cols-3 gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!phrase.canUndo}
            onClick={(e) => {
              e.stopPropagation();
              onUndo(phrase.index);
            }}
            className="rc-hw-btn h-9 w-9 rounded-md flex items-center justify-center text-zinc-200 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title={`Undo overdub on Phrase ${phrase.index + 1}`}
            aria-label={`Undo Phrase ${phrase.index + 1}`}
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!phrase.canRedo}
            onClick={(e) => {
              e.stopPropagation();
              onRedo(phrase.index);
            }}
            className="rc-hw-btn h-9 w-9 rounded-md flex items-center justify-center text-zinc-200 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title={`Redo overdub on Phrase ${phrase.index + 1}`}
            aria-label={`Redo Phrase ${phrase.index + 1}`}
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleMute(phrase.index);
            }}
            className={`rc-hw-btn h-9 w-9 rounded-md flex items-center justify-center cursor-pointer ${
              phrase.muted ? 'text-amber-400 ring-1 ring-amber-500/60' : 'text-zinc-200'
            }`}
            title={`Mute Phrase ${phrase.index + 1}`}
            aria-label={`Mute Phrase ${phrase.index + 1}`}
          >
            {phrase.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleReverse(phrase.index);
            }}
            className={`rc-hw-btn h-9 w-9 rounded-md flex items-center justify-center cursor-pointer ${
              phrase.reverse ? 'text-amber-300 ring-1 ring-amber-500/60' : 'text-zinc-200'
            }`}
            title={`Reverse playback on Phrase ${phrase.index + 1}`}
            aria-label={`Reverse Phrase ${phrase.index + 1}`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={phrase.state === 'empty'}
            onClick={(e) => {
              e.stopPropagation();
              onClear(phrase.index);
            }}
            className="rc-hw-btn col-span-2 h-9 rounded-md flex items-center justify-center gap-1 text-[10px] font-mono font-semibold text-zinc-300 hover:text-red-400 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title={`Clear Phrase ${phrase.index + 1}`}
            aria-label={`Clear Phrase ${phrase.index + 1}`}
          >
            <Trash2 className="w-3 h-3" />
            <span>CLR</span>
          </button>
        </div>
      </div>

      {/* Signature RC-50 Stomp Pedals: REC/PLAY + Dedicated OVERDUB + STOP */}
      <div className="grid grid-cols-12 gap-2 pt-1">
        {/* Main REC / PLAY Stomp Pedal */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRecPlay(phrase.index);
          }}
          className="rc-pedal-surface col-span-5 rounded-lg min-h-[104px] sm:min-h-[116px] p-2.5 flex flex-col justify-between items-stretch text-left cursor-pointer border border-zinc-700/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
          aria-label={`Phrase ${phrase.index + 1} Record Play`}
        >
          <div className="flex items-center justify-between w-full">
            <div className="flex items-center gap-1.5">
              <div className="flex flex-col items-center gap-0.5">
                <span className={`w-2.5 h-2.5 rounded-full ${recLedClass}`} />
                <span className="font-mono text-[8px] text-zinc-400 tracking-wider">REC</span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <span className={`w-2.5 h-2.5 rounded-full ${playLedClass}`} />
                <span className="font-mono text-[8px] text-zinc-400 tracking-wider">PLAY</span>
              </div>
            </div>
            <span className="font-mono text-[9px] text-zinc-500">
              [{recKeyHint}]
            </span>
          </div>

          <div className="rc-rubber-tread flex-1 my-1.5 rounded-[3px] border border-black/40" />

          <div className="flex items-center justify-between gap-1">
            <span className="font-display text-xs sm:text-sm font-bold tracking-wider text-zinc-100 uppercase leading-none whitespace-nowrap">
              {phrase.state === 'empty'
                ? 'Rec'
                : phrase.state === 'recording'
                  ? 'Stop Rec'
                  : phrase.state === 'overdubbing'
                    ? 'End Dub'
                    : phrase.state === 'playing'
                      ? 'Play'
                      : 'Play'}
            </span>
            {midiRecHint && (
              <span className="font-mono text-[8px] text-zinc-500 hidden sm:inline">
                {midiRecHint}
              </span>
            )}
          </div>
        </button>

        {/* Dedicated OVERDUB Stomp Pedal */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOverdub(phrase.index);
          }}
          className={`rc-pedal-surface col-span-4 rounded-lg min-h-[104px] sm:min-h-[116px] p-2.5 flex flex-col justify-between items-stretch text-left cursor-pointer border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
            phrase.state === 'overdubbing'
              ? 'border-amber-500/80 ring-1 ring-amber-500/40'
              : 'border-zinc-700/70'
          }`}
          aria-label={`Phrase ${phrase.index + 1} Overdub`}
          title={
            phrase.state === 'overdubbing'
              ? 'Stop overdubbing and commit new layer'
              : phrase.state === 'empty'
                ? 'Record base loop first'
                : `Layer a new overdub onto Phrase ${phrase.index + 1}`
          }
        >
          <div className="flex items-center justify-between w-full">
            <div className="flex flex-col items-center gap-0.5">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  phrase.state === 'overdubbing'
                    ? 'rc-led-amber-on rc-led-blink'
                    : phrase.state !== 'empty'
                      ? 'bg-amber-900/80 border border-amber-700/50'
                      : 'rc-led-off'
                }`}
              />
              <span className="font-mono text-[8px] text-zinc-400 tracking-wider">DUB</span>
            </div>
            {phrase.overdubLayers > 1 && (
              <span className="font-mono text-[9px] font-bold text-amber-400">
                L{phrase.overdubLayers}
              </span>
            )}
          </div>

          <div className="rc-rubber-tread flex-1 my-1.5 rounded-[3px] border border-black/40" />

          <span
            className={`font-display text-xs sm:text-sm font-bold tracking-wider uppercase leading-none text-center whitespace-nowrap ${
              phrase.state === 'overdubbing' ? 'text-amber-300' : 'text-zinc-200'
            }`}
          >
            {phrase.state === 'overdubbing' ? 'End Dub' : 'Overdub'}
          </span>
        </button>

        {/* Dedicated STOP Stomp Pedal */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onStop(phrase.index);
          }}
          className="rc-pedal-surface col-span-3 rounded-lg min-h-[104px] sm:min-h-[116px] p-2.5 flex flex-col justify-between items-stretch text-left cursor-pointer border border-zinc-700/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-300"
          aria-label={`Phrase ${phrase.index + 1} Stop`}
        >
          <div className="flex items-center justify-between w-full">
            <span className="w-2.5 h-2.5 rounded-full bg-zinc-700 border border-black/50" />
            <span className="font-mono text-[9px] text-zinc-500">
              [{stopKeyHint}]
            </span>
          </div>
          <div className="rc-rubber-tread flex-1 my-1.5 rounded-[3px] border border-black/40" />
          <span className="font-display text-xs sm:text-sm font-bold tracking-wider text-zinc-200 uppercase leading-none text-center">
            Stop
          </span>
        </button>
      </div>
    </div>
  );
};
