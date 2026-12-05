import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BrainCircuit,
  Crosshair,
  Globe,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  TrendingUp,
} from 'lucide-react';
import type { RealTimePredictionSnapshot } from '../../shared/types';
import { useSentinel } from '../../context/SentinelContext';

interface RealTimePredictionsPanelProps {
  predictions: RealTimePredictionSnapshot | null;
  compact?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  onOpenDebugger?: () => void;
}

const RISK_TONE: Record<
  RealTimePredictionSnapshot['overallRiskLevel'],
  { label: string; textClass: string; barClass: string }
> = {
  CRITICAL: { label: 'Critical Risk', textClass: 'text-[#EF4444]', barClass: 'bg-[#EF4444]' },
  HIGH: { label: 'Warning · Elevated Risk', textClass: 'text-[#F97316]', barClass: 'bg-[#F97316]' },
  MODERATE: { label: 'Warning · Moderate Risk', textClass: 'text-[#F97316]', barClass: 'bg-[#F97316]' },
  LOW: { label: 'Operational · Low Risk', textClass: 'text-[#22C55E]', barClass: 'bg-[#22C55E]' },
  BASELINE: { label: 'No Data · Baseline', textClass: 'text-[#9CA3AF]', barClass: 'bg-[#9CA3AF]' },
};

const ITEM_RISK_TEXT: Record<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW', string> = {
  CRITICAL: 'text-[#EF4444]',
  HIGH: 'text-[#F97316]',
  MEDIUM: 'text-[#F97316]',
  LOW: 'text-[#3B82F6]',
};

