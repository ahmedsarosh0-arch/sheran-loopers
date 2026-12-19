import React from 'react';
import {
  AudioDeviceOption,
  AudioInputConfig,
  AudioInputSource,
  ChannelRouting,
} from '../types/looper';
import { HumNotchMode, NoiseRemoverConfig } from '../audio/noiseRemover';
import { DeClickConfig, DeClickSensitivity } from '../audio/deClick';
import { Headphones, Mic, Music, RefreshCw, ShieldCheck, Usb, Waves, X } from 'lucide-react';

interface AudioIoDrawerProps {
  open: boolean;
  config: AudioInputConfig;
  devices: AudioDeviceOption[];
  inputActive: boolean;
  inputError: string | null;
  inputLevel: number;
  noiseConfig: NoiseRemoverConfig;
  deClickConfig: DeClickConfig;
  noiseReductionDb: number;
  noiseFloorDb: number;
  isCalibratingNoise: boolean;
  hasRecordedLoops: boolean;
  overdubLevel: number;
  overdubDecay: number;
  onClose: () => void;
  onUpdateConfig: (partial: Partial<AudioInputConfig>) => void;
  onUpdateNoiseConfig: (partial: Partial<NoiseRemoverConfig>) => void;
  onUpdateDeClick: (partial: Partial<DeClickConfig>) => void;
  onUpdateOverdub: (partial: { level?: number; decay?: number }) => void;
  onCalibrateNoise: () => void;
  onCleanLoops: () => void;
  onRefreshDevices: () => void;
  onStrumChord: (freqs: number[], style: 'clean' | 'warm') => void;
}

const CHORD_PADS = [
  { label: 'Em7', freqs: [164.81, 246.94, 293.66, 392.0] },
  { label: 'Gmaj7', freqs: [196.0, 246.94, 293.66, 369.99] },
  { label: 'Cmaj7', freqs: [130.81, 196.0, 246.94, 329.63] },
  { label: 'D6', freqs: [146.83, 220.0, 246.94, 369.99] },
  { label: 'Am7', freqs: [110.0, 196.0, 261.63, 329.63] },
  { label: 'Bm7', freqs: [123.47, 185.0, 220.0, 293.66] },
];

