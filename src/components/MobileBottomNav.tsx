import React from 'react';
import { CalendarDays, UserCheck, Inbox, Plus } from 'lucide-react';
import { TaskViewType } from './TaskViewTabs';
import { WorkspaceModuleType } from '../types/doctrack';

interface MobileBottomNavProps {
  activeWorkspaceModule: WorkspaceModuleType;
  activeView: TaskViewType;
  onSelectCalendar: () => void;
  onSelectView: (view: TaskViewType) => void;
  onCreateTask: () => void;
  myTasksCount: number;
  tasksToReceiveCount: number;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeWorkspaceModule,
  activeView,
  onSelectCalendar,
  onSelectView,
  onCreateTask,
  myTasksCount,
  tasksToReceiveCount,
}) => {
  const isCalendarActive = activeWorkspaceModule === 'CALENDAR';
  const isMyTasksActive = activeWorkspaceModule === 'TASKS' && activeView === 'MY_TASKS';
  const isToReceiveActive =
    activeWorkspaceModule === 'TASKS' && activeView === 'TASKS_TO_RECEIVE';

  return (
    <nav
      aria-label="Mobile workspace navigation"
      className="fixed bottom-0 left-0 right-0 z-30 md:hidden bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe shadow-[0_-4px_18px_rgba(15,23,42,0.06)]"
    >
      <div className="grid grid-cols-4 items-center h-[60px] px-1">
        {/* 1. Activity Calendar (Default Home) */}
        <button
          type="button"
          onClick={onSelectCalendar}
          className={`relative flex flex-col items-center justify-center h-full min-h-[44px] rounded-lg transition-colors cursor-pointer active:scale-95 ${
            isCalendarActive ? 'text-[#056839]' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          {isCalendarActive && (
            <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-[#056839]" />
          )}
          <CalendarDays className="w-5 h-5" />
          <span
            className={`text-[10.5px] mt-1 tracking-tight whitespace-nowrap ${
              isCalendarActive ? 'font-bold text-[#056839]' : 'font-medium text-slate-600'
            }`}
          >
            Calendar
          </span>
        </button>

        {/* 2. My Tasks */}
        <button
          type="button"
          onClick={() => onSelectView('MY_TASKS')}
          className={`relative flex flex-col items-center justify-center h-full min-h-[44px] rounded-lg transition-colors cursor-pointer active:scale-95 ${
            isMyTasksActive ? 'text-[#056839]' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          {isMyTasksActive && (
            <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-[#056839]" />
          )}
          <div className="relative">
            <UserCheck className="w-5 h-5" />
            <span
              className={`absolute -top-1.5 -right-3.5 min-w-[18px] h-[16px] px-1 rounded-full text-[10px] font-bold tabular-nums flex items-center justify-center leading-none border ${
                isMyTasksActive
                  ? 'bg-[#056839] text-white border-white'
                  : 'bg-slate-200 text-slate-700 border-white'
              }`}
            >
              {myTasksCount > 99 ? '99+' : myTasksCount}
            </span>
          </div>
          <span
            className={`text-[10.5px] mt-1 tracking-tight whitespace-nowrap ${
              isMyTasksActive ? 'font-bold text-[#056839]' : 'font-medium text-slate-600'
            }`}
          >
            My Tasks
          </span>
        </button>

        {/* 3. To Receive */}
        <button
          type="button"
          onClick={() => onSelectView('TASKS_TO_RECEIVE')}
          className={`relative flex flex-col items-center justify-center h-full min-h-[44px] rounded-lg transition-colors cursor-pointer active:scale-95 ${
            isToReceiveActive ? 'text-[#056839]' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          {isToReceiveActive && (
            <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-[#056839]" />
          )}
          <div className="relative">
            <Inbox className="w-5 h-5" />
            <span
              className={`absolute -top-1.5 -right-3.5 min-w-[18px] h-[16px] px-1 rounded-full text-[10px] font-bold tabular-nums flex items-center justify-center leading-none border ${
                isToReceiveActive
                  ? 'bg-[#056839] text-white border-white'
                  : tasksToReceiveCount > 0
                  ? 'bg-amber-500 text-white border-white'
                  : 'bg-slate-200 text-slate-700 border-white'
              }`}
            >
              {tasksToReceiveCount > 99 ? '99+' : tasksToReceiveCount}
            </span>
          </div>
          <span
            className={`text-[10.5px] mt-1 tracking-tight whitespace-nowrap ${
              isToReceiveActive ? 'font-bold text-[#056839]' : 'font-medium text-slate-600'
            }`}
          >
            To Receive
          </span>
        </button>

        {/* 4. Primary Quick Create Action */}
        <button
          type="button"
          onClick={onCreateTask}
          className="flex flex-col items-center justify-center h-full min-h-[44px] cursor-pointer active:scale-95"
        >
          <span className="w-9 h-9 rounded-xl bg-[#056839] hover:bg-[#04522d] text-white flex items-center justify-center shadow-sm">
            <Plus className="w-5 h-5" />
          </span>
          <span className="text-[10.5px] mt-0.5 font-bold text-[#056839] tracking-tight whitespace-nowrap">
            New Task
          </span>
        </button>
      </div>
    </nav>
  );
};
