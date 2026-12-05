import React from 'react';

export type SentinelLogoVariant = 'primary' | 'compact' | 'login' | 'mark';

interface SentinelLogoProps {
  variant?: SentinelLogoVariant;
  subtitle?: string;
  size?: number;
  className?: string;
}

/**
 * Geometric SENTINEL vector emblem:
 * Minimalist graphite shield frame with an integrated orange telemetry pulse
 * and subtle circuit node, engineered for sharp legibility from 16px favicon to 56px login lockups.
 */
export const SentinelLogoMark: React.FC<{ size?: number; className?: string }> = ({
  size = 36,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    {/* Outer Graphite Housing */}
    <rect
      x="2"
      y="2"
      width="60"
      height="60"
      rx="14"
      fill="#1C1C1C"
      stroke="#383838"
      strokeWidth="2"
    />
    {/* Geometric Protection Shield */}
    <path
      d="M32 10L50 16.8V31.5C50 43.1 42.1 51.7 32 54.8C21.9 51.7 14 43.1 14 31.5V16.8L32 10Z"
      fill="#292929"
      stroke="#4A4A4A"
      strokeWidth="2"
      strokeLinejoin="round"
    />
    {/* Inner Precision Shield Facet */}
    <path
      d="M32 15.2L45.4 20.3V31.2C45.4 39.8 39.5 46.3 32 49C24.5 46.3 18.6 39.8 18.6 31.2V20.3L32 15.2Z"
      stroke="#F5F5F5"
      strokeOpacity="0.14"
      strokeWidth="1.25"
      strokeLinejoin="round"
    />
    {/* Top Sentinel Sensor Node */}
    <circle cx="32" cy="20.5" r="2.2" fill="#F97316" />
    {/* Vibrant Orange Monitoring Signal / Digital Pulse */}
    <path
      d="M19 33.2H24.6L28.1 25.4L32.8 40.6L36.5 31.4H45"
      stroke="#F97316"
      strokeWidth="3.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* Bottom Telemetry Anchor Node */}
    <circle cx="45" cy="31.4" r="2" fill="#F97316" />
  </svg>
);

export const SentinelLogo: React.FC<SentinelLogoProps> = ({
  variant = 'primary',
  subtitle,
  size,
  className = '',
}) => {
  if (variant === 'compact' || variant === 'mark') {
    return <SentinelLogoMark size={size ?? 36} className={className} />;
  }

  if (variant === 'login') {
    return (
      <div className={`inline-flex items-center gap-3.5 ${className}`}>
        <SentinelLogoMark size={size ?? 44} />
        <div className="min-w-0">
          <div className="text-[20px] font-bold tracking-[0.08em] text-[#F5F5F5] leading-none">
            SENTINEL
          </div>
          <div className="text-[12.5px] text-[#B3B3B3] mt-1 leading-tight">
            {subtitle ?? 'AI Security & Reliability Platform'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center gap-3 min-w-0 ${className}`}>
      <SentinelLogoMark size={size ?? 36} />
      <div className="min-w-0">
        <div className="text-[15.5px] font-bold tracking-[0.09em] text-[#F5F5F5] leading-tight truncate">
          SENTINEL
        </div>
        {subtitle !== '' && (
          <div className="text-[11.5px] text-[#B3B3B3] leading-tight mt-0.5 truncate">
            {subtitle ?? 'AI Operations Platform'}
          </div>
        )}
      </div>
    </div>
  );
};
