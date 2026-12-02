// 수묵 산수 배경 (SVG). 종이 질감과 먹 번짐을 필터로 표현한다.
export function InkLandscape() {
  return (
    <svg className="ink-bg" viewBox="0 0 1200 340" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <filter id="paper" x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="7" result="n" />
          <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.45  0 0 0 0 0.42  0 0 0 0 0.36  0 0 0 0.10 0" />
        </filter>
        <filter id="bleed" x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.02 0.06" numOctaves="3" seed="3" result="t" />
          <feDisplacementMap in="SourceGraphic" in2="t" scale="18" xChannelSelector="R" yChannelSelector="G" result="d" />
          <feGaussianBlur in="d" stdDeviation="1.6" />
        </filter>
        <filter id="soft"><feGaussianBlur stdDeviation="6" /></filter>
        <linearGradient id="far" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8c8a85" stopOpacity=".55" />
          <stop offset="1" stopColor="#c9c5bb" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="mid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a4946" stopOpacity=".75" />
          <stop offset=".7" stopColor="#9b978e" stopOpacity=".15" />
          <stop offset="1" stopColor="#e9e5dc" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="near" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a2a2b" stopOpacity=".85" />
          <stop offset="1" stopColor="#7d7a73" stopOpacity=".1" />
        </linearGradient>
        <linearGradient id="mist" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#f2efe7" stopOpacity="0" />
          <stop offset=".35" stopColor="#f2efe7" stopOpacity=".95" />
          <stop offset=".65" stopColor="#f2efe7" stopOpacity=".7" />
          <stop offset="1" stopColor="#f2efe7" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="1200" height="340" fill="#f1eee6" />
      <g filter="url(#bleed)">
        <path d="M0 210 L90 150 L150 175 L230 95 L300 160 L380 120 L470 185 L560 110 L640 70 L720 140 L820 100 L900 160 L1000 120 L1100 170 L1200 130 L1200 340 L0 340Z" fill="url(#far)" />
        <path d="M0 250 L70 215 L140 235 L210 180 L280 230 L360 205 L430 245 L520 195 L610 150 L690 215 L780 190 L880 240 L980 200 L1080 250 L1200 215 L1200 340 L0 340Z" fill="url(#mid)" />
        <path d="M480 300 L560 240 L620 262 L700 222 L770 270 L860 250 L940 290 L1040 255 L1200 300 L1200 340 L480 340Z" fill="url(#near)" opacity=".55" />
      </g>
      <rect x="0" y="232" width="1200" height="60" fill="url(#mist)" filter="url(#soft)" />
      {/* 소나무 가지 */}
      <g filter="url(#bleed)" stroke="#232323" strokeLinecap="round" fill="none">
        <path d="M-10 40 C 60 50, 110 70, 170 60 S 260 80, 300 70" strokeWidth="9" />
        <path d="M120 62 C 150 90, 160 110, 200 118" strokeWidth="5" />
        <path d="M230 72 C 250 52, 270 46, 300 44" strokeWidth="4" />
      </g>
      <g fill="#2b2b2c" opacity=".88" filter="url(#bleed)">
        <ellipse cx="60" cy="34" rx="55" ry="15" />
        <ellipse cx="170" cy="50" rx="50" ry="13" />
        <ellipse cx="210" cy="112" rx="42" ry="11" />
        <ellipse cx="292" cy="40" rx="36" ry="10" />
        <ellipse cx="110" cy="22" rx="34" ry="9" />
      </g>
      <rect width="1200" height="340" filter="url(#paper)" />
    </svg>
  );
}
