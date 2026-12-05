import React from 'react';
import {
  Crosshair,
  FileSearch,
  History,
  LayoutDashboard,
  Plug,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { type NavSection, useSentinel } from '../context/SentinelContext';

export const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'sentinel-ai', label: 'Sentinel AI', icon: Sparkles },
  { id: 'live-monitoring', label: 'Live Monitoring', icon: Radio },
  { id: 'error-logs', label: 'Error Logs', icon: FileSearch },
  { id: 'hawkeye', label: 'HAWKEYE', icon: Crosshair },
  { id: 'fix-history', label: 'Fix History', icon: History },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'settings', label: 'Settings', icon: Settings },
];

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ mobileOpen, onCloseMobile }) => {
  const { activeNav, setActiveNav, operatingMode, setOperatingMode, sseStatus, hawkeyeStatus } = useSentinel();

  const handleSelect = (id: NavSection) => {
    setActiveNav(id);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex flex-col h-full bg-[#0B1222] border-r border-slate-800/80">
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800/80 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-md bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-sky-400" />
          </div>
          <span className="font-display font-bold text-base tracking-tight text-slate-100 whitespace-nowrap truncate">
            Project Sentinel
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100 rounded-md"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Operating Mode Segmented Control */}
      <div className="px-4 py-3 border-b border-slate-800/80">
        <div className="text-xs text-slate-400 mb-2 flex items-center justify-between">
          <span>Operating Mode</span>
          <span className={`font-mono text-[11px] font-medium ${operatingMode === 'DEMO' ? 'text-amber-400' : 'text-emerald-400'}`}>
            {operatingMode}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1 p-1 bg-[#070C17] rounded-md border border-slate-800/80" role="group" aria-label="Operating Mode">
          <button
            type="button"
            onClick={() => setOperatingMode('DEMO')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              operatingMode === 'DEMO'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Demo Mode
          </button>
          <button
            type="button"
            onClick={() => setOperatingMode('LIVE')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              operatingMode === 'LIVE'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Live Mode
          </button>
        </div>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Primary Navigation" className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.id;
          const isHawkeye = item.id === 'hawkeye';
          const hawkeyeEnabled = hawkeyeStatus?.enabled ?? true;
          const hawkeyeRunning = hawkeyeStatus?.runtimeStatus === 'RUNNING';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors text-left whitespace-nowrap ${
                isActive
                  ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-sky-400' : 'text-slate-500'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {isHawkeye && (
                <span
                  aria-label={hawkeyeRunning ? 'HAWKEYE running' : hawkeyeEnabled ? 'HAWKEYE enabled' : 'HAWKEYE disabled'}
                  title={hawkeyeRunning ? 'HAWKEYE running' : hawkeyeEnabled ? 'HAWKEYE enabled' : 'HAWKEYE disabled'}
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    hawkeyeRunning
                      ? 'bg-cyan-400 animate-pulse'
                      : hawkeyeEnabled
                        ? 'bg-emerald-400'
                        : 'bg-amber-400'
                  }`}
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Real SSE Stream Connection Status */}
      <div className="px-4 py-3 border-t border-slate-800/80 text-xs text-slate-400 flex items-center justify-between">
        <span>Event Stream</span>
        <span className="inline-flex items-center gap-1.5 font-mono">
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full ${
              sseStatus === 'CONNECTED'
                ? 'bg-emerald-400'
                : sseStatus === 'RECONNECTING'
                  ? 'bg-amber-400'
                  : 'bg-red-400'
            }`}
          />
          <span
            className={
              sseStatus === 'CONNECTED'
                ? 'text-emerald-400'
                : sseStatus === 'RECONNECTING'
                  ? 'text-amber-400'
                  : 'text-red-400'
            }
          >
            {sseStatus}
          </span>
        </span>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">{navContent}</aside>
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-full z-10">{navContent}</aside>
        </div>
      )}
    </>
  );
};
