import React, { useState, useEffect } from 'react';
import {
  ClipboardList,
  FileSpreadsheet,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Car,
  Users,
  ShieldCheck,
  BarChart3,
  CalendarDays,
} from 'lucide-react';
import { WorkspaceModuleType, FisConnectionMode } from '../types/doctrack';

interface WorkspaceSidebarProps {
  activeModule: WorkspaceModuleType;
  onSelectModule: (module: WorkspaceModuleType) => void;
  totalTasksCount: number;
  tasksToReceiveCount: number;
  fisConnectionMode?: FisConnectionMode;
  isSuperAdmin?: boolean;
  canAccessRegionalConfig?: boolean;
  onOpenRegionalOverview?: () => void;
  onOpenUserManagement?: () => void;
  onOpenSystemLogs?: () => void;
  pendingUsersCount?: number;
}

const SIDEBAR_COLLAPSED_KEY = 'froo_workspace_sidebar_collapsed_v1';

export const WorkspaceSidebar: React.FC<WorkspaceSidebarProps> = ({
  activeModule,
  onSelectModule,
  totalTasksCount,
  isSuperAdmin = false,
  canAccessRegionalConfig = false,
  onOpenRegionalOverview,
  onOpenUserManagement,
  onOpenSystemLogs,
  pendingUsersCount = 0,
}) => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(isCollapsed));
    } catch {
      // Ignore storage error
    }
  }, [isCollapsed]);

  return (
    <aside
      className={`hidden md:flex flex-col shrink-0 self-start sticky top-6 mt-6 ml-4 lg:ml-6 bg-white rounded-xl border border-slate-200 shadow-xs transition-all duration-200 select-none overflow-hidden ${
        isCollapsed ? 'w-[68px]' : 'w-60'
      }`}
    >
      {/* Top Workspace Section Header */}
      <div className="px-3.5 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
        {!isCollapsed && (
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 truncate">
            FROO Workspaces
          </span>
        )}
        <button
          type="button"
          onClick={() => setIsCollapsed((prev) => !prev)}
          className={`p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer ${
            isCollapsed ? 'mx-auto' : ''
          }`}
          title={isCollapsed ? 'Expand workspace sidebar' : 'Collapse workspace sidebar'}
        >
          {isCollapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Primary Workspace Navigation (Activity Calendar First as Default Home) */}
      <nav className="p-2.5 space-y-1">
        {/* 1. Activity Calendar (Default Home) */}
        <button
          type="button"
          onClick={() => onSelectModule('CALENDAR')}
          title="Activity Calendar"
          className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left text-xs font-semibold transition cursor-pointer border ${
            activeModule === 'CALENDAR'
              ? 'bg-emerald-50/90 text-[#056839] border-emerald-200 shadow-2xs'
              : 'bg-white text-slate-700 border-transparent hover:bg-slate-50 hover:text-slate-900'
          } ${isCollapsed ? 'justify-center px-0' : ''}`}
        >
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
              activeModule === 'CALENDAR'
                ? 'bg-[#056839] text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            <CalendarDays className="w-4 h-4" />
          </div>

          {!isCollapsed && (
            <span className="flex-1 min-w-0 truncate font-bold">Activity Calendar</span>
          )}
        </button>

        {/* 2. Task Tracker */}
        <button
          type="button"
          onClick={() => onSelectModule('TASKS')}
          title="Task Tracker"
          className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left text-xs font-semibold transition cursor-pointer border ${
            activeModule === 'TASKS'
              ? 'bg-emerald-50/90 text-[#056839] border-emerald-200 shadow-2xs'
              : 'bg-white text-slate-700 border-transparent hover:bg-slate-50 hover:text-slate-900'
          } ${isCollapsed ? 'justify-center px-0' : ''}`}
        >
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
              activeModule === 'TASKS'
                ? 'bg-[#056839] text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
          </div>

          {!isCollapsed && (
            <div className="flex-1 min-w-0 flex items-center justify-between gap-1.5">
              <span className="truncate font-bold">Task Tracker</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                  activeModule === 'TASKS'
                    ? 'bg-emerald-100 text-[#056839]'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {totalTasksCount}
              </span>
            </div>
          )}
        </button>

        {/* 3. DTN Integration */}
        <button
          type="button"
          onClick={() => onSelectModule('FIS_DOCTRACK')}
          title="DTN Integration"
          className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left text-xs font-semibold transition cursor-pointer border ${
            activeModule === 'FIS_DOCTRACK'
              ? 'bg-emerald-50/90 text-[#056839] border-emerald-200 shadow-2xs'
              : 'bg-white text-slate-700 border-transparent hover:bg-slate-50 hover:text-slate-900'
          } ${isCollapsed ? 'justify-center px-0' : ''}`}
        >
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
              activeModule === 'FIS_DOCTRACK'
                ? 'bg-[#056839] text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
          </div>

          {!isCollapsed && (
            <span className="flex-1 min-w-0 truncate font-bold">DTN Integration</span>
          )}
        </button>

        {/* 4. Regional Configuration */}
        {canAccessRegionalConfig && (
          <button
            type="button"
            onClick={() => onSelectModule('REGIONAL_CONFIG')}
            title="Regional Configuration"
            className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left text-xs font-semibold transition cursor-pointer border ${
              activeModule === 'REGIONAL_CONFIG'
                ? 'bg-emerald-50/90 text-[#056839] border-emerald-200 shadow-2xs'
                : 'bg-white text-slate-700 border-transparent hover:bg-slate-50 hover:text-slate-900'
            } ${isCollapsed ? 'justify-center px-0' : ''}`}
          >
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                activeModule === 'REGIONAL_CONFIG'
                  ? 'bg-[#056839] text-white'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              <Car className="w-4 h-4" />
            </div>

            {!isCollapsed && (
              <span className="flex-1 min-w-0 truncate font-bold">Regional Configuration</span>
            )}
          </button>
        )}

        {/* 5. System Configuration */}
        {isSuperAdmin && (
          <button
            type="button"
            onClick={() => onSelectModule('SYSTEM_CONFIG')}
            title="System Configuration"
            className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left text-xs font-semibold transition cursor-pointer border ${
              activeModule === 'SYSTEM_CONFIG'
                ? 'bg-emerald-50/90 text-[#056839] border-emerald-200 shadow-2xs'
                : 'bg-white text-slate-700 border-transparent hover:bg-slate-50 hover:text-slate-900'
            } ${isCollapsed ? 'justify-center px-0' : ''}`}
          >
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                activeModule === 'SYSTEM_CONFIG'
                  ? 'bg-[#056839] text-white'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              <Settings className="w-4 h-4" />
            </div>

            {!isCollapsed && (
              <span className="flex-1 min-w-0 truncate font-bold">System Configuration</span>
            )}
          </button>
        )}

        {/* Divider for Oversight & Administration */}
        <div className="my-2 border-t border-slate-100" />

        {/* 6. Regional Workload */}
        {onOpenRegionalOverview && (
          <button
            type="button"
            onClick={onOpenRegionalOverview}
            title="Regional Workload"
            className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left text-xs font-semibold transition cursor-pointer border bg-white text-slate-700 border-transparent hover:bg-slate-50 hover:text-slate-900 ${
              isCollapsed ? 'justify-center px-0' : ''
            }`}
          >
            <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-slate-100 text-slate-600">
              <BarChart3 className="w-4 h-4" />
            </div>

            {!isCollapsed && (
              <span className="flex-1 min-w-0 truncate font-bold">Regional Workload</span>
            )}
          </button>
        )}

        {/* 7. Users & Access (Admin & Superadmin) */}
        {isSuperAdmin && onOpenUserManagement && (
          <button
            type="button"
            onClick={onOpenUserManagement}
            title="Users & Access"
            className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left text-xs font-semibold transition cursor-pointer border bg-white text-slate-700 border-transparent hover:bg-slate-50 hover:text-slate-900 relative ${
              isCollapsed ? 'justify-center px-0' : ''
            }`}
          >
            <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-slate-100 text-[#056839] relative">
              <Users className="w-4 h-4" />
              {isCollapsed && pendingUsersCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-white text-[9px] font-bold flex items-center justify-center leading-none">
                  {pendingUsersCount}
                </span>
              )}
            </div>

            {!isCollapsed && (
              <div className="flex-1 min-w-0 flex items-center justify-between gap-1.5">
                <span className="truncate font-bold">Users &amp; Access</span>
                {pendingUsersCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold leading-none tabular-nums">
                    {pendingUsersCount}
                  </span>
                )}
              </div>
            )}
          </button>
        )}

        {/* 8. Audit Logs (Admin & Superadmin) */}
        {isSuperAdmin && onOpenSystemLogs && (
          <button
            type="button"
            onClick={onOpenSystemLogs}
            title="Audit Logs"
            className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-left text-xs font-semibold transition cursor-pointer border bg-white text-slate-700 border-transparent hover:bg-slate-50 hover:text-slate-900 ${
              isCollapsed ? 'justify-center px-0' : ''
            }`}
          >
            <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-slate-100 text-blue-600">
              <ShieldCheck className="w-4 h-4" />
            </div>

            {!isCollapsed && (
              <span className="flex-1 min-w-0 truncate font-bold">Audit Logs</span>
            )}
          </button>
        )}
      </nav>
    </aside>
  );
};
