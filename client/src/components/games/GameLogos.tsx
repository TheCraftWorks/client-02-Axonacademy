import React from 'react';

export interface GameLogoProps {
  className?: string;
}

/**
 * Game 1 App Icon — Fruit Cutter Quiz
 * Custom gaming SVG emblem featuring orange, apple, banana & mango + dynamic katana slash.
 */
export function FruitCutterLogo({ className = 'h-20 w-20' }: GameLogoProps) {
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Fruit Cutter Quiz Logo"
    >
      <defs>
        <linearGradient id="fc-bg" x1="0" y1="0" x2="120" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2A0F3B" />
          <stop offset="55%" stopColor="#4A154B" />
          <stop offset="100%" stopColor="#0F173D" />
        </linearGradient>
        <linearGradient id="fc-blade" x1="18" y1="98" x2="104" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
          <stop offset="45%" stopColor="#E0F2FE" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#C5F542" />
        </linearGradient>
        <linearGradient id="fc-orange" x1="25" y1="22" x2="55" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#EA580C" />
        </linearGradient>
        <linearGradient id="fc-apple" x1="65" y1="22" x2="96" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FB7185" />
          <stop offset="100%" stopColor="#BE123C" />
        </linearGradient>
        <linearGradient id="fc-mango" x1="62" y1="64" x2="96" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>

      <rect x="4" y="4" width="112" height="112" rx="28" fill="url(#fc-bg)" stroke="rgba(255,255,255,0.2)" strokeWidth="2" />
      <circle cx="60" cy="60" r="44" fill="rgba(255,255,255,0.04)" />

      {/* Orange top-left */}
      <circle cx="38" cy="39" r="16" fill="url(#fc-orange)" />
      <circle cx="33" cy="34" r="4" fill="#FEF3C7" fillOpacity="0.55" />
      <path d="M38 22 C43 17, 47 21, 41 25 Z" fill="#22C55E" />

      {/* Red Apple top-right */}
      <path d="M81 24 C73 24, 67 31, 67 40 C67 50, 74 55, 81 53 C88 55, 95 50, 95 40 C95 31, 89 24, 81 24 Z" fill="url(#fc-apple)" />
      <rect x="79.5" y="16" width="3" height="8" rx="1.5" fill="#78350F" />
      <ellipse cx="86" cy="21" rx="4.5" ry="2.3" transform="rotate(-18 86 21)" fill="#4ADE80" />

      {/* Golden Banana bottom-left */}
      <path d="M22 68 C22 86, 37 97, 54 92 C43 90, 33 81, 32 66 Z" fill="#FACC15" stroke="#CA8A04" strokeWidth="1.5" />
      <circle cx="23" cy="67" r="2" fill="#713F12" />

      {/* Mango bottom-right */}
      <path d="M77 63 C68 67, 65 80, 72 89 C79 97, 92 94, 96 82 C98 72, 90 60, 77 63 Z" fill="url(#fc-mango)" />
      <ellipse cx="83" cy="72" rx="4" ry="2.2" transform="rotate(-35 83 72)" fill="#FEF9C3" fillOpacity="0.6" />

      {/* Dynamic Katana Slash & Spark Droplets */}
      <path d="M18 98 Q60 60 103 19" stroke="url(#fc-blade)" strokeWidth="7" strokeLinecap="round" />
      <path d="M20 96 Q60 60 101 21" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="48" cy="68" r="3" fill="#C5F542" />
      <circle cx="72" cy="49" r="3.5" fill="#FDE047" />
      <circle cx="62" cy="58" r="2.2" fill="#FFFFFF" />
    </svg>
  );
}

/**
 * Game 2 App Icon — Precision Shooting Quiz
 * Custom arcade SVG emblem with multi-ring target, 4 A/B/C/D nodes, and central precision crosshair.
 */
