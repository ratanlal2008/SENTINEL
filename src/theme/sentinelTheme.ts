/**
 * Shared Graphite + Orange design tokens and semantic status palette for SENTINEL.
 * Follows strict 60:30:10 distribution:
 * - 60% Primary Canvas: #111111
 * - 30% Structural Surfaces: #1C1C1C (sidebar/nav), #292929 (cards/panels), #383838 (borders)
 * - 10% Brand Accent: #F97316 (vibrant orange)
 */

export const SENTINEL_THEME = {
  brandName: 'SENTINEL',
  canvas: '#111111',
  sidebar: '#1C1C1C',
  surface: '#292929',
  surfaceInset: '#1A1A1A',
  surfaceHover: '#313131',
  border: '#383838',
  borderStrong: '#4A4A4A',
  accent: '#F97316',
  accentHover: '#FB923C',
  textPrimary: '#F5F5F5',
  textSecondary: '#B3B3B3',
  textMuted: '#8A8A8A',
} as const;

export const SEMANTIC_STATUS_COLORS = {
  operational: '#22C55E',
  success: '#22C55E',
  warning: '#F97316',
  critical: '#EF4444',
  information: '#3B82F6',
  unknown: '#9CA3AF',
} as const;

export const SENTINEL_CHART_THEME = {
  gridStroke: '#383838',
  axisTick: '#B3B3B3',
  tooltipBg: '#1C1C1C',
  tooltipBorder: '#383838',
  tooltipText: '#F5F5F5',
  series: {
    primary: '#F97316',
    operational: '#22C55E',
    warning: '#F97316',
    critical: '#EF4444',
    information: '#3B82F6',
    unknown: '#9CA3AF',
  },
} as const;

export type SemanticStatusKey = keyof typeof SEMANTIC_STATUS_COLORS;

export interface SemanticStatusSpec {
  key: SemanticStatusKey;
  label: string;
  hex: string;
  textClass: string;
  dotClass: string;
  badgeClass: string;
}

export const SEMANTIC_STATUS_SPECS: Record<SemanticStatusKey, SemanticStatusSpec> = {
  operational: {
    key: 'operational',
    label: 'Operational',
    hex: SEMANTIC_STATUS_COLORS.operational,
    textClass: 'text-[#22C55E]',
    dotClass: 'bg-[#22C55E]',
    badgeClass: 'bg-[#22C55E]/12 text-[#22C55E] border-[#22C55E]/35',
  },
  success: {
    key: 'success',
    label: 'Success',
    hex: SEMANTIC_STATUS_COLORS.success,
    textClass: 'text-[#22C55E]',
    dotClass: 'bg-[#22C55E]',
    badgeClass: 'bg-[#22C55E]/12 text-[#22C55E] border-[#22C55E]/35',
  },
  warning: {
    key: 'warning',
    label: 'Warning',
    hex: SEMANTIC_STATUS_COLORS.warning,
    textClass: 'text-[#F97316]',
    dotClass: 'bg-[#F97316]',
    badgeClass: 'bg-[#F97316]/14 text-[#F97316] border-[#F97316]/40',
  },
  critical: {
    key: 'critical',
    label: 'Critical',
    hex: SEMANTIC_STATUS_COLORS.critical,
    textClass: 'text-[#EF4444]',
    dotClass: 'bg-[#EF4444]',
    badgeClass: 'bg-[#EF4444]/14 text-[#EF4444] border-[#EF4444]/40',
  },
  information: {
    key: 'information',
    label: 'Information',
    hex: SEMANTIC_STATUS_COLORS.information,
    textClass: 'text-[#3B82F6]',
    dotClass: 'bg-[#3B82F6]',
    badgeClass: 'bg-[#3B82F6]/14 text-[#3B82F6] border-[#3B82F6]/35',
  },
  unknown: {
    key: 'unknown',
    label: 'Unknown',
    hex: SEMANTIC_STATUS_COLORS.unknown,
    textClass: 'text-[#9CA3AF]',
    dotClass: 'bg-[#9CA3AF]',
    badgeClass: 'bg-[#9CA3AF]/12 text-[#9CA3AF] border-[#9CA3AF]/30',
  },
};
