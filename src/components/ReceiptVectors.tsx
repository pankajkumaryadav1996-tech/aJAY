import React from 'react';

export const CashNoteIcon: React.FC<{ className?: string }> = ({
  className = 'w-8 h-8',
}) => (
  <svg
    viewBox="0 0 36 26"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect x="1" y="1" width="34" height="24" rx="2.5" fill="#BFE8B6" stroke="#85C77A" strokeWidth="1.2" />
    <rect x="4" y="4" width="28" height="18" rx="1.5" stroke="#539E48" strokeWidth="1.2" fill="#DDF3D7" />
    <circle cx="18" cy="13" r="4.5" stroke="#448F3A" strokeWidth="1.4" fill="#BFE8B6" />
    <circle cx="7.5" cy="13" r="1.2" fill="#539E48" />
    <circle cx="28.5" cy="13" r="1.2" fill="#539E48" />
  </svg>
);

export const CompactAcCarIllustration: React.FC<{ className?: string }> = ({
  className = 'w-[72px] h-[72px]',
}) => (
  <svg
    viewBox="0 0 80 80"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* Subtle ground shadow */}
    <ellipse cx="40" cy="59" rx="28" ry="4.5" fill="#E5E7EB" />
    {/* Snowflake AC indicator top-right */}
    <g stroke="#111827" strokeWidth="1.8" strokeLinecap="round">
      <line x1="65" y1="12" x2="65" y2="24" />
      <line x1="59.8" y1="15" x2="70.2" y2="21" />
      <line x1="70.2" y1="15" x2="59.8" y2="21" />
    </g>
    {/* Car body */}
    <path
      d="M14 47.5C14 44.5 15.8 41.5 19.5 40.2L26 31.8C27.8 29.4 30.8 28 34 28H48.5C52 28 55 29.8 57.2 32.8L62.5 39.8C65.5 40.8 67 43.2 67 46.5V52.5C67 54 65.8 55 64.2 55H16.8C15.2 55 14 54 14 52.5V47.5Z"
      fill="#F3F4F6"
      stroke="#1F2937"
      strokeWidth="1.7"
    />
    {/* Roof & cabin windows */}
    <path
      d="M27.5 39.5L31.5 32.5H46.5L52 39.5H27.5Z"
      fill="#374151"
      stroke="#1F2937"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
    <line x1="39.5" y1="32.5" x2="39.5" y2="39.5" stroke="#D1D5DB" strokeWidth="1.3" />
    {/* Headlight */}
    <path d="M14.8 44.5H19.5L18.5 47.5H14.5V44.5Z" fill="#FDE68A" stroke="#1F2937" strokeWidth="1" />
    {/* Wheels */}
    <circle cx="24.5" cy="54.5" r="6" fill="#1F2937" />
    <circle cx="24.5" cy="54.5" r="2.7" fill="#D1D5DB" />
    <circle cx="55.5" cy="54.5" r="6" fill="#1F2937" />
    <circle cx="55.5" cy="54.5" r="2.7" fill="#D1D5DB" />
  </svg>
);

export const ParcelBikeIllustration: React.FC<{ className?: string }> = ({
  className = 'w-[72px] h-[72px]',
}) => (
  <svg
    viewBox="0 0 80 80"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <ellipse cx="40" cy="60" rx="27" ry="4" fill="#E5E7EB" />
    {/* Rear parcel box */}
    <rect x="46" y="29" width="16" height="13" rx="2" fill="#D97706" stroke="#1F2937" strokeWidth="1.6" />
    <line x1="46" y1="34" x2="62" y2="34" stroke="#92400E" strokeWidth="1.2" />
    {/* Scooter frame */}
    <path
      d="M22 49L27 32H33L31 44H49L56 49"
      stroke="#1F2937"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Front shield & seat */}
    <path
      d="M24 34C21.5 39 20 44 21 49H28L30 34H24Z"
      fill="#F3F4F6"
      stroke="#1F2937"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <path d="M35 41H48L46 45H35V41Z" fill="#374151" />
    {/* Handlebar */}
    <path d="M26 32L23 28H29" stroke="#1F2937" strokeWidth="2" strokeLinecap="round" />
    {/* Wheels */}
    <circle cx="22.5" cy="53" r="6.5" fill="#1F2937" />
    <circle cx="22.5" cy="53" r="3" fill="#E5E7EB" />
    <circle cx="56" cy="53" r="6.5" fill="#1F2937" />
    <circle cx="56" cy="53" r="3" fill="#E5E7EB" />
  </svg>
);

export const PickupMarkerIcon: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="5" stroke="#000000" strokeWidth="4.2" fill="#FFFFFF" />
  </svg>
);

export const DropMarkerIcon: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect x="2" y="2" width="12" height="12" stroke="#000000" strokeWidth="4.2" fill="#FFFFFF" />
  </svg>
);

export const HelpBadgeIcon: React.FC<{ className?: string }> = ({
  className = 'w-[15px] h-[15px]',
}) => (
  <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
    <circle cx="8" cy="8" r="7.5" fill="#6B6B6B" />
    <path
      d="M6.25 6.1C6.25 5.13 7.03 4.45 8.05 4.45C9.04 4.45 9.75 5.08 9.75 5.97C9.75 6.66 9.37 7.12 8.71 7.52C8.16 7.86 7.95 8.15 7.95 8.7V9.1"
      stroke="#FFFFFF"
      strokeWidth="1.45"
      strokeLinecap="round"
    />
    <circle cx="8" cy="11.35" r="0.85" fill="#FFFFFF" />
  </svg>
);
