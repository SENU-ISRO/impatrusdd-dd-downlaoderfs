import React, { useMemo, useState } from 'react';
import {
  Sun,
  Moon,
  RotateCcw,
  Trash2,
  Copy,
  ShieldAlert,
  Lock,
  HardDrive,
  Scale,
  Smartphone,
  Cpu,
} from 'lucide-react';
import { AppSettings } from '../types';
import { SAMPLE_HLS_LAB_MANIFESTS } from '../data/mockCourses';
import { formatBitrate, formatBytesMb, formatDuration, parseHlsManifest } from '../utils/hlsParser';
import { buildFfmpegCommand, buildLocalManifestRewrite, estimateMuxBenchmark } from '../utils/ffmpegCommand';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsScreenProps {
  settings: AppSettings;
  usedStorageMb: number;
  onUpdateSettings: (next: AppSettings) => void;
  onClearCache: () => void;
  onResetDemoData: () => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'warning') => void;
}

type SettingsTab = 'prefs' | 'lab' | 'viva';

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  settings,
  usedStorageMb,
  onUpdateSettings,
  onClearCache,
  onResetDemoData,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<SettingsTab>('prefs');
  const [manifestText, setManifestText] = useState<string>(SAMPLE_HLS_LAB_MANIFESTS.aesOmittedIv);
  const [durationMin, setDurationMin] = useState<number>(50);
  const [sessionLoginId, setSessionLoginId] = useState<string>(settings.serverConfig.loginId ?? '');
  const [sessionPassword, setSessionPassword] = useState<string>('');
  const [rememberLoginId, setRememberLoginId] = useState<boolean>(settings.serverConfig.rememberLoginId ?? false);

  const parsed = useMemo(() => parseHlsManifest(manifestText), [manifestText]);
  const rewritePreview = useMemo(
    () => buildLocalManifestRewrite(manifestText, 'lecture_aes.key'),
    [manifestText]
  );
  const labFfmpegCmd = useMemo(
    () =>
      buildFfmpegCommand({
        lectureSlug: 'parsed_lecture',
        quality: '1080p',
        outputFormat: 'mp4-hevc',
        tracks: { regularView: true, boardView: true, slides: false, chatCaptions: true },
        hasDualView: true,
        encrypted: parsed.key?.method === 'AES-128',
      }),
    [parsed.key]
  );

  const benchmark = useMemo(() => estimateMuxBenchmark(durationMin), [durationMin]);
  const storagePct = Math.min(100, Math.round((usedStorageMb / Math.max(1, settings.simulatedFreeStorageMb)) * 100));

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      onToast(`${label} copied`, 'success');
    } catch {
      onToast('Clipboard unavailable', 'warning');
    }
  };

  return (
    <div className="space-y-5">
      {/* Segmented Sub-Tabs */}
      <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80">
        {(
          [
            { id: 'prefs', label: 'Preferences' },
            { id: 'lab', label: 'HLS .m3u8 Lab' },
            { id: 'viva', label: 'Viva Blueprint' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`min-h-[40px] rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap ${
              subTab === t.id
                ? 'bg-white dark:bg-[#12192B] text-indigo-700 dark:text-indigo-300 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. App Preferences */}
      {subTab === 'prefs' && (
        <div className="space-y-4">
          {/* Theme & Mode */}
          <section className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Appearance</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Switch manually between Light and Dark Material 3 surfaces.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    theme: settings.theme === 'dark' ? 'light' : 'dark',
                  })
                }
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                {settings.theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
                <span>{settings.theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
              </button>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Operating Mode</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {settings.demoMode
                    ? 'Demo Mode active with seeded 4-course engineering semester.'
                    : 'Custom Server Mode configured below for campus proxy testing.'}
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, demoMode: true, showDemoBanner: true })}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                    settings.demoMode
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Demo Mode
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, demoMode: false })}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                    !settings.demoMode
                      ? 'bg-teal-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Custom Server
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Install PWA</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Launch standalone from your Android, iOS, or desktop home screen.
                </p>
              </div>
              <PWAInstallButton compact />
            </div>
          </section>

          {/* Custom / Live Server Mode Config */}
          <section className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-3.5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Campus Server &amp; Proxy Configuration
              </h3>
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3 py-2 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Direct browser requests to campus lecture servers are usually blocked by CORS unless routed through a local proxy or executed natively on Android (Retrofit / OkHttp).
                </span>
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">Campus Base URL</span>
                <input
                  type="url"
                  value={settings.serverConfig.baseUrl}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      serverConfig: { ...settings.serverConfig, baseUrl: e.target.value },
                    })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">Optional CORS Proxy URL</span>
                <input
                  type="url"
                  value={settings.serverConfig.corsProxyUrl}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      serverConfig: { ...settings.serverConfig, corsProxyUrl: e.target.value },
                    })
                  }
                  placeholder="http://localhost:8080/proxy?url="
                  className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">User-Agent Header (proxy / Android ref)</span>
                <input
                  type="text"
                  value={settings.serverConfig.userAgent}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      serverConfig: { ...settings.serverConfig, userAgent: e.target.value },
                    })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">Referer Header (proxy / Android ref)</span>
                <input
                  type="url"
                  value={settings.serverConfig.referer}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      serverConfig: { ...settings.serverConfig, referer: e.target.value },
                    })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="space-y-1 sm:col-span-2">
                <span className="font-medium text-slate-700 dark:text-slate-300">Auth Bearer / Session Token (stored locally in browser)</span>
                <input
                  type="password"
                  value={settings.serverConfig.authToken}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      serverConfig: { ...settings.serverConfig, authToken: e.target.value },
                    })
                  }
                  placeholder="Optional token for your own proxy server"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-slate-900 dark:text-slate-100"
                />
              </label>
            </div>

            {/* Impartus Login Saving (uses Browser Password Manager; never writes plaintext password to localStorage) */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleanedId = sessionLoginId.trim();
                if (!cleanedId) {
                  onToast('Enter your college Impartus login ID first', 'warning');
                  return;
                }
                onUpdateSettings({
                  ...settings,
                  serverConfig: {
                    ...settings.serverConfig,
                    baseUrl: settings.serverConfig.baseUrl || 'https://a.impartus.com',
                    loginId: rememberLoginId ? cleanedId : '',
                    rememberLoginId,
                  },
                });
                onToast(
                  rememberLoginId
                    ? 'Login ID saved. Confirm browser prompt to save password securely.'
                    : 'Login applied for this session only.',
                  'success'
                );
              }}
              className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3"
            >
              <div>
                <h4 className="text-xs font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                  <span>Save College Impartus Login (a.impartus.com)</span>
                </h4>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Passwords are never saved in plaintext browser storage — use your browser&apos;s Password Manager here, or the OS Credential Manager / Keychain in the Python desktop app.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Login ID / Email</span>
                  <input
                    type="text"
                    name="username"
                    autoComplete="username"
                    value={sessionLoginId}
                    onChange={(e) => setSessionLoginId(e.target.value)}
                    placeholder="student@college.edu"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Password</span>
                  <input
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    value={sessionPassword}
                    onChange={(e) => setSessionPassword(e.target.value)}
                    placeholder="Saved by browser / OS vault"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                  />
                </label>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberLoginId}
                  onChange={(e) => setRememberLoginId(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Remember login ID &amp; prompt browser to save password</span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="min-h-[38px] px-4 rounded-xl bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 transition-colors"
                >
                  Save Login
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSessionLoginId('');
                    setSessionPassword('');
                    setRememberLoginId(false);
                    onUpdateSettings({
                      ...settings,
                      serverConfig: {
                        ...settings.serverConfig,
                        loginId: '',
                        rememberLoginId: false,
                      },
                    });
                    onToast('Saved login ID cleared', 'info');
                  }}
                  className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Forget Saved Login
                </button>
              </div>
            </form>
          </section>

          {/* Caption Overlay Defaults */}
          <section className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Caption Overlay Styling
            </h3>
            <div className="p-3 rounded-2xl bg-gradient-to-r from-slate-100 to-slate-200 dark:from-slate-200 dark:to-slate-300 flex items-center justify-center">
              <div
                className={`px-3 py-1.5 rounded-xl text-center ${
                  settings.captionStyle.fontSize === 'sm'
                    ? 'text-xs'
                    : settings.captionStyle.fontSize === 'lg'
                    ? 'text-base'
                    : 'text-sm'
                }`}
                style={{
                  backgroundColor: `rgba(15, 23, 42, ${settings.captionStyle.opacity})`,
                  color: settings.captionStyle.color,
                }}
              >
                <strong>[Prof] Dr. Kulkarni:</strong> Always shade the Laplace ROC!
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Size</span>
                <div className="flex gap-1">
                  {(['sm', 'md', 'lg'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          ...settings,
                          captionStyle: { ...settings.captionStyle, fontSize: sz },
                        })
                      }
                      className={`min-h-[34px] px-3 rounded-lg uppercase font-semibold ${
                        settings.captionStyle.fontSize === sz
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Text Color</span>
                <div className="flex gap-1.5">
                  {(['#FFFFFF', '#FEF08A', '#A7F3D0', '#E0E7FF'] as const).map((col) => (
                    <button
                      key={col}
                      type="button"
                      aria-label={`Set caption color ${col}`}
                      onClick={() =>
                        onUpdateSettings({
                          ...settings,
                          captionStyle: { ...settings.captionStyle, color: col },
                        })
                      }
                      className={`w-7 h-7 rounded-full border-2 ${
                        settings.captionStyle.color === col
                          ? 'border-indigo-600 scale-110'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                      style={{ backgroundColor: col }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Opacity</span>
                <input
                  type="range"
                  min={0.45}
                  max={0.95}
                  step={0.05}
                  value={settings.captionStyle.opacity}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      captionStyle: { ...settings.captionStyle, opacity: Number(e.target.value) },
                    })
                  }
                  className="flex-1 accent-teal-600"
                />
                <span className="font-mono tabular-nums w-8 text-right">{Math.round(settings.captionStyle.opacity * 100)}%</span>
              </div>
            </div>
          </section>

          {/* Storage Usage */}
          <section className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <HardDrive className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <span>Offline Storage Cache</span>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {formatBytesMb(usedStorageMb)} / {formatBytesMb(settings.simulatedFreeStorageMb)} ({storagePct}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  storagePct > 85 ? 'bg-rose-500' : 'bg-teal-600 dark:bg-teal-400'
                }`}
                style={{ width: `${storagePct}%` }}
              />
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={onClearCache}
                className="min-h-[40px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-100 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Cache</span>
              </button>
              <button
                type="button"
                onClick={onResetDemoData}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Demo Data</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* 2. Interactive HLS .m3u8 Parser Lab */}
      {subTab === 'lab' && (
        <div className="space-y-4">
          <section className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Interactive HLS .m3u8 Parser Lab
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Load a sample manifest or paste any `.m3u8` text to inspect variants, segments, AES-128 keys, and RFC 8216 IV derivation.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setManifestText(SAMPLE_HLS_LAB_MANIFESTS.master)}
                className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Load Master Playlist
              </button>
              <button
                type="button"
                onClick={() => setManifestText(SAMPLE_HLS_LAB_MANIFESTS.aesExplicitIv)}
                className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                AES-128 (Explicit IV)
              </button>
              <button
                type="button"
                onClick={() => setManifestText(SAMPLE_HLS_LAB_MANIFESTS.aesOmittedIv)}
                className="min-h-[36px] px-3 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-xs font-medium hover:bg-indigo-100"
              >
                AES-128 (Omitted IV → RFC 8216)
              </button>
            </div>

            <textarea
              value={manifestText}
              onChange={(e) => setManifestText(e.target.value)}
              rows={9}
              spellCheck={false}
              aria-label="HLS manifest text input"
              className="w-full p-3.5 rounded-2xl bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed border border-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </section>

          {/* Parsed Output Summary */}
          <section className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">Playlist Type</div>
                <div className="mt-0.5 font-display text-sm font-bold uppercase text-indigo-700 dark:text-indigo-300">
                  {parsed.type}
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">Segments / Variants</div>
                <div className="mt-0.5 font-display text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                  {parsed.type === 'master' ? `${parsed.variants.length} variants` : `${parsed.segments.length} segs`}
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">Duration</div>
                <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                  {parsed.totalDurationSec > 0 ? formatDuration(parsed.totalDurationSec) : 'Master Index'}
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">Est. Size</div>
                <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-teal-700 dark:text-teal-300">
                  {formatBytesMb(parsed.estimatedSizeMb)}
                </div>
              </div>
            </div>

            {parsed.warnings.length > 0 && (
              <div className="space-y-1.5">
                {parsed.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="text-xs rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 px-3 py-2"
                  >
                    {w}
                  </div>
                ))}
              </div>
            )}

            {/* AES-128 Block */}
            {parsed.key && parsed.key.method === 'AES-128' && (
              <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/35 p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-800 dark:text-indigo-200">
                  <Lock className="w-3.5 h-3.5" />
                  <span>AES-128 Key &amp; RFC 8216 IV Resolution</span>
                </div>
                <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all space-y-1">
                  <div>URI: {parsed.key.uri || 'Not specified'}</div>
                  <div>EXT-X-MEDIA-SEQUENCE: {parsed.mediaSequence}</div>
                  <div>
                    Source:{' '}
                    <strong>
                      {parsed.key.ivSource === 'explicit'
                        ? 'Explicit IV= attribute'
                        : 'Derived 16-byte big-endian hex from media sequence'}
                    </strong>
                  </div>
                  <div className="text-teal-700 dark:text-teal-300 font-semibold">
                    IV: {parsed.key.effectiveIvHex}
                  </div>
                </div>
              </div>
            )}

            {/* Variant Table */}
            {parsed.variants.length > 0 && (
              <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-2 px-3 font-medium">Resolution</th>
                      <th className="py-2 px-3 font-medium">Bandwidth</th>
                      <th className="py-2 px-3 font-medium">Codecs</th>
                      <th className="py-2 px-3 font-medium">URI</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                    {parsed.variants.map((v, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3 text-slate-900 dark:text-slate-100">{v.resolution}</td>
                        <td className="py-2 px-3 text-indigo-700 dark:text-indigo-300">{formatBitrate(v.bandwidth)}</td>
                        <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">{v.codecs}</td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">{v.uri}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Local Rewrite Preview */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Generated Local Relative .m3u8 Rewrite
                </span>
                <button
                  type="button"
                  onClick={() => copyText(rewritePreview, 'Local .m3u8 rewrite')}
                  className="text-xs font-medium text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1 hover:underline"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </button>
              </div>
              <pre className="p-3.5 rounded-2xl bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto leading-relaxed">
                {rewritePreview}
              </pre>
            </div>

            {/* FFmpeg Command */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Generated 1080p Compact MP4 (H.265/HEVC) FFmpeg Command
                </span>
                <button
                  type="button"
                  onClick={() => copyText(labFfmpegCmd, 'FFmpeg command')}
                  className="text-xs font-medium text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1 hover:underline"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </button>
              </div>
              <pre className="p-3.5 rounded-2xl bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto leading-relaxed">
                {labFfmpegCmd}
              </pre>
            </div>
          </section>
        </div>
      )}

      {/* 3. Architecture & Viva Blueprint */}
      {subTab === 'viva' && (
        <div className="space-y-4">
          {/* Comparison Table */}
          <section className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Architecture Migration Blueprint
              </h3>
            </div>
            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Layer</th>
                    <th className="py-2.5 px-3 font-semibold">Desktop Reference (Python)</th>
                    <th className="py-2.5 px-3 font-semibold">This Web PWA Prototype</th>
                    <th className="py-2.5 px-3 font-semibold">Native Android Production</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  <tr>
                    <td className="py-2.5 px-3 font-semibold">UI Framework</td>
                    <td className="py-2.5 px-3">PySide2 (Qt Widgets)</td>
                    <td className="py-2.5 px-3">React 19 + Tailwind + M3</td>
                    <td className="py-2.5 px-3">Kotlin + Jetpack Compose</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-semibold">Networking</td>
                    <td className="py-2.5 px-3">requests + custom headers</td>
                    <td className="py-2.5 px-3">Browser fetch (CORS / proxy)</td>
                    <td className="py-2.5 px-3">Retrofit + OkHttp Interceptors</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-semibold">Persistence</td>
                    <td className="py-2.5 px-3">Local config + disk folders</td>
                    <td className="py-2.5 px-3">localStorage + Service Worker</td>
                    <td className="py-2.5 px-3">Room SQLite + FTS5 Search</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-semibold">Queue Engine</td>
                    <td className="py-2.5 px-3">ThreadPoolExecutor</td>
                    <td className="py-2.5 px-3">Simulated 120-seg resumable</td>
                    <td className="py-2.5 px-3">WorkManager ForegroundSvc</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-semibold">Muxing / Crypto</td>
                    <td className="py-2.5 px-3">FFmpeg subprocess</td>
                    <td className="py-2.5 px-3">Parser Lab + command builder</td>
                    <td className="py-2.5 px-3">ffmpeg-kit (-c copy) + AES-128</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Interactive Stream-Copy vs Re-encode Estimator */}
          <section className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Stream-Copy (-c copy) vs Full Re-encode Estimator
                </h3>
              </div>
              <span className="font-mono text-sm font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                {durationMin} min
              </span>
            </div>

            <div className="space-y-1.5">
              <input
                type="range"
                min={15}
                max={120}
                step={5}
                value={durationMin}
                onChange={(e) => setDurationMin(Number(e.target.value))}
                aria-label="Lecture duration in minutes"
                className="w-full accent-indigo-600"
              />
              <div className="flex justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                <span>15 min</span>
                <span>60 min</span>
                <span>120 min</span>
              </div>
            </div>

            {/* Visual Comparison Bars */}
            <div className="space-y-3 text-xs">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-semibold text-teal-700 dark:text-teal-300">
                    Stream-Copy (-c copy) · {benchmark.speedupFactor}× faster
                  </span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {formatDuration(benchmark.streamCopySec)} · CPU {benchmark.streamCopyCpuPct}% · ~{benchmark.streamCopyBatteryPct}% battery
                  </span>
                </div>
                <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-teal-600 dark:bg-teal-400 transition-all duration-200"
                    style={{
                      width: `${Math.max(4, Math.round((benchmark.streamCopySec / Math.max(1, benchmark.reencodeCpuSec)) * 100))}%`,
                    }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Hardware Re-encode (MediaCodec)</span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {formatDuration(benchmark.reencodeHwSec)}
                  </span>
                </div>
                <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-indigo-500 transition-all duration-200"
                    style={{
                      width: `${Math.round((benchmark.reencodeHwSec / Math.max(1, benchmark.reencodeCpuSec)) * 100)}%`,
                    }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-medium text-rose-700 dark:text-rose-300">Software H.264 Re-encode (libx264)</span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {formatDuration(benchmark.reencodeCpuSec)} · CPU {benchmark.reencodeCpuPct}% · ~{benchmark.reencodeBatteryPct}% battery
                  </span>
                </div>
                <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full rounded-full bg-rose-500 w-full" />
                </div>
              </div>
            </div>
            {/* 1080p File Size Comparison: High Quality vs Low Storage */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3 text-xs">
              <div className="font-semibold text-slate-900 dark:text-white">
                Estimated 1080p HD File Size ({durationMin} min lecture)
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-semibold text-teal-700 dark:text-teal-300">
                    MP4 · Compact H.265/HEVC (CRF 27 + 64k AAC) · −{benchmark.hevcSavingsPct}% smaller
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-teal-700 dark:text-teal-300">
                    {formatBytesMb(benchmark.compactHevcMb)}
                  </span>
                </div>
                <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-teal-600 dark:bg-teal-400 transition-all duration-200"
                    style={{ width: `${Math.round((benchmark.compactHevcMb / Math.max(1, benchmark.raw1080Mb)) * 100)}%` }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-medium text-indigo-700 dark:text-indigo-300">
                    MP4 · Compact H.264 (CRF 26 + 96k AAC) · −{benchmark.h264SavingsPct}% smaller
                  </span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {formatBytesMb(benchmark.compactH264Mb)}
                  </span>
                </div>
                <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-indigo-500 transition-all duration-200"
                    style={{ width: `${Math.round((benchmark.compactH264Mb / Math.max(1, benchmark.raw1080Mb)) * 100)}%` }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-medium text-slate-600 dark:text-slate-400">Raw 1080p HLS Stream Copy (MKV/TS)</span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {formatBytesMb(benchmark.raw1080Mb)}
                  </span>
                </div>
                <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full rounded-full bg-slate-400 dark:bg-slate-600 w-full" />
                </div>
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Note: Lecture whiteboards compress remarkably well with CRF-based H.265/HEVC (and H.264), cutting 1080p file size by ~64–76% while keeping equations sharp. Stream-copy remains fastest when encoding CPU time matters more than disk space.
            </p>
          </section>

          {/* About & License */}
          <section className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                About &amp; Open-Source License (GPL-3.0)
              </h3>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <strong>imaprtusd dd downlaoder</strong> is a final year engineering PWA prototype inspired by the open-source archival workflows of{' '}
              <span className="font-mono text-xs text-indigo-700 dark:text-indigo-300">paljsingh/impartus-downloader</span> and{' '}
              <span className="font-mono text-xs text-indigo-700 dark:text-indigo-300">pnicto/impartus-video-downloader</span>, distributed under the{' '}
              <strong>GNU General Public License v3.0 (GPL-3.0)</strong>.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Responsible use notice: This tool is designed strictly for personal offline study access to lecture recordings you are authorized to view by your institution.
            </p>
          </section>
        </div>
      )}
    </div>
  );
};