export function PrecisionShootingLogo({ className = 'h-20 w-20' }: GameLogoProps) {
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Precision Shooting Quiz Logo"
    >
      <defs>
        <linearGradient id="ps-bg" x1="0" y1="0" x2="120" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#07193B" />
          <stop offset="60%" stopColor="#0E3468" />
          <stop offset="100%" stopColor="#061229" />
        </linearGradient>
        <radialGradient id="ps-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect x="4" y="4" width="112" height="112" rx="28" fill="url(#ps-bg)" stroke="rgba(56,189,248,0.35)" strokeWidth="2" />
      <circle cx="60" cy="60" r="46" fill="url(#ps-glow)" />

      {/* Outer optical target rings */}
      <circle cx="60" cy="60" r="38" fill="#0B1F4A" stroke="#38BDF8" strokeWidth="2.5" />
      <circle cx="60" cy="60" r="27" fill="#F8FAFC" stroke="#0F172A" strokeWidth="2" />
      <circle cx="60" cy="60" r="16" fill="#0284C7" />
      <circle cx="60" cy="60" r="7" fill="#EF4444" />
      <circle cx="58" cy="58" r="2" fill="#FCA5A5" />

      {/* Crosshair scope lines */}
      <line x1="60" y1="14" x2="60" y2="38" stroke="#C5F542" strokeWidth="2.5" strokeLinecap="round" />
      <line x1="60" y1="82" x2="60" y2="106" stroke="#C5F542" strokeWidth="2.5" strokeLinecap="round" />
      <line x1="14" y1="60" x2="38" y2="60" stroke="#C5F542" strokeWidth="2.5" strokeLinecap="round" />
      <line x1="82" y1="60" x2="106" y2="60" stroke="#C5F542" strokeWidth="2.5" strokeLinecap="round" />

      {/* Four Option Nodes (A B C D) */}
      <rect x="16" y="16" width="17" height="17" rx="5" fill="#F4B400" />
      <text x="24.5" y="28.5" textAnchor="middle" fill="#0B1437" fontSize="10" fontWeight="900" fontFamily="sans-serif">A</text>

      <rect x="87" y="16" width="17" height="17" rx="5" fill="#38BDF8" />
      <text x="95.5" y="28.5" textAnchor="middle" fill="#07193B" fontSize="10" fontWeight="900" fontFamily="sans-serif">B</text>

      <rect x="16" y="87" width="17" height="17" rx="5" fill="#38BDF8" />
      <text x="24.5" y="99.5" textAnchor="middle" fill="#07193B" fontSize="10" fontWeight="900" fontFamily="sans-serif">C</text>

      <rect x="87" y="87" width="17" height="17" rx="5" fill="#C5F542" />
      <text x="95.5" y="99.5" textAnchor="middle" fill="#0B1437" fontSize="10" fontWeight="900" fontFamily="sans-serif">D</text>
    </svg>
  );
}

/**
 * Game 3 App Icon — Community Questions & Answers
 * Custom educational SVG emblem featuring question badge, checkmark verification seal, MCQ card & peer nodes.
 */
export function CommunityQuizLogo({ className = 'h-20 w-20' }: GameLogoProps) {
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Community Quiz Logo"
    >
      <defs>
        <linearGradient id="cq-bg" x1="0" y1="0" x2="120" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1E1348" />
          <stop offset="60%" stopColor="#311B73" />
          <stop offset="100%" stopColor="#120A33" />
        </linearGradient>
        <linearGradient id="cq-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>

      <rect x="4" y="4" width="112" height="112" rx="28" fill="url(#cq-bg)" stroke="rgba(244,180,0,0.35)" strokeWidth="2" />

      {/* Multiple Choice Question Card */}
      <rect x="22" y="28" width="64" height="68" rx="14" fill="#F8FAFC" />
      <rect x="30" y="39" width="32" height="6" rx="3" fill="#0B1F3A" />
      <rect x="30" y="51" width="44" height="5" rx="2.5" fill="#CBD5E1" />
      <rect x="30" y="62" width="46" height="9" rx="4.5" fill="#DCFCE7" stroke="#22C55E" strokeWidth="1.5" />
      <rect x="30" y="76" width="46" height="8" rx="4" fill="#E2E8F0" />

      {/* Checkmark Verified Answer Seal */}
      <circle cx="88" cy="76" r="18" fill="#10B981" stroke="#0B1437" strokeWidth="3" />
      <path d="M80 76 L85.5 81.5 L96 70" stroke="#FFFFFF" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" />

      {/* Bold Question Mark Badge */}
      <circle cx="84" cy="30" r="17" fill="url(#cq-gold)" stroke="#1E1348" strokeWidth="3" />
      <text x="84" y="36.5" textAnchor="middle" fill="#0B1437" fontSize="20" fontWeight="900" fontFamily="sans-serif">?</text>

      {/* Community Contributors Mini Nodes */}
      <circle cx="30" cy="100" r="6" fill="#38BDF8" stroke="#1E1348" strokeWidth="2" />
      <circle cx="42" cy="100" r="6" fill="#F4B400" stroke="#1E1348" strokeWidth="2" />
      <circle cx="54" cy="100" r="6" fill="#C5F542" stroke="#1E1348" strokeWidth="2" />
    </svg>
  );
}
