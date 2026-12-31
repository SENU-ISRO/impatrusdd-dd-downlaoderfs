import React, { useState } from 'react';
import { Download, Share } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { Modal } from './Modal';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 text-white font-medium hover:bg-indigo-700 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[36px] px-3 py-1.5 text-xs' : 'min-h-[44px] px-4 py-2 text-sm'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-medium hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors whitespace-nowrap shrink-0 ${
            compact ? 'min-h-[36px] px-3 py-1.5 text-xs' : 'min-h-[44px] px-4 py-2 text-sm'
          }`}
        >
          <Share className="w-4 h-4 shrink-0" />
          <span>Install on iOS</span>
        </button>

        <Modal open={showGuide} onClose={() => setShowGuide(false)} title="Install on iPhone or iPad">
          <ol className="space-y-3 text-sm text-slate-600 dark:text-slate-300 list-decimal list-inside">
            <li>Tap the <strong className="text-slate-900 dark:text-slate-100">Share</strong> icon in Safari.</li>
            <li>Scroll down and tap <strong className="text-slate-900 dark:text-slate-100">Add to Home Screen</strong>.</li>
            <li>Tap <strong className="text-slate-900 dark:text-slate-100">Add</strong> to launch offline in standalone mode.</li>
          </ol>
          <button
            type="button"
            onClick={() => setShowGuide(false)}
            className="mt-5 w-full min-h-[44px] rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 transition-colors"
          >
            Got it
          </button>
        </Modal>
      </>
    );
  }

  return null;
};
