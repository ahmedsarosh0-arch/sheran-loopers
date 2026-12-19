import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="min-h-[38px] px-2.5 sm:px-3 rounded-md bg-zinc-800/90 hover:bg-zinc-700 border border-zinc-700/80 text-zinc-100 text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
        title="Install Sheran Loopers as a full-screen app on Android, iOS, or desktop"
      >
        <Download className="w-3.5 h-3.5 text-emerald-400" />
        <span className="hidden md:inline">Install App</span>
        <span className="md:hidden">App</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[#16171b] border border-zinc-700/80 shadow-2xl p-5 text-zinc-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-red-600/15 border border-red-500/40 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4 text-red-400" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-bold tracking-wider uppercase text-white leading-tight">
                    Install Sheran Loopers
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Runs full-screen in landscape with offline support
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs text-zinc-300 leading-relaxed">
              {!isIOS ? (
                <div className="rounded-lg bg-[#101114] border border-zinc-800 p-3.5">
                  <p className="font-semibold text-zinc-100 mb-1.5">
                    Android (Chrome / Edge)
                  </p>
                  <ol className="list-decimal list-inside space-y-1 text-zinc-300">
                    <li>Open this app in Chrome on your Android phone or tablet.</li>
                    <li>Tap the browser menu button (three dots).</li>
                    <li>
                      Tap <span className="text-white font-semibold">Install app</span> or{' '}
                      <span className="text-white font-semibold">Add to Home screen</span>.
                    </li>
                  </ol>
                </div>
              ) : (
                <div className="rounded-lg bg-[#101114] border border-zinc-800 p-3.5">
                  <p className="font-semibold text-zinc-100 mb-1.5">
                    iPhone / iPad (Safari)
                  </p>
                  <ol className="list-decimal list-inside space-y-1 text-zinc-300">
                    <li>
                      Tap the <span className="text-white font-semibold">Share</span> button in Safari.
                    </li>
                    <li>
                      Scroll down and tap{' '}
                      <span className="text-white font-semibold">Add to Home Screen</span>.
                    </li>
                    <li>Tap <span className="text-white font-semibold">Add</span> to finish.</li>
                  </ol>
                </div>
              )}

              <div className="rounded-lg bg-[#101114] border border-zinc-800 p-3.5">
                <p className="font-semibold text-zinc-100 mb-1">
                  Want a standalone Android APK?
                </p>
                <p className="text-zinc-400">
                  Publish the app to get its public link, then enter that link at{' '}
                  <span className="text-zinc-200 font-mono">pwabuilder.com</span> to package
                  and download a signed Android APK automatically.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 w-full min-h-[38px] rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
