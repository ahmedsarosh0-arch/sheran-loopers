import React, { useState } from 'react';
import { PatchSummary } from '../types/looper';
import { formatSlot } from '../storage/patchStore';
import { Download, FolderOpen, Plus, Save, Trash2, X } from 'lucide-react';

interface PatchDrawerProps {
  open: boolean;
  currentSlot: number;
  currentName: string;
  patches: PatchSummary[];
  hasUnsavedAudio: boolean;
  onClose: () => void;
  onSave: (slot: number, name: string) => Promise<void>;
  onLoad: (slot: number) => Promise<void>;
  onDelete: (slot: number) => Promise<void>;
  onNewBlank: (slot: number) => void;
  onExportWav: () => void;
  onChangeName: (name: string) => void;
}

export const PatchDrawer: React.FC<PatchDrawerProps> = ({
  open,
  currentSlot,
  currentName,
  patches,
  hasUnsavedAudio,
  onClose,
  onSave,
  onLoad,
  onDelete,
  onNewBlank,
  onExportWav,
  onChangeName,
}) => {
  const [targetSlot, setTargetSlot] = useState(currentSlot);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleSave = async () => {
    setBusy(true);
    try {
      await onSave(targetSlot, currentName);
    } finally {
      setBusy(false);
    }
  };

  const nextFreeSlot = (() => {
    const used = new Set(patches.map((p) => p.slot));
    for (let s = 1; s <= 99; s++) {
      if (!used.has(s)) return s;
    }
    return 1;
  })();

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[2px]">
      <div
        className="absolute inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-md h-full bg-[#16171a] border-l border-zinc-800 flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
          <div>
            <h2 className="font-display text-xl font-bold tracking-wider uppercase text-zinc-100">
              Patch Memory
            </h2>
            <p className="text-xs text-zinc-400">
              Stored locally on this device with stereo WAV audio
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
            aria-label="Close Patch Memory"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Save Active Patch Form */}
        <div className="p-5 border-b border-zinc-800 space-y-3 bg-[#1a1b1f]">
          <div className="flex items-end gap-2.5">
            <div className="w-20 shrink-0">
              <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                Slot (01–99)
              </label>
              <input
                type="number"
                min={1}
                max={99}
                value={targetSlot}
                onChange={(e) =>
                  setTargetSlot(Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1)))
                }
                className="w-full h-10 px-2.5 rounded-md bg-[#0f1012] border border-zinc-700 font-mono text-sm tabular-nums text-zinc-100 focus:outline-none focus:border-red-500"
              />
            </div>
            <div className="flex-1 min-w-0">
              <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                Patch Name
              </label>
              <input
                type="text"
                maxLength={24}
                value={currentName}
                onChange={(e) => onChangeName(e.target.value)}
                placeholder="Clean Strat Groove"
                className="w-full h-10 px-3 rounded-md bg-[#0f1012] border border-zinc-700 text-sm text-zinc-100 focus:outline-none focus:border-red-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleSave}
              className="flex-1 min-h-[42px] px-4 rounded-md bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Save className="w-4 h-4" />
              <span>Save to {formatSlot(targetSlot)}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTargetSlot(nextFreeSlot);
                onNewBlank(nextFreeSlot);
              }}
              className="min-h-[42px] px-3.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Blank</span>
            </button>
            <button
              type="button"
              disabled={!hasUnsavedAudio}
              onClick={onExportWav}
              className="min-h-[42px] px-3.5 rounded-md bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-100 text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title="Bounce active stereo phrases to a WAV file"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export WAV</span>
            </button>
          </div>
        </div>

        {/* Saved Patches List */}
        <div className="flex-1 overflow-y-auto divide-y divide-zinc-800/80">
          {patches.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-sm font-medium text-zinc-300">No saved patches yet</p>
              <p className="text-xs text-zinc-500">
                Record a loop across Phrases 1–3 and click Save above to keep it in Patch Memory.
              </p>
            </div>
          ) : (
            patches.map((patch) => {
              const isCurrent = patch.slot === currentSlot;
              return (
                <div
                  key={patch.slot}
                  className={`flex items-center justify-between gap-3 px-5 py-3.5 transition-colors ${
                    isCurrent ? 'bg-red-950/25' : 'hover:bg-zinc-900/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setTargetSlot(patch.slot);
                      onLoad(patch.slot);
                    }}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <span className="font-mono text-lg font-bold tabular-nums text-amber-300 w-8 shrink-0">
                      {formatSlot(patch.slot)}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-zinc-100 truncate">
                        {patch.name}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400 tabular-nums">
                        <span>{patch.bpm} BPM</span>
                        <span aria-hidden="true">·</span>
                        <span className="uppercase">{patch.mode}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {patch.phraseCount > 0
                            ? `${patch.phraseCount} phrase${patch.phraseCount > 1 ? 's' : ''}`
                            : 'Empty'}
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setTargetSlot(patch.slot);
                        onLoad(patch.slot);
                      }}
                      className="min-w-[36px] min-h-[36px] rounded-md flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 cursor-pointer"
                      aria-label={`Load patch ${formatSlot(patch.slot)}`}
                      title="Load patch"
                    >
                      <FolderOpen className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(patch.slot)}
                      className="min-w-[36px] min-h-[36px] rounded-md flex items-center justify-center text-zinc-500 hover:text-red-400 hover:bg-zinc-800 cursor-pointer"
                      aria-label={`Delete patch ${formatSlot(patch.slot)}`}
                      title="Delete patch"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};
