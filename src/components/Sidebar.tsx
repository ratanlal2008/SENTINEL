import React from 'react';
import {
  Activity,
  BrainCircuit,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileWarning,
  History,
  LayoutDashboard,
  Plug,
  Settings,
  Shield,
  Sparkles,
  X,
} from 'lucide-react';
import { type NavSection, useSentinel } from '../context/SentinelContext';

export const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  breadcrumbGroup: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', breadcrumbGroup: 'Overview', icon: LayoutDashboard },
  { id: 'sentinel-ai', label: 'Sentinel AI', breadcrumbGroup: 'Assistant', icon: Sparkles },
  { id: 'live-monitoring', label: 'Live Monitoring', breadcrumbGroup: 'Operations', icon: Activity },
  { id: 'error-logs', label: 'Error Logs', breadcrumbGroup: 'Operations', icon: FileWarning },
  { id: 'hawkeye', label: 'HAWKEYE', breadcrumbGroup: 'Autonomous Recovery', icon: Crosshair },
  { id: 'learning-agent', label: 'Learning Agent', breadcrumbGroup: 'Intelligence', icon: BrainCircuit },
  { id: 'fix-history', label: 'Fix History', breadcrumbGroup: 'Records', icon: History },
  { id: 'integrations', label: 'Integrations', breadcrumbGroup: 'Platform', icon: Plug },
  { id: 'settings', label: 'Settings', breadcrumbGroup: 'Platform', icon: Settings },
];

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}) => {
  const { activeNav, setActiveNav, sseStatus, hawkeyeStatus } = useSentinel();

  const handleSelect = (id: NavSection) => {
    setActiveNav(id);
    onCloseMobile();
  };

  const connectionLabel =
    sseStatus === 'CONNECTED'
      ? 'Connected'
      : sseStatus === 'RECONNECTING'
        ? 'Connection issue'
        : 'Disconnected';

  const connectionDot =
    sseStatus === 'CONNECTED'
      ? 'bg-emerald-400'
      : sseStatus === 'RECONNECTING'
        ? 'bg-amber-400'
        : 'bg-red-400';

  const connectionTone =
    sseStatus === 'CONNECTED'
      ? 'text-emerald-400'
      : sseStatus === 'RECONNECTING'
        ? 'text-amber-300'
        : 'text-red-400';

  const renderSidebarBody = (isCompact: boolean) => (
    <div className="flex flex-col h-full bg-[#0D1524] border-r border-slate-800/75 select-none">
      {/* Brand Header */}
      <div
        className={`h-16 flex items-center border-b border-slate-800/70 shrink-0 ${
          isCompact ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="flex items-center gap-3 text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16B9F4] rounded-lg"
          title="Project Sentinel"
        >
          <div className="w-9 h-9 rounded-[10px] bg-gradient-to-b from-[#16B9F4]/20 to-[#16B9F4]/8 border border-[#16B9F4]/35 flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
            <Shield className="w-[18px] h-[18px] text-[#16B9F4]" />
          </div>
          {!isCompact && (
            <div className="min-w-0">
              <div className="text-[15px] font-semibold tracking-tight text-[#F1F5FA] truncate">
                Project Sentinel
              </div>
              <div className="text-[12px] text-[#94A3B8] truncate">AI Operations Platform</div>
            </div>
          )}
        </button>

        {mobileOpen && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Navigation Items */}
      <nav
        aria-label="Primary Navigation"
        className={`flex-1 overflow-y-auto py-4 space-y-1.5 ${isCompact ? 'px-2.5' : 'px-3'}`}
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.id;
          const isHawkeyeRunning = item.id === 'hawkeye' && hawkeyeStatus?.runtimeStatus === 'RUNNING';
          const isHawkeyeOff = item.id === 'hawkeye' && hawkeyeStatus?.enabled === false;

          return (
            <button
              key={item.id}
              type="button"
              data-nav-id={item.id}
              onClick={() => handleSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
              title={isCompact ? item.label : undefined}
              className={`group relative w-full flex items-center ${
                isCompact ? 'justify-center px-0' : 'justify-between px-3.5'
              } h-[42px] rounded-[10px] text-[14px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16B9F4] ${
                isActive
                  ? 'bg-[#17243A] text-[#F1F5FA] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] border border-slate-700/60'
                  : 'text-[#94A3B8] hover:text-[#F1F5FA] hover:bg-[#121D30]/80 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                    isActive
                      ? item.id === 'sentinel-ai' || item.id === 'learning-agent'
                        ? 'text-[#8B7CFF]'
                        : 'text-[#16B9F4]'
                      : 'text-[#64748B] group-hover:text-slate-300'
                  }`}
                />
                {!isCompact && <span className="truncate">{item.label}</span>}
              </span>

              {!isCompact && isHawkeyeRunning && (
                <span className="w-2 h-2 rounded-full bg-[#16B9F4] shrink-0" title="HAWKEYE running" />
              )}
              {!isCompact && isHawkeyeOff && (
                <span className="text-[11px] font-mono text-amber-300/90 shrink-0">Paused</span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Backend Connection Status + Desktop Collapse Toggle */}
      <div className="p-3 border-t border-slate-800/70 space-y-2 shrink-0">
        <div
          className={`flex items-center ${
            isCompact ? 'justify-center py-2' : 'justify-between px-3 py-2.5'
          } rounded-[10px] bg-[#09101D] border border-slate-800/80`}
          title={`Backend status: ${connectionLabel}`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className={`w-2 h-2 rounded-full shrink-0 ${connectionDot}`} aria-hidden="true" />
            {!isCompact && (
              <div className="min-w-0">
                <div className={`text-[13px] font-medium leading-tight truncate ${connectionTone}`}>
                  {connectionLabel}
                </div>
                <div className="text-[11px] text-[#64748B] leading-tight mt-0.5 truncate">
                  Real-time event stream
                </div>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          data-testid="sidebar-collapse-toggle"
          aria-label={collapsed ? 'Expand sidebar navigation' : 'Collapse sidebar navigation'}
          className={`hidden lg:flex w-full items-center ${
            isCompact ? 'justify-center' : 'justify-between px-3'
          } h-9 rounded-[10px] text-[13px] text-[#94A3B8] hover:text-[#F1F5FA] hover:bg-[#121D30] transition-colors`}
        >
          {!isCompact && <span>Collapse sidebar</span>}
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-[width] duration-200 ease-out ${
          collapsed ? 'w-[74px]' : 'w-[252px]'
        }`}
      >
        <div className="sticky top-0 h-screen">{renderSidebarBody(collapsed)}</div>
      </aside>

      {/* Mobile Slide-Out Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div
            className="fixed inset-0 bg-[#040710]/75 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 w-[272px] max-w-[85vw] h-full shadow-2xl">
            {renderSidebarBody(false)}
          </div>
        </div>
      )}
    </>
  );
};
