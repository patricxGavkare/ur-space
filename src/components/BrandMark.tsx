import React from 'react';

interface BrandMarkProps {
  className?: string;
}

/**
 * Architectural spatial mark for UR_SPACE: a deep-ink frame containing three
 * arranged workspace blocks (left rail, bottom dock, and highlighted card).
 */
export const BrandMark: React.FC<BrandMarkProps> = ({ className = 'w-7 h-7' }) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect x="0.75" y="0.75" width="30.5" height="30.5" rx="7.75" fill="#0F172A" stroke="#283548" strokeWidth="1.5" />
    {/* Left tall spatial card */}
    <rect x="7" y="7.5" width="6.5" height="17" rx="2" fill="#F8FAFC" />
    {/* Bottom-right wide card */}
    <rect x="15.5" y="16.5" width="9.5" height="8" rx="2" fill="#94A3B8" />
    {/* Top-right focal card */}
    <rect x="15.5" y="7.5" width="9.5" height="7" rx="2" fill="#6366F1" />
  </svg>
);
