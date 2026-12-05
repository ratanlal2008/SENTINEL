import React from 'react';
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  Bug,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileWarning,
  HelpCircle,
  History,
  LayoutDashboard,
  Plug,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { type NavSection, useSentinel } from '../context/SentinelContext';
import { SentinelLogo } from './SentinelLogo';

export const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  breadcrumbGroup: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', breadcrumbGroup: 'Overview', icon: LayoutDashboard },
  { id: 'sentinel-ai', label: 'Sentinel AI', breadcrumbGroup: 'Assistant', icon: Sparkles },
  { id: 'application-debugger', label: 'Application Debugger', breadcrumbGroup: 'Diagnostics', icon: Bug },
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
      ? 'Operational'
      : sseStatus === 'RECONNECTING'
        ? 'Warning · Reconnecting'
        : 'Unknown · Offline';

  const connectionTone =
    sseStatus === 'CONNECTED'
      ? 'text-[#22C55E]'
      : sseStatus === 'RECONNECTING'
        ? 'text-[#F97316]'
        : 'text-[#9CA3AF]';

  const connectionIcon =
    sseStatus === 'CONNECTED' ? (
      <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0" aria-hidden="true" />
    ) : sseStatus === 'RECONNECTING' ? (
      <AlertTriangle className="w-3.5 h-3.5 text-[#F97316] shrink-0" aria-hidden="true" />
    ) : (
      <HelpCircle className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" aria-hidden="true" />
    );

  const renderSidebarBody = (isCompact: boolean) => (
    <div className="flex flex-col h-full bg-[#1C1C1C] border-r border-[#383838] select-none">
      {/* Brand Header */}
      <div
        className={`h-16 flex items-center border-b border-[#383838] shrink-0 ${
          isCompact ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="flex items-center text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316] rounded-lg"
          title="SENTINEL"
          aria-label="SENTINEL Home"
        >
          <SentinelLogo variant={isCompact ? 'compact' : 'primary'} />
        </button>

        {mobileOpen && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden p-2 rounded-lg text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929] transition-colors"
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
              } h-[42px] rounded-[10px] text-[14px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316] ${
                isActive
                  ? 'bg-[#F97316]/14 text-[#F5F5F5] border border-[#F97316]/35'
                  : 'text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929] border border-transparent'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                    isActive
                      ? 'text-[#F97316]'
                      : 'text-[#8A8A8A] group-hover:text-[#F5F5F5]'
                  }`}
                />
                {!isCompact && <span className="truncate">{item.label}</span>}
              </span>

              {!isCompact && isHawkeyeRunning && (
                <span className="text-[11px] font-medium text-[#3B82F6] shrink-0">Running</span>
              )}
              {!isCompact && isHawkeyeOff && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#F97316] shrink-0">
                  <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                  Paused
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Backend Event Stream Status + Desktop Collapse Toggle */}
      <div className="p-3 border-t border-[#383838] space-y-2 shrink-0">
        <div
          className={`flex items-center ${
            isCompact ? 'justify-center py-2' : 'justify-between px-3 py-2.5'
          } rounded-[10px] bg-[#111111] border border-[#383838]`}
          title={`Event stream status: ${connectionLabel}`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {connectionIcon}
            {!isCompact && (
              <div className="min-w-0">
                <div className={`text-[12.5px] font-medium leading-tight truncate ${connectionTone}`}>
                  {connectionLabel}
                </div>
                <div className="text-[11px] text-[#8A8A8A] leading-tight mt-0.5 truncate">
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
          } h-9 rounded-[10px] text-[13px] text-[#B3B3B3] hover:text-[#F5F5F5] hover:bg-[#292929] transition-colors`}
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
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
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