export const RealTimePredictionsPanel: React.FC<RealTimePredictionsPanelProps> = ({
  predictions,
  compact = false,
  onRefresh,
  refreshing = false,
  onOpenDebugger,
}) => {
  const { navigateToIncident, setActiveNav } = useSentinel();

  if (!predictions) {
    return (
      <section className="surface-card p-6">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-[19px] font-semibold text-[#F5F5F5]">
              Real-Time Error Predictions
            </h2>
            <p className="text-[13.5px] text-[#B3B3B3]">
              Synchronizing live incident telemetry, SQLite operational memory, and debugger reports...
            </p>
          </div>
        </div>
      </section>
    );
  }

  const riskMeta = RISK_TONE[predictions.overallRiskLevel];
  const visibleItems = compact ? predictions.predictions.slice(0, 3) : predictions.predictions;
  const sources = predictions.connectedSourcesSummary;

  return (
    <section
      aria-label="Real-Time Error Predictions"
      className="surface-card p-6 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <TrendingUp className="w-5 h-5 text-[#F97316] shrink-0" />
            <h2 className="text-[19px] font-semibold text-[#F5F5F5] tracking-tight">
              Real-Time Error Predictions
            </h2>
            <span className="text-[13px] text-[#8A8A8A]">·</span>
            <span className={`text-[13px] font-semibold ${riskMeta.textClass}`}>
              {riskMeta.label} ({predictions.riskScore}/100)
            </span>
          </div>
          <p className="text-[13.5px] text-[#B3B3B3] max-w-3xl leading-relaxed">
            {predictions.honestyNotice}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {onOpenDebugger && (
            <button
              type="button"
              onClick={onOpenDebugger}
              className="btn-secondary-tactile px-3.5 h-9 rounded-[9px] text-[13px] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>Open Debugger</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh real-time error predictions"
              className="btn-secondary-tactile w-9 h-9 rounded-[9px] inline-flex items-center justify-center"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* Connected Real-Time Signal Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 py-3 px-4 rounded-[10px] bg-[#1A1A1A] border border-[#383838] text-[13px]">
        <div>
          <div className="text-[#B3B3B3] text-[12px]">Tracked Incidents</div>
          <div className="font-mono tabular-nums font-semibold text-[#F5F5F5] text-[16px] mt-0.5">
            {sources.incidentsTracked}
          </div>
        </div>
        <div>
          <div className="text-[#B3B3B3] text-[12px]">SQLite Memory</div>
          <div className="font-mono tabular-nums font-semibold text-[#F5F5F5] text-[16px] mt-0.5">
            {sources.sqliteMemoryRecords}
          </div>
        </div>
        <div>
          <div className="text-[#B3B3B3] text-[12px]">Web Debugger</div>
          <div className="font-mono tabular-nums font-semibold text-[#F97316] text-[16px] mt-0.5">
            {sources.webDebuggerSessions}
          </div>
        </div>
        <div>
          <div className="text-[#B3B3B3] text-[12px]">Android Debugger</div>
          <div className="font-mono tabular-nums font-semibold text-[#F97316] text-[16px] mt-0.5">
            {sources.androidDebuggerSessions}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1">
          <div className="text-[#B3B3B3] text-[12px]">24h Velocity</div>
          <div className="font-mono tabular-nums font-semibold text-[#F5F5F5] text-[16px] mt-0.5">
            {predictions.activeIncidentVelocityPerHour}/hr
          </div>
        </div>
      </div>

      {/* Predictions List or Honest Baseline Empty State */}
      {visibleItems.length === 0 ? (
        <div className="p-5 rounded-[10px] bg-[#1A1A1A] border border-[#383838] flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="text-[14.5px] font-medium text-[#F5F5F5]">
              No recurring failure forecasts detected
            </div>
            <p className="text-[13.5px] text-[#B3B3B3]">
              Upload Web error logs, run a Website URL check, or analyze an Android bug report to activate real-time cross-platform error forecasting.
            </p>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-[#383838] border-t border-[#383838]">
          {visibleItems.map((item) => {
            const PlatformIcon =
              item.platform === 'ANDROID'
                ? Smartphone
                : item.platform === 'WEB'
                  ? Globe
                  : Activity;

            return (
              <div
                key={item.id}
                className="py-4 first:pt-4 last:pb-1 flex flex-col lg:flex-row lg:items-start justify-between gap-4"
              >
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex items-center gap-2.5 flex-wrap text-[13px]">
                    <PlatformIcon className="w-4 h-4 text-[#B3B3B3] shrink-0" />
                    <span className={`font-semibold ${ITEM_RISK_TEXT[item.riskLevel]}`}>
                      {item.riskLevel}
                    </span>
                    <span className="text-[#8A8A8A]">·</span>
                    <span className="font-mono tabular-nums text-[#F5F5F5]">
                      {item.likelihoodPct}% likelihood
                    </span>
                    <span className="text-[#8A8A8A]">·</span>
                    <span className="text-[#B3B3B3]">{item.timeHorizon}</span>
                    <span className="text-[#8A8A8A]">·</span>
                    <span className="font-mono tabular-nums text-[#B3B3B3]">
                      n={item.basedOnSampleSize}
                    </span>
                  </div>

                  <h3 className="text-[15.5px] font-semibold text-[#F5F5F5] leading-snug">
                    {item.title}
                  </h3>

                  <p className="text-[13.5px] text-[#B3B3B3] leading-relaxed">
                    {item.rationale}
                  </p>

                  {!compact && item.earlyWarningSignals.length > 0 && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-[#B3B3B3] pt-0.5">
                      {item.earlyWarningSignals.map((sig, idx) => (
                        <span key={idx} className="inline-flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-[#F97316]/80 shrink-0" />
                          <span>{sig}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Connected Sentinel Handoffs */}
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {item.relatedIncidentIds[0] ? (
                    <button
                      type="button"
                      onClick={() => navigateToIncident('hawkeye', item.relatedIncidentIds[0])}
                      className="btn-secondary-tactile px-3 h-9 rounded-[9px] text-[12.5px] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Crosshair className="w-3.5 h-3.5 text-[#F97316]" />
                      <span>Investigate in HAWKEYE</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveNav('learning-agent')}
                      className="btn-secondary-tactile px-3 h-9 rounded-[9px] text-[12.5px] inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <BrainCircuit className="w-3.5 h-3.5 text-[#F97316]" />
                      <span>Learning Agent</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
