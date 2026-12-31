import React from 'react';
import { SlideItem } from '../types';

export const SlideDiagramSvg: React.FC<{
  type: SlideItem['diagramType'];
  accent?: 'indigo' | 'teal' | 'sky' | 'slate';
  className?: string;
}> = ({ type, accent = 'indigo', className = 'w-full h-24' }) => {
  const stroke =
    accent === 'teal'
      ? '#0D9488'
      : accent === 'sky'
      ? '#0284C7'
      : accent === 'slate'
      ? '#475569'
      : '#4F46E5';
  const soft =
    accent === 'teal'
      ? 'rgba(13,148,136,0.14)'
      : accent === 'sky'
      ? 'rgba(2,132,199,0.14)'
      : 'rgba(79,70,229,0.14)';

  return (
    <svg viewBox="0 0 240 90" className={className} fill="none" aria-hidden="true">
      <rect width="240" height="90" rx="10" fill={soft} />
      <g stroke="currentColor" strokeOpacity="0.14" strokeWidth="1">
        <line x1="20" y1="22" x2="220" y2="22" />
        <line x1="20" y1="45" x2="220" y2="45" />
        <line x1="20" y1="68" x2="220" y2="68" />
        <line x1="60" y1="12" x2="60" y2="78" />
        <line x1="120" y1="12" x2="120" y2="78" />
        <line x1="180" y1="12" x2="180" y2="78" />
      </g>

      {type === 'waveform' && (
        <>
          <line x1="18" y1="45" x2="222" y2="45" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
          <path
            d="M 18 45 C 32 10, 48 10, 62 45 C 76 80, 92 80, 106 45 C 120 12, 138 18, 152 45 C 166 72, 184 68, 200 45 C 208 33, 215 35, 222 45"
            stroke={stroke}
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx="106" cy="45" r="3.5" fill={stroke} />
        </>
      )}

      {type === 'bode' && (
        <>
          <line x1="28" y1="16" x2="28" y2="74" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
          <line x1="28" y1="74" x2="216" y2="74" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
          <path d="M 32 26 L 94 26 L 146 46 L 210 70" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M 32 26 Q 94 28, 118 42 T 210 68" stroke={stroke} strokeOpacity="0.45" strokeWidth="1.6" strokeDasharray="4 4" />
          <circle cx="94" cy="26" r="3.5" fill={stroke} />
          <circle cx="146" cy="46" r="3.5" fill={stroke} />
        </>
      )}

      {type === 'nyquist' && (
        <>
          <line x1="120" y1="10" x2="120" y2="80" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
          <line x1="22" y1="45" x2="218" y2="45" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
          <path
            d="M 184 45 C 184 68, 142 78, 108 66 C 84 57, 74 45, 86 30 C 98 15, 145 14, 184 45"
            stroke={stroke}
            strokeWidth="2.4"
          />
          <circle cx="72" cy="45" r="3.5" fill="#DC2626" />
          <text x="64" y="38" fill="#DC2626" fontSize="9" fontFamily="monospace">-1</text>
        </>
      )}

      {type === 'block' && (
        <>
          <rect x="28" y="30" width="44" height="30" rx="6" fill="currentColor" fillOpacity="0.06" stroke={stroke} strokeWidth="2" />
          <rect x="98" y="30" width="52" height="30" rx="6" fill="currentColor" fillOpacity="0.06" stroke={stroke} strokeWidth="2" />
          <rect x="174" y="30" width="40" height="30" rx="6" fill="currentColor" fillOpacity="0.06" stroke={stroke} strokeWidth="2" />
          <path d="M 72 45 H 96 M 150 45 H 172" stroke={stroke} strokeWidth="2" strokeLinecap="round" />
          <path d="M 194 60 V 74 H 50 V 62" stroke={stroke} strokeOpacity="0.65" strokeWidth="1.6" strokeDasharray="4 3" />
          <text x="41" y="49" fill={stroke} fontSize="10" fontWeight="600" fontFamily="monospace">PID</text>
          <text x="112" y="49" fill={stroke} fontSize="10" fontWeight="600" fontFamily="monospace">G(s)</text>
          <text x="184" y="49" fill={stroke} fontSize="10" fontWeight="600" fontFamily="monospace">Y(s)</text>
        </>
      )}

      {type === 'circuit' && (
        <>
          <path
            d="M 24 58 H 58 L 66 48 L 76 68 L 86 48 L 96 68 L 106 58 H 134"
            stroke={stroke}
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <line x1="134" y1="36" x2="134" y2="58" stroke={stroke} strokeWidth="2.2" />
          <line x1="146" y1="24" x2="146" y2="66" stroke={stroke} strokeWidth="2.2" />
          <line x1="158" y1="24" x2="158" y2="66" stroke={stroke} strokeWidth="2.2" />
          <path d="M 158 45 H 214 V 74 H 24 V 58" stroke={stroke} strokeWidth="1.8" strokeOpacity="0.7" />
        </>
      )}

      {type === 'phasor' && (
        <>
          <circle cx="120" cy="45" r="30" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.3" strokeDasharray="3 3" />
          <line x1="120" y1="45" x2="162" y2="28" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" />
          <line x1="120" y1="45" x2="98" y2="21" stroke="#0D9488" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="120" y1="45" x2="146" y2="66" stroke="#64748B" strokeWidth="2" strokeLinecap="round" />
          <circle cx="120" cy="45" r="3.5" fill={stroke} />
        </>
      )}

      {type === 'transformer' && (
        <>
          <rect x="92" y="16" width="56" height="58" rx="4" stroke="currentColor" strokeOpacity="0.4" strokeWidth="4" />
          <rect x="106" y="26" width="28" height="38" rx="2" fill="currentColor" fillOpacity="0.06" />
          <path d="M 52 24 H 88 C 80 30, 96 34, 88 40 C 80 46, 96 50, 88 56 C 80 62, 96 64, 88 68 H 52" stroke={stroke} strokeWidth="2.3" strokeLinecap="round" />
          <path d="M 188 24 H 152 C 160 30, 144 34, 152 40 C 160 46, 144 50, 152 56 C 160 62, 144 64, 152 68 H 188" stroke="#0D9488" strokeWidth="2.3" strokeLinecap="round" />
        </>
      )}

      {type === 'torque' && (
        <>
          <line x1="28" y1="16" x2="28" y2="74" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
          <line x1="28" y1="74" x2="216" y2="74" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
          <path d="M 32 72 Q 66 16, 108 24 T 212 58" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" />
          <path d="M 32 72 Q 90 48, 134 22 T 212 40" stroke={stroke} strokeOpacity="0.5" strokeWidth="1.8" strokeDasharray="4 4" />
          <circle cx="98" cy="24" r="3.5" fill={stroke} />
        </>
      )}
    </svg>
  );
};
