import React, { useEffect, useState } from 'react';
import { FootswitchActionId, FootswitchBinding } from '../types/looper';
import {
  FOOTSWITCH_PRESETS,
  formatKeyCode,
  formatMidiBinding,
  MidiState,
} from '../input/footswitch';
import { Cable, Keyboard, RotateCcw, X } from 'lucide-react';

interface FootswitchModalProps {
  open: boolean;
  bindings: FootswitchBinding[];
  midiState: MidiState;
  onClose: () => void;
  onUpdateBinding: (action: FootswitchActionId, patch: Partial<FootswitchBinding>) => void;
  onApplyPreset: (presetId: string) => void;
  onRequestMidi: () => void;
  onStartMidiLearn: (action: FootswitchActionId | null) => void;
  learningMidiAction: FootswitchActionId | null;
}

export const FootswitchModal: React.FC<FootswitchModalProps> = ({
  open,
  bindings,
  midiState,
  onClose,
  onUpdateBinding,
  onApplyPreset,
  onRequestMidi,
  onStartMidiLearn,
  learningMidiAction,
}) => {
  const [learningKeyAction, setLearningKeyAction] = useState<FootswitchActionId | null>(null);

  useEffect(() => {
    if (!learningKeyAction) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setLearningKeyAction(null);
        return;
      }
      onUpdateBinding(learningKeyAction, { keyCode: e.code });
      setLearningKeyAction(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [learningKeyAction, onUpdateBinding]);

  useEffect(() => {
    if (!open) {
      setLearningKeyAction(null);
      onStartMidiLearn(null);
    }
  }, [open, onStartMidiLearn]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-2xl max-h-[88vh] bg-[#16171a] border border-zinc-800 rounded-xl flex flex-col shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
          <div>
            <h2 className="font-display text-xl font-bold tracking-wider uppercase text-zinc-100">
              External Footswitch & MIDI Setup
            </h2>
            <p className="text-xs text-zinc-400">
              Connect USB/Bluetooth MIDI controllers (e.g. M-VAVE Chocolate) or HID page-turner pedals (e.g. AirTurn)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
            aria-label="Close Footswitch Setup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* MIDI Connection Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-[#1c1d21] border border-zinc-800">
            <div className="flex items-center gap-3 min-w-0">
              <Cable className="w-5 h-5 text-amber-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-zinc-100">
                  {midiState.devices.length > 0
                    ? `${midiState.devices.length} MIDI Device${midiState.devices.length > 1 ? 's' : ''} Connected`
                    : midiState.enabled
                      ? 'Web MIDI Listening (no pedal detected yet)'
                      : 'USB / Bluetooth MIDI'}
                </div>
                <div className="text-xs text-zinc-400 truncate">
                  {midiState.devices.length > 0
                    ? midiState.devices.join(' · ')
                    : midiState.error || 'Plug in a USB/BLE MIDI footswitch and tap Enable MIDI'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onRequestMidi}
              className="px-3.5 py-2 rounded-md bg-zinc-200 hover:bg-white text-zinc-950 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              {midiState.enabled ? 'Rescan MIDI' : 'Enable MIDI'}
            </button>
          </div>

          {/* Preset Profiles */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-zinc-400">Controller Presets</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {Object.entries(FOOTSWITCH_PRESETS).map(([id, preset]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onApplyPreset(id)}
                  className="p-3 rounded-lg bg-[#1c1d21] hover:bg-zinc-800 border border-zinc-800 text-left transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-zinc-100">{preset.name}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                    {preset.note}
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Action Bindings Table */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-zinc-400">Pedal Action Mapping</h3>
              <button
                type="button"
                onClick={() => onApplyPreset('rc50_default')}
                className="text-xs text-zinc-400 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Defaults</span>
              </button>
            </div>

            <div className="divide-y divide-zinc-800 border border-zinc-800 rounded-lg overflow-hidden">
              {bindings.map((b) => {
                const isKeyLearn = learningKeyAction === b.action;
                const isMidiLearn = learningMidiAction === b.action;
                return (
                  <div
                    key={b.action}
                    className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 bg-[#191a1e]"
                  >
                    <div className="min-w-[160px] flex-1">
                      <div className="text-sm font-medium text-zinc-100">{b.label}</div>
                      <div className="text-[11px] text-zinc-500">{b.description}</div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onStartMidiLearn(null);
                          setLearningKeyAction(isKeyLearn ? null : b.action);
                        }}
                        className={`min-w-[92px] h-9 px-2.5 rounded-md font-mono text-xs font-medium flex items-center justify-center gap-1.5 border cursor-pointer transition-colors ${
                          isKeyLearn
                            ? 'bg-amber-500 text-zinc-950 border-amber-400'
                            : 'bg-[#0f1012] text-zinc-200 border-zinc-700 hover:border-zinc-500'
                        }`}
                        title="Click and press any keyboard or Bluetooth HID pedal button"
                      >
                        <Keyboard className="w-3 h-3 shrink-0" />
                        <span>{isKeyLearn ? 'Press key...' : formatKeyCode(b.keyCode)}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setLearningKeyAction(null);
                          onStartMidiLearn(isMidiLearn ? null : b.action);
                        }}
                        className={`min-w-[118px] h-9 px-2.5 rounded-md font-mono text-xs font-medium flex items-center justify-center border cursor-pointer transition-colors ${
                          isMidiLearn
                            ? 'bg-red-600 text-white border-red-400'
                            : 'bg-[#0f1012] text-zinc-300 border-zinc-700 hover:border-zinc-500'
                        }`}
                        title="Click and stomp a button on your MIDI footswitch"
                      >
                        {isMidiLearn ? 'Tap MIDI...' : formatMidiBinding(b)}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