export const AudioIoDrawer: React.FC<AudioIoDrawerProps> = ({
  open,
  config,
  devices,
  inputActive,
  inputError,
  inputLevel,
  noiseConfig,
  deClickConfig,
  noiseReductionDb,
  noiseFloorDb,
  isCalibratingNoise,
  hasRecordedLoops,
  overdubLevel,
  overdubDecay,
  onClose,
  onUpdateConfig,
  onUpdateNoiseConfig,
  onUpdateDeClick,
  onUpdateOverdub,
  onCalibrateNoise,
  onCleanLoops,
  onRefreshDevices,
  onStrumChord,
}) => {
  if (!open) return null;

  const sources: { id: AudioInputSource; title: string; desc: string; icon: React.ReactNode }[] = [
    {
      id: 'usb',
      title: 'USB Audio Interface',
      desc: 'Direct guitar/line input with raw stereo or mono channel routing',
      icon: <Usb className="w-4 h-4" />,
    },
    {
      id: 'mic',
      title: 'Device Microphone',
      desc: 'Record acoustic guitar, amp, or vocals via phone/laptop mic',
      icon: <Mic className="w-4 h-4" />,
    },
    {
      id: 'synth',
      title: 'Built-in Chord Pad',
      desc: 'Play clean chords directly into the looper to test without cables',
      icon: <Music className="w-4 h-4" />,
    },
  ];

  const routings: { id: ChannelRouting; label: string }[] = [
    { id: 'stereo', label: 'Stereo (1+2)' },
    { id: 'mono1', label: 'Input 1 (Mono)' },
    { id: 'mono2', label: 'Input 2 (Mono)' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 w-full max-w-md h-full bg-[#16171a] border-l border-zinc-800 flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
          <div>
            <h2 className="font-display text-xl font-bold tracking-wider uppercase text-zinc-100">
              Audio Input & Routing
            </h2>
            <p className="text-xs text-zinc-400">
              Choose USB audio interface, microphone, or internal test chords
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
            aria-label="Close Audio Input Settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Source Selector */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-zinc-400">Input Source</h3>
            <div className="space-y-2">
              {sources.map((src) => {
                const active = config.source === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => onUpdateConfig({ source: src.id })}
                    className={`w-full p-3.5 rounded-lg border text-left flex items-start gap-3 transition-colors cursor-pointer ${
                      active
                        ? 'bg-red-950/30 border-red-600/80 text-white'
                        : 'bg-[#1c1d21] border-zinc-800 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    <span className={`mt-0.5 ${active ? 'text-red-400' : 'text-zinc-400'}`}>
                      {src.icon}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold">{src.title}</div>
                      <div className="text-xs text-zinc-400 mt-0.5">{src.desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {inputError && (
            <div className="p-3 rounded-lg bg-red-950/50 border border-red-700/70 text-xs text-red-200">
              {inputError}
            </div>
          )}

          {/* Device & Channel Routing for USB/Mic */}
          {config.source !== 'synth' && (
            <section className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-zinc-400">
                    Input Device
                  </label>
                  <button
                    type="button"
                    onClick={onRefreshDevices}
                    className="text-xs text-zinc-300 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Refresh</span>
                  </button>
                </div>
                <select
                  value={config.deviceId}
                  onChange={(e) => onUpdateConfig({ deviceId: e.target.value })}
                  className="w-full h-10 px-3 rounded-md bg-[#0f1012] border border-zinc-700 text-sm text-zinc-100 focus:outline-none focus:border-red-500"
                >
                  <option value="">System Default Input</option>
                  {devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.isLikelyUsb ? `[USB] ${d.label}` : d.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-zinc-400 block">
                  Channel Routing
                </span>
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#0f1012] rounded-lg border border-zinc-800">
                  {routings.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onUpdateConfig({ routing: r.id })}
                      className={`py-2 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        config.routing === r.id
                          ? 'bg-zinc-200 text-zinc-950'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Monitor & Raw Instrument Processing Toggles */}
              <div className="space-y-2.5 pt-1">
                <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#1c1d21] border border-zinc-800 cursor-pointer">
                  <div className="flex items-center gap-2.5">
                    <Headphones className="w-4 h-4 text-zinc-400" />
                    <div>
                      <div className="text-sm font-medium text-zinc-100">Direct Input Monitor</div>
                      <div className="text-[11px] text-zinc-400">
                        Hear live input through speakers/headphones (turn off if using speaker mic to prevent feedback)
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.monitor}
                    onChange={(e) => onUpdateConfig({ monitor: e.target.checked })}
                    className="w-4 h-4 accent-red-500 shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#1c1d21] border border-zinc-800 cursor-pointer">
                  <div>
                    <div className="text-sm font-medium text-zinc-100">Raw Instrument Mode</div>
                    <div className="text-[11px] text-zinc-400">
                      Disables noise suppression, echo cancellation, and auto-gain for clean guitar tone
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.rawInstrumentMode}
                    onChange={(e) => onUpdateConfig({ rawInstrumentMode: e.target.checked })}
                    className="w-4 h-4 accent-red-500 shrink-0"
                  />
                </label>
              </div>
            </section>
          )}

          {/* Input Gain & Live Peak Meter */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-400">Input Gain</span>
              <span className="font-mono text-xs tabular-nums text-zinc-200">
                {Math.round(config.gain * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={2.2}
              step={0.05}
              value={config.gain}
              onChange={(e) => onUpdateConfig({ gain: parseFloat(e.target.value) })}
              className="w-full accent-red-500"
            />
            <div className="h-2.5 w-full rounded bg-[#0c0d0f] border border-zinc-800 overflow-hidden">
              <div
                className="h-full transition-[width] duration-75"
                style={{
                  width: `${Math.min(100, inputLevel * 100)}%`,
                  background:
                    inputLevel > 0.85
                      ? '#ef4444'
                      : inputLevel > 0.6
                        ? '#f59e0b'
                        : '#22c55e',
                }}
              />
            </div>
            <div className="text-[11px] text-zinc-500">
              {inputActive ? 'Input signal bus active' : 'Select a source to activate audio input'}
            </div>
          </section>

          {/* Real-Time Background Noise Remover */}
          <section className="space-y-3.5 pt-3 border-t border-zinc-800">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className={`w-4 h-4 ${noiseConfig.enabled ? 'text-emerald-400' : 'text-zinc-500'}`} />
                <div>
                  <h3 className="text-xs font-semibold text-zinc-100">Background Noise Remover</h3>
                  <p className="text-[11px] text-zinc-400">
                    Dual-stage spectral denoiser + browser suppression &amp; hum notch
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onUpdateNoiseConfig({ enabled: !noiseConfig.enabled })}
                className={`px-3 py-1.5 rounded-md font-mono text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  noiseConfig.enabled
                    ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                    : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {noiseConfig.enabled ? 'ON' : 'OFF'}
              </button>
            </div>

            {noiseConfig.enabled && (
              <div className="space-y-3.5 p-3.5 rounded-lg bg-[#1c1d21] border border-zinc-800">
                {/* Strength presets */}
                <div className="grid grid-cols-4 gap-1.5 p-1 rounded-md bg-[#0f1012] border border-zinc-800">
                  {[
                    { label: 'Light', value: 0.45 },
                    { label: 'Medium', value: 0.78 },
                    { label: 'Studio', value: 0.9 },
                    { label: 'Max', value: 1.0 },
                  ].map((p) => {
                    const active = Math.abs(noiseConfig.strength - p.value) < 0.05;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => onUpdateNoiseConfig({ strength: p.value })}
                        className={`py-1.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                {/* Strength slider */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">Suppression Strength</span>
                    <span className="font-mono tabular-nums text-zinc-200">
                      {Math.round(noiseConfig.strength * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.02}
                    value={noiseConfig.strength}
                    onChange={(e) =>
                      onUpdateNoiseConfig({ strength: parseFloat(e.target.value) })
                    }
                    className="w-full accent-emerald-500"
                  />
                </div>

                {/* 50/60 Hz Ground Hum Notch */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400">Ground Hum Notch</span>
                  <div className="flex items-center gap-1 p-0.5 rounded bg-[#0f1012] border border-zinc-800">
                    {(
                      [
                        { id: 'off', label: 'Off' },
                        { id: '50hz', label: '50 Hz' },
                        { id: '60hz', label: '60 Hz' },
                      ] as { id: HumNotchMode; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateNoiseConfig({ humNotch: opt.id })}
                        className={`px-2 py-1 rounded font-mono text-[10px] font-semibold cursor-pointer ${
                          noiseConfig.humNotch === opt.id
                            ? 'bg-zinc-200 text-zinc-950'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Live Reduction Meter */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                    <span className="text-zinc-400">Reduction</span>
                    <span className={noiseReductionDb > 1 ? 'text-emerald-400' : 'text-zinc-500'}>
                      {noiseReductionDb > 0.5 ? `-${noiseReductionDb.toFixed(1)} dB` : '0.0 dB'} · Floor {noiseFloorDb} dB
                    </span>
                  </div>
                  <div className="h-2 w-full rounded bg-[#0c0d0f] border border-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-[width] duration-75"
                      style={{ width: `${Math.min(100, (noiseReductionDb / 36) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Room Learn & Clean Existing Loops */}
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={isCalibratingNoise || config.source === 'synth'}
                    onClick={onCalibrateNoise}
                    className="min-h-[38px] px-2.5 rounded-md bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-zinc-100 cursor-pointer whitespace-nowrap"
                  >
                    {isCalibratingNoise ? 'Listening...' : 'Learn Room Noise'}
                  </button>
                  <button
                    type="button"
                    disabled={!hasRecordedLoops}
                    onClick={onCleanLoops}
                    className="min-h-[38px] px-2.5 rounded-md bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-zinc-100 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    title="Apply noise removal to recorded loops (supports Undo)"
                  >
                    <Waves className="w-3.5 h-3.5" />
                    <span>Clean Loops</span>
                  </button>
                </div>
              </div>
            )}

            {/* Click & Snap Remover */}
            <div className="p-3.5 rounded-lg bg-[#1c1d21] border border-zinc-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-zinc-100">Click &amp; Snap Remover</div>
                  <div className="text-[11px] text-zinc-400">
                    Removes pops, pedal snaps, crackles &amp; mouth clicks during recording
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateDeClick({ enabled: !deClickConfig.enabled })}
                  className={`px-2.5 py-1 rounded font-mono text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    deClickConfig.enabled
                      ? 'bg-emerald-600 text-white'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {deClickConfig.enabled ? 'ON' : 'OFF'}
                </button>
              </div>

              {deClickConfig.enabled && (
                <div className="grid grid-cols-3 gap-1 p-1 rounded-md bg-[#0f1012] border border-zinc-800">
                  {(
                    [
                      { id: 'gentle', label: 'Gentle' },
                      { id: 'normal', label: 'Normal' },
                      { id: 'strong', label: 'Strong' },
                    ] as { id: DeClickSensitivity; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateDeClick({ sensitivity: opt.id })}
                      className={`py-1.5 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                        deClickConfig.sensitivity === opt.id
                          ? 'bg-zinc-200 text-zinc-950'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Overdub Layering Settings */}
          <section className="space-y-3 pt-3 border-t border-zinc-800">
            <div>
              <h3 className="text-xs font-semibold text-zinc-100">Overdub Layering</h3>
              <p className="text-[11px] text-zinc-400">
                Control new layer volume and how older passes stack behind it
              </p>
            </div>
            <div className="p-3.5 rounded-lg bg-[#1c1d21] border border-zinc-800 space-y-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-400">Overdub Input Mix</span>
                  <span className="font-mono tabular-nums text-amber-300">
                    {Math.round(overdubLevel * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={1.15}
                  step={0.05}
                  value={overdubLevel}
                  onChange={(e) => onUpdateOverdub({ level: parseFloat(e.target.value) })}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] text-zinc-400">Old Layer Retention</span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-md bg-[#0f1012] border border-zinc-800">
                  {[
                    { label: 'Keep 100%', value: 1.0 },
                    { label: 'Smooth 92%', value: 0.92 },
                    { label: 'Fade 82%', value: 0.82 },
                  ].map((opt) => {
                    const active = Math.abs(overdubDecay - opt.value) < 0.03;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => onUpdateOverdub({ decay: opt.value })}
                        className={`py-1.5 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                          active
                            ? 'bg-amber-500 text-zinc-950 font-semibold'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* Built-in Test Chords */}
          <section className="space-y-2.5 pt-2 border-t border-zinc-800">
            <div className="flex items-baseline justify-between">
              <h3 className="text-xs font-semibold text-zinc-300">Quick Strum Chord Pad</h3>
              <span className="text-[11px] text-zinc-500">Routes into looper input</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {CHORD_PADS.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => onStrumChord(c.freqs, 'clean')}
                  className="rc-hw-btn h-12 rounded-lg font-mono text-sm font-semibold text-zinc-100 hover:text-amber-300 cursor-pointer"
                >
                  {c.label}
                </button>
              ))}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
};
