import React, { useMemo, useState, useEffect } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Truck,
  CalendarCheck,
  MapPin,
  Users,
  X,
  Plus,
  ArrowRight,
  AlertTriangle,
  Building2,
  Inbox,
  CalendarClock,
  ArrowUpRight,
} from 'lucide-react';
import { Task, TaskStatus } from '../types/task';
import { UserAccount } from '../types/auth';
import { TaskViewType } from './TaskViewTabs';
import { FROO_OFFICES } from '../data/offices';
import { useSystemConfig } from '../utils/systemConfigStorage';
import { getOfficeSortIndex } from '../utils/regionalConfigStorage';
import { doesRegionMatch } from '../utils/taskAuthorization';
import { formatDateRange } from '../utils/storage';

export type CalendarEventType = 'SCHEDULED' | 'DISPATCH' | 'DUE';

interface CalendarDayEntry {
  task: Task;
  dateKey: string;
  types: CalendarEventType[];
  regions: string[];
  dispatchCtrlNos: string[];
  durationInfo?: {
    dayIndex: number;
    totalDays: number;
  };
}

interface ActivityCalendarModuleProps {
  tasks: Task[];
  currentUser: UserAccount;
  allowedRegions: string[];
  selectedRegionFilter: string;
  onSelectRegionFilter: (region: string) => void;
  onSelectTask: (task: Task) => void;
  onCreateTask: () => void;
  tasksToReceiveCount?: number;
  onNavigateToTasks?: (view: TaskViewType, status?: TaskStatus | 'All') => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function toLocalDateKey(year: number, monthIndex: number, day: number): string {
  const mm = String(monthIndex + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

function parseDateToKey(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed.toLowerCase() === 'n/a' || trimmed.toLowerCase() === 'tbd') {
    return null;
  }

  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    if (y >= 2000 && y <= 2100) {
      return toLocalDateKey(y, parsed.getMonth(), parsed.getDate());
    }
  }

  return null;
}

function extractTaskRegions(task: Task): string[] {
  const raw = (task.region || task.assignedOffice || 'ODDG-FROO').trim();
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const unique = Array.from(new Set(parts));
  return unique.sort((a, b) => getOfficeSortIndex(a) - getOfficeSortIndex(b));
}

function formatCompactRegionLabel(region: string): string {
  const clean = region.trim();
  if (clean.toLowerCase() === 'region 12 / barmm') return 'Region 12';
  if (clean.toLowerCase().startsWith('regional field office')) {
    return clean.replace(/^regional field office\s*[-–—]?\s*/i, 'Region ');
  }
  return clean;
}

function formatReadableDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-PH', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return toLocalDateKey(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

function expandDateRangeKeys(startKey: string, endKey: string, maxDays = 62): string[] {
  if (endKey <= startKey) return [startKey];
  const [sy, sm, sd] = startKey.split('-').map(Number);
  const [ey, em, ed] = endKey.split('-').map(Number);
  const startDt = new Date(sy, (sm || 1) - 1, sd || 1);
  const endDt = new Date(ey, (em || 1) - 1, ed || 1);
  if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime()) || endDt < startDt) {
    return [startKey];
  }
  const keys: string[] = [];
  const cur = new Date(startDt);
  let count = 0;
  while (cur <= endDt && count < maxDays) {
    keys.push(toLocalDateKey(cur.getFullYear(), cur.getMonth(), cur.getDate()));
    cur.setDate(cur.getDate() + 1);
    count += 1;
  }
  return keys;
}

export const ActivityCalendarModule: React.FC<ActivityCalendarModuleProps> = ({
  tasks,
  currentUser,
  allowedRegions,
  selectedRegionFilter,
  onSelectRegionFilter,
  onSelectTask,
  onCreateTask,
  tasksToReceiveCount = 0,
  onNavigateToTasks,
}) => {
  const [systemConfig] = useSystemConfig();
  const today = useMemo(() => new Date(), []);
  const todayKey = useMemo(
    () => toLocalDateKey(today.getFullYear(), today.getMonth(), today.getDate()),
    [today]
  );

  // Active calendar month state
  const [viewYear, setViewYear] = useState<number>(() => today.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => today.getMonth());

  // Filter states
  const [dateTypeFilter, setDateTypeFilter] = useState<'ALL' | CalendarEventType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE_ONLY' | TaskStatus>('ALL');

  // Interactive hover & click panel states
  const [hoveredCellKey, setHoveredCellKey] = useState<string | null>(null);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [dayPanelRegionFilter, setDayPanelRegionFilter] = useState<string>('ALL');

  useEffect(() => {
    setDayPanelRegionFilter('ALL');
  }, [selectedDateKey]);

  useEffect(() => {
    if (!selectedDateKey) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedDateKey(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedDateKey]);

  // Available office options sorted canonically: ODDG-FROO -> NLC -> SLC -> VC -> MEC -> MWC
  const officeFilterOptions = useMemo(() => {
    const allOffices = systemConfig.offices?.length ? systemConfig.offices : FROO_OFFICES;
    const isAdmin = currentUser.role === 'SUPERADMIN' || currentUser.role === 'ADMIN';
    const scoped =
      isAdmin || !allowedRegions || allowedRegions.length === 0
        ? [...allOffices]
        : allOffices.filter((o) =>
            allowedRegions.some(
              (ar) => doesRegionMatch(o.code, ar) || doesRegionMatch(o.name, ar)
            )
          );
    return scoped.sort(
      (a, b) => getOfficeSortIndex(a.code || a.name) - getOfficeSortIndex(b.code || b.name)
    );
  }, [systemConfig.offices, currentUser.role, allowedRegions]);

  // Filter tasks by region & status
  const filteredTasks = useMemo(() => {
    return tasks.filter((task) => {
      if (selectedRegionFilter !== 'All') {
        const taskRegions = extractTaskRegions(task);
        const matchesRegion =
          doesRegionMatch(task.region, selectedRegionFilter) ||
          taskRegions.some((r) => doesRegionMatch(r, selectedRegionFilter));
        if (!matchesRegion) return false;
      }

      if (statusFilter === 'ACTIVE_ONLY') {
        if (task.status === 'Completed') return false;
      } else if (statusFilter !== 'ALL') {
        if (task.status !== statusFilter) return false;
      }

      return true;
    });
  }, [tasks, selectedRegionFilter, statusFilter]);

  // Project tasks onto calendar dates (deduplicated per task per date)
  const buildDateMap = (sourceTasks: Task[], activeTypeFilter: 'ALL' | CalendarEventType) => {
    const map = new Map<string, Map<string, CalendarDayEntry>>();

    const addOccurrence = (
      dateKey: string | null,
      task: Task,
      type: CalendarEventType,
      ctrlNo?: string,
      durationInfo?: { dayIndex: number; totalDays: number }
    ) => {
      if (!dateKey) return;
      if (activeTypeFilter !== 'ALL' && activeTypeFilter !== type) return;

      let dayMap = map.get(dateKey);
      if (!dayMap) {
        dayMap = new Map<string, CalendarDayEntry>();
        map.set(dateKey, dayMap);
      }

      const existing = dayMap.get(task.id);
      if (existing) {
        if (!existing.types.includes(type)) {
          existing.types.push(type);
        }
        if (ctrlNo && !existing.dispatchCtrlNos.includes(ctrlNo)) {
          existing.dispatchCtrlNos.push(ctrlNo);
        }
        if (durationInfo && !existing.durationInfo) {
          existing.durationInfo = durationInfo;
        }
      } else {
        dayMap.set(task.id, {
          task,
          dateKey,
          types: [type],
          regions: extractTaskRegions(task),
          dispatchCtrlNos: ctrlNo ? [ctrlNo] : [],
          durationInfo,
        });
      }
    };

    for (const task of sourceTasks) {
      addOccurrence(parseDateToKey(task.scheduledDate), task, 'SCHEDULED');

      if (Array.isArray(task.dispatchSlips)) {
        for (const slip of task.dispatchSlips) {
          if (slip.status === 'Disapproved' || slip.status === 'Rejected') continue;
          addOccurrence(parseDateToKey(slip.dispatchDate), task, 'DISPATCH', slip.ctrlNo);
          if (Array.isArray(slip.targetDates)) {
            for (const td of slip.targetDates) {
              addOccurrence(parseDateToKey(td), task, 'DISPATCH', slip.ctrlNo);
            }
          }
        }
      }

      const dueStartKey = parseDateToKey(task.dueDate);
      const dueEndKey = parseDateToKey(task.dueEndDate);
      if (dueStartKey && dueEndKey && dueEndKey > dueStartKey) {
        const rangeKeys = expandDateRangeKeys(dueStartKey, dueEndKey);
        rangeKeys.forEach((dk, idx) => {
          addOccurrence(dk, task, 'DUE', undefined, {
            dayIndex: idx + 1,
            totalDays: rangeKeys.length,
          });
        });
      } else {
        addOccurrence(dueStartKey, task, 'DUE');
      }
    }

    const result = new Map<string, CalendarDayEntry[]>();
    const typeWeight = (types: CalendarEventType[]) => {
      if (types.includes('DISPATCH')) return 0;
      if (types.includes('SCHEDULED')) return 1;
      return 2;
    };

    map.forEach((dayMap, dateKey) => {
      const list = Array.from(dayMap.values()).sort((a, b) => {
        const regDiff =
          getOfficeSortIndex(a.regions[0] || '') - getOfficeSortIndex(b.regions[0] || '');
        if (regDiff !== 0) return regDiff;
        const typeDiff = typeWeight(a.types) - typeWeight(b.types);
        if (typeDiff !== 0) return typeDiff;
        return a.task.taskTitle.localeCompare(b.task.taskTitle);
      });
      result.set(dateKey, list);
    });

    return result;
  };

  const entriesByDate = useMemo(
    () => buildDateMap(filteredTasks, dateTypeFilter),
    [filteredTasks, dateTypeFilter]
  );

  // Unfiltered-by-date-type map for the 1-row Executive Pulse Bar
  const pulseEntriesByDate = useMemo(() => buildDateMap(tasks, 'ALL'), [tasks]);

  const pulseMetrics = useMemo(() => {
    const todayCount = (pulseEntriesByDate.get(todayKey) || []).length;

    const upcomingKeys = new Set<string>();
    for (let offset = 1; offset <= 7; offset++) {
      upcomingKeys.add(shiftDateKey(todayKey, offset));
    }
    let next7DaysCount = 0;
    upcomingKeys.forEach((k) => {
      next7DaysCount += (pulseEntriesByDate.get(k) || []).length;
    });

    const overdueCount = tasks.filter((t) => t.status === 'Overdue').length;

    return {
      todayCount,
      next7DaysCount,
      overdueCount,
    };
  }, [pulseEntriesByDate, todayKey, tasks]);

  // Build 35- or 42-cell month grid
  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startWeekday = firstOfMonth.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const totalNeeded = startWeekday + daysInMonth;
    const totalCells = totalNeeded <= 35 ? 35 : 42;
    const totalRows = totalCells / 7;

    const cells: Array<{
      dateKey: string;
      dayNumber: number;
      isCurrentMonth: boolean;
      isToday: boolean;
      isWeekend: boolean;
      colIndex: number;
      rowIndex: number;
      totalRows: number;
    }> = [];

    for (let i = 0; i < totalCells; i++) {
      const cellDate = new Date(viewYear, viewMonth, 1 - startWeekday + i);
      const key = toLocalDateKey(cellDate.getFullYear(), cellDate.getMonth(), cellDate.getDate());
      const col = i % 7;
      cells.push({
        dateKey: key,
        dayNumber: cellDate.getDate(),
        isCurrentMonth: cellDate.getMonth() === viewMonth && cellDate.getFullYear() === viewYear,
        isToday: key === todayKey,
        isWeekend: col === 0 || col === 6,
        colIndex: col,
        rowIndex: Math.floor(i / 7),
        totalRows,
      });
    }

    return cells;
  }, [viewYear, viewMonth, todayKey]);

  // Monthly metrics
  const monthSummary = useMemo(() => {
    const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-`;
    let activeDays = 0;
    let totalEntries = 0;
    const uniqueRegions = new Set<string>();

    entriesByDate.forEach((list, dateKey) => {
      if (dateKey.startsWith(monthPrefix) && list.length > 0) {
        activeDays += 1;
        totalEntries += list.length;
        list.forEach((entry) => entry.regions.forEach((r) => uniqueRegions.add(r)));
      }
    });

    return {
      activeDays,
      totalEntries,
      activeRegionsCount: uniqueRegions.size,
    };
  }, [entriesByDate, viewYear, viewMonth]);

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleJumpToday = (openPanel = true) => {
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth());
    if (openPanel) {
      setSelectedDateKey(todayKey);
    }
  };

  const handleDayNavigate = (delta: number) => {
    if (!selectedDateKey) return;
    const nextKey = shiftDateKey(selectedDateKey, delta);
    setSelectedDateKey(nextKey);
    const [ny, nm] = nextKey.split('-').map(Number);
    if (ny && nm) {
      setViewYear(ny);
      setViewMonth(nm - 1);
    }
  };

  const selectedDayEntries = useMemo(() => {
    if (!selectedDateKey) return [];
    return entriesByDate.get(selectedDateKey) || [];
  }, [selectedDateKey, entriesByDate]);

  const selectedDayUniqueRegions = useMemo(() => {
    const set = new Set<string>();
    selectedDayEntries.forEach((e) => e.regions.forEach((r) => set.add(r)));
    return Array.from(set).sort((a, b) => getOfficeSortIndex(a) - getOfficeSortIndex(b));
  }, [selectedDayEntries]);

  const visibleDayPanelEntries = useMemo(() => {
    if (dayPanelRegionFilter === 'ALL') return selectedDayEntries;
    return selectedDayEntries.filter((e) =>
      e.regions.some((r) => doesRegionMatch(r, dayPanelRegionFilter))
    );
  }, [selectedDayEntries, dayPanelRegionFilter]);

  const getDayRegionSummaries = (entries: CalendarDayEntry[]) => {
    const map = new Map<
      string,
      {
        region: string;
        count: number;
        hasOverdue: boolean;
        hasFieldActivity: boolean;
      }
    >();

    for (const entry of entries) {
      const isField = entry.types.includes('DISPATCH') || entry.types.includes('SCHEDULED');
      const isOverdue = entry.task.status === 'Overdue';

      for (const reg of entry.regions) {
        const current = map.get(reg);
        if (current) {
          current.count += 1;
          current.hasOverdue = current.hasOverdue || isOverdue;
          current.hasFieldActivity = current.hasFieldActivity || isField;
        } else {
          map.set(reg, {
            region: reg,
            count: 1,
            hasOverdue: isOverdue,
            hasFieldActivity: isField,
          });
        }
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => getOfficeSortIndex(a.region) - getOfficeSortIndex(b.region)
    );
  };

  const renderTypeText = (entry: CalendarDayEntry) => {
    const labels: string[] = [];
    if (entry.types.includes('DISPATCH')) labels.push('Dispatch');
    if (entry.types.includes('SCHEDULED')) labels.push('Scheduled');
    if (entry.types.includes('DUE')) {
      labels.push(
        entry.durationInfo
          ? `Day ${entry.durationInfo.dayIndex}/${entry.durationInfo.totalDays}`
          : 'Due Date'
      );
    }
    return labels.join(' · ');
  };

  return (
    <div className="space-y-4 font-sans">
      {/* =================================================================
          1-ROW EXECUTIVE PULSE BAR (Crisp Hairline Strip, Zero Card Clutter)
         ================================================================= */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)] grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-slate-200/80 overflow-hidden">
        {/* Metric 1: Today */}
        <button
          type="button"
          onClick={() => handleJumpToday(true)}
          className="px-4 sm:px-5 py-3.5 text-left hover:bg-slate-50/90 transition group cursor-pointer focus:outline-none focus-visible:bg-emerald-50/40"
        >
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 font-medium">
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="w-3.5 h-3.5 text-[#056839]" />
              <span>Today&apos;s Schedule</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#056839] transition" />
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900 tabular-nums tracking-tight">
              {pulseMetrics.todayCount}
            </span>
            <span className="text-[11px] text-slate-400 truncate">
              {pulseMetrics.todayCount === 1 ? 'activity today' : 'activities today'}
            </span>
          </div>
        </button>

        {/* Metric 2: Next 7 Days */}
        <button
          type="button"
          onClick={() => {
            setDateTypeFilter('ALL');
            handleJumpToday(false);
          }}
          className="px-4 sm:px-5 py-3.5 text-left hover:bg-slate-50/90 transition group cursor-pointer focus:outline-none focus-visible:bg-emerald-50/40"
        >
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 font-medium">
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5 text-emerald-700" />
              <span>Next 7 Days</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#056839] transition" />
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900 tabular-nums tracking-tight">
              {pulseMetrics.next7DaysCount}
            </span>
            <span className="text-[11px] text-slate-400 truncate">upcoming entries</span>
          </div>
        </button>

        {/* Metric 3: Tasks to Receive */}
        <button
          type="button"
          onClick={() => onNavigateToTasks?.('TASKS_TO_RECEIVE', 'All')}
          className="px-4 sm:px-5 py-3.5 text-left hover:bg-slate-50/90 transition group cursor-pointer focus:outline-none focus-visible:bg-emerald-50/40"
        >
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 font-medium">
            <span className="inline-flex items-center gap-1.5">
              <Inbox
                className={`w-3.5 h-3.5 ${
                  tasksToReceiveCount > 0 ? 'text-amber-600' : 'text-slate-400'
                }`}
              />
              <span>To Receive</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#056839] transition" />
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`text-2xl font-extrabold tabular-nums tracking-tight ${
                tasksToReceiveCount > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {tasksToReceiveCount}
            </span>
            <span className="text-[11px] text-slate-400 truncate">awaiting receipt</span>
          </div>
        </button>

        {/* Metric 4: Overdue Tasks */}
        <button
          type="button"
          onClick={() => onNavigateToTasks?.('ALL_TASKS', 'Overdue')}
          className="px-4 sm:px-5 py-3.5 text-left hover:bg-slate-50/90 transition group cursor-pointer focus:outline-none focus-visible:bg-emerald-50/40"
        >
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 font-medium">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle
                className={`w-3.5 h-3.5 ${
                  pulseMetrics.overdueCount > 0 ? 'text-rose-600' : 'text-slate-400'
                }`}
              />
              <span>Overdue</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#056839] transition" />
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`text-2xl font-extrabold tabular-nums tracking-tight ${
                pulseMetrics.overdueCount > 0 ? 'text-rose-600' : 'text-slate-900'
              }`}
            >
              {pulseMetrics.overdueCount}
            </span>
            <span className="text-[11px] text-slate-400 truncate">
              {pulseMetrics.overdueCount > 0 ? 'needs attention' : 'all on track'}
            </span>
          </div>
        </button>
      </div>

      {/* =================================================================
          UNIFIED CRISP EXECUTIVE MINIMAL CALENDAR SURFACE
         ================================================================= */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] relative">
        {/* Top Calendar Toolbar */}
        <div className="px-4 sm:px-6 pt-5 pb-4 space-y-4 border-b border-slate-200/80">
          {/* Row 1: Display Month Title + Refined Navigation + Minimal Legend */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex items-baseline gap-2.5">
                <h2 className="text-2xl sm:text-[26px] font-extrabold text-slate-900 tracking-tight tabular-nums leading-none">
                  {MONTH_NAMES[viewMonth]}
                </h2>
                <span className="text-xl sm:text-2xl font-light text-slate-400 tabular-nums leading-none">
                  {viewYear}
                </span>
              </div>

              {/* Clean Segmented Month Stepper */}
              <div className="inline-flex items-center bg-slate-100/80 border border-slate-200/80 rounded-xl p-0.5">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  className="p-1.5 rounded-lg text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-2xs transition cursor-pointer"
                  title="Previous Month"
                  aria-label="Previous Month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleJumpToday(false)}
                  className="px-3 py-1 rounded-lg text-xs font-semibold text-slate-700 hover:bg-white hover:text-[#056839] transition cursor-pointer whitespace-nowrap"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={handleNextMonth}
                  className="p-1.5 rounded-lg text-slate-600 hover:bg-white hover:text-slate-900 hover:shadow-2xs transition cursor-pointer"
                  title="Next Month"
                  aria-label="Next Month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Quiet Monthly Cadence Summary + Color Key */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500">
              <div className="flex items-center gap-2 tabular-nums">
                <span>
                  <strong className="font-semibold text-slate-800">{monthSummary.activeDays}</strong>{' '}
                  active {monthSummary.activeDays === 1 ? 'day' : 'days'}
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span>
                  <strong className="font-semibold text-slate-800">{monthSummary.totalEntries}</strong>{' '}
                  {monthSummary.totalEntries === 1 ? 'entry' : 'entries'}
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span>
                  <strong className="font-semibold text-slate-800">
                    {monthSummary.activeRegionsCount}
                  </strong>{' '}
                  {monthSummary.activeRegionsCount === 1 ? 'office' : 'offices'}
                </span>
              </div>

              <div className="hidden sm:flex items-center gap-3.5 text-[11.5px] text-slate-500 pl-4 border-l border-slate-200">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-2 h-2 rounded-full bg-[#056839]" />
                  <span>Scheduled / Dispatch</span>
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <span>Due</span>
                </span>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  <span>Overdue</span>
                </span>
              </div>
            </div>
          </div>

          {/* Row 2: Crisp Date-Type Segmented Control + Office & Status Selectors */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="inline-flex items-center p-1 bg-slate-100/90 rounded-xl self-start overflow-x-auto max-w-full">
              {(
                [
                  { id: 'ALL', label: 'All Dates' },
                  { id: 'SCHEDULED', label: 'Scheduled' },
                  { id: 'DISPATCH', label: 'Dispatch' },
                  { id: 'DUE', label: 'Due Date' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateTypeFilter(opt.id)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    dateTypeFilter === opt.id
                      ? 'bg-white text-[#056839] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={selectedRegionFilter}
                onChange={(e) => onSelectRegionFilter(e.target.value)}
                aria-label="Filter calendar by office or region"
                className="text-xs font-medium bg-slate-50/70 hover:bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-slate-700 focus:outline-none focus:border-[#056839] focus:bg-white transition cursor-pointer"
              >
                <option value="All">All Offices</option>
                {officeFilterOptions.map((off) => (
                  <option key={off.id} value={off.code}>
                    {off.shortLabel}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE_ONLY' | TaskStatus)}
                aria-label="Filter calendar by task status"
                className="text-xs font-medium bg-slate-50/70 hover:bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-slate-700 focus:outline-none focus:border-[#056839] focus:bg-white transition cursor-pointer"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE_ONLY">Active Only</option>
                <option value="Open">Open</option>
                <option value="In Progress">In Progress</option>
                <option value="Overdue">Overdue</option>
                <option value="Completed">Completed</option>
              </select>
            </div>
          </div>
        </div>

        {/* Weekday Column Headers */}
        <div className="grid grid-cols-7 border-b border-slate-200/80 bg-slate-50/50">
          {WEEKDAYS.map((day, idx) => (
            <div
              key={day}
              className={`py-2.5 px-2 sm:px-3.5 text-center sm:text-left text-[11.5px] font-semibold tracking-wide ${
                idx === 0 || idx === 6 ? 'text-slate-400' : 'text-slate-600'
              }`}
            >
              {day}
            </div>
          ))}
        </div>

        {/* 7-Column Airy Squared Day Grid */}
        <div className="grid grid-cols-7 divide-x divide-slate-200/75">
          {calendarCells.map((cell, index) => {
            const entries = entriesByDate.get(cell.dateKey) || [];
            const regionSummaries = getDayRegionSummaries(entries);
            const hasEntries = entries.length > 0;
            const isSelected = selectedDateKey === cell.dateKey;
            const isHovered = hoveredCellKey === cell.dateKey;
            const isLastRow = cell.rowIndex === cell.totalRows - 1;

            const maxVisibleRegions = 3;
            const visibleRegions = regionSummaries.slice(0, maxVisibleRegions);
            const overflowRegionsCount = Math.max(0, regionSummaries.length - maxVisibleRegions);

            // Smart edge-aware popover positioning
            const popoverHorizontalClass =
              cell.colIndex >= 4
                ? 'right-1.5'
                : cell.colIndex <= 1
                ? 'left-1.5'
                : 'left-1/2 -translate-x-1/2';
            const popoverVerticalClass =
              cell.rowIndex >= cell.totalRows - 2 ? 'bottom-full mb-2' : 'top-full mt-2';

            return (
              <div
                key={cell.dateKey}
                onMouseEnter={() => hasEntries && setHoveredCellKey(cell.dateKey)}
                onMouseLeave={() =>
                  setHoveredCellKey((prev) => (prev === cell.dateKey ? null : prev))
                }
                className={`relative ${
                  isLastRow ? '' : 'border-b border-slate-200/75'
                } min-h-[96px] sm:min-h-[124px] lg:min-h-[138px] transition-colors duration-150 ${
                  !cell.isCurrentMonth
                    ? 'bg-slate-50/80'
                    : cell.isWeekend
                    ? 'bg-slate-50/40'
                    : 'bg-white'
                } ${
                  isSelected
                    ? 'ring-2 ring-inset ring-[#056839] bg-emerald-50/30 z-10'
                    : hasEntries
                    ? 'hover:bg-emerald-50/25'
                    : 'hover:bg-slate-50/70'
                } ${
                  index === calendarCells.length - 7
                    ? 'rounded-bl-2xl'
                    : index === calendarCells.length - 1
                    ? 'rounded-br-2xl'
                    : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedDateKey(cell.dateKey)}
                  className="w-full h-full p-2 sm:p-3 flex flex-col justify-between text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#056839]"
                  aria-label={`${formatReadableDate(cell.dateKey)}, ${entries.length} activities`}
                >
                  {/* Top Row: Day Number + Quiet Count */}
                  <div className="w-full flex items-center justify-between gap-1">
                    <span
                      className={`inline-flex items-center justify-center text-xs sm:text-[13px] font-bold tabular-nums leading-none ${
                        cell.isToday
                          ? 'w-7 h-7 rounded-full bg-[#056839] text-white ring-4 ring-emerald-500/15'
                          : cell.isCurrentMonth
                          ? 'text-slate-800 px-0.5'
                          : 'text-slate-300 px-0.5 font-medium'
                      }`}
                    >
                      {cell.dayNumber}
                    </span>

                    {hasEntries && (
                      <span className="text-[10.5px] font-semibold text-slate-400 tabular-nums hidden sm:inline">
                        {entries.length}
                      </span>
                    )}
                    {hasEntries && (
                      <span className="text-[10px] font-bold text-[#056839] tabular-nums sm:hidden">
                        {entries.length}
                      </span>
                    )}
                  </div>

                  {/* Minimalist Region Strips Inside Square */}
                  {hasEntries ? (
                    <div className="mt-2 space-y-1 w-full">
                      {visibleRegions.map((rs) => {
                        const dotClass = rs.hasOverdue
                          ? 'bg-rose-500'
                          : rs.hasFieldActivity
                          ? 'bg-[#056839]'
                          : 'bg-amber-500';
                        const rowBgClass = rs.hasOverdue
                          ? 'bg-rose-50/75 text-rose-900 border-rose-200/60'
                          : rs.hasFieldActivity
                          ? 'bg-emerald-50/70 text-emerald-950 border-emerald-200/60'
                          : 'bg-amber-50/75 text-amber-950 border-amber-200/60';

                        return (
                          <div
                            key={rs.region}
                            className={`flex items-center justify-between gap-1.5 px-1.5 sm:px-2 py-0.5 rounded-md border text-[10px] sm:text-[11px] font-medium leading-tight ${rowBgClass}`}
                          >
                            <span className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 hidden sm:inline-block ${dotClass}`}
                              />
                              <span className="truncate font-semibold">
                                {formatCompactRegionLabel(rs.region)}
                              </span>
                            </span>
                            {rs.count > 1 && (
                              <span className="text-[10px] opacity-70 tabular-nums shrink-0 hidden sm:inline">
                                {rs.count}
                              </span>
                            )}
                          </div>
                        );
                      })}

                      {overflowRegionsCount > 0 && (
                        <div className="text-[10px] font-medium text-slate-400 px-1 truncate">
                          +{overflowRegionsCount} more
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex-1" />
                  )}
                </button>

                {/* Refined Edge-Aware Hover Task Preview Card (Desktop Only) */}
                {isHovered && hasEntries && (
                  <div
                    role="tooltip"
                    className={`hidden md:block pointer-events-none absolute z-30 w-80 bg-white rounded-2xl border border-slate-200/90 shadow-[0_14px_38px_-10px_rgba(15,23,42,0.18)] p-4 animate-in fade-in duration-150 ${popoverHorizontalClass} ${popoverVerticalClass}`}
                  >
                    <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-100">
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {formatReadableDate(cell.dateKey)}
                      </span>
                      <span className="text-[11px] font-semibold text-[#056839] tabular-nums shrink-0">
                        {entries.length} {entries.length === 1 ? 'task' : 'tasks'}
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {entries.slice(0, 5).map((entry) => {
                        const dotTone =
                          entry.task.status === 'Overdue'
                            ? 'bg-rose-500'
                            : entry.types.includes('DISPATCH') || entry.types.includes('SCHEDULED')
                            ? 'bg-[#056839]'
                            : 'bg-amber-500';
                        return (
                          <div
                            key={`${cell.dateKey}-${entry.task.id}`}
                            className="flex items-start gap-2.5"
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${dotTone}`}
                            />
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="text-xs font-semibold text-slate-900 leading-snug line-clamp-1">
                                {entry.task.taskTitle}
                              </div>
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 flex-wrap">
                                <span className="font-medium text-slate-700 truncate max-w-[125px]">
                                  {entry.regions.join(', ')}
                                </span>
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                                <span
                                  className={
                                    entry.task.status === 'Overdue'
                                      ? 'text-rose-600 font-semibold'
                                      : entry.types.includes('DISPATCH') ||
                                        entry.types.includes('SCHEDULED')
                                      ? 'text-[#056839] font-medium'
                                      : 'text-amber-700 font-medium'
                                  }
                                >
                                  {renderTypeText(entry)}
                                </span>
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                                <span>{entry.task.status}</span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                      <span>
                        {entries.length > 5
                          ? `+${entries.length - 5} more activities`
                          : 'Click date to inspect full day'}
                      </span>
                      <span className="font-semibold text-[#056839]">Open →</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* =================================================================
          DAY ACTIVITY SLIDE-OVER PANEL (Opened when clicking a date square)
         ================================================================= */}
      {selectedDateKey && (
        <div className="fixed inset-0 z-[35] flex justify-end">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px] animate-in fade-in duration-150"
            onClick={() => setSelectedDateKey(null)}
          />

          {/* Slide-over Panel */}
          <aside className="relative z-10 w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col animate-in slide-in-from-right duration-200">
            {/* Panel Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-white shrink-0">
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold text-[#056839]">
                  Daily Schedule &amp; Activities
                </div>
                <h3 className="text-base font-extrabold text-slate-900 mt-0.5 leading-snug">
                  {formatReadableDate(selectedDateKey)}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {selectedDayEntries.length}{' '}
                  {selectedDayEntries.length === 1 ? 'activity' : 'activities'} across{' '}
                  {selectedDayUniqueRegions.length}{' '}
                  {selectedDayUniqueRegions.length === 1 ? 'office' : 'offices'}
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDayNavigate(-1)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition cursor-pointer"
                  title="Previous Day"
                  aria-label="Previous Day"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDayNavigate(1)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition cursor-pointer"
                  title="Next Day"
                  aria-label="Next Day"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDateKey(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition cursor-pointer ml-1"
                  aria-label="Close day activity panel"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Interactive Region Quick-Filter Inside Day Panel */}
            {selectedDayUniqueRegions.length > 1 && (
              <div className="px-5 py-2.5 border-b border-slate-100 bg-slate-50/70 flex items-center gap-1.5 overflow-x-auto shrink-0">
                <button
                  type="button"
                  onClick={() => setDayPanelRegionFilter('ALL')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    dayPanelRegionFilter === 'ALL'
                      ? 'bg-[#056839] text-white'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  All ({selectedDayEntries.length})
                </button>
                {selectedDayUniqueRegions.map((reg) => {
                  const countForReg = selectedDayEntries.filter((e) =>
                    e.regions.some((r) => doesRegionMatch(r, reg))
                  ).length;
                  return (
                    <button
                      key={reg}
                      type="button"
                      onClick={() => setDayPanelRegionFilter(reg)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                        dayPanelRegionFilter === reg
                          ? 'bg-[#056839] text-white'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {formatCompactRegionLabel(reg)} ({countForReg})
                    </button>
                  );
                })}
              </div>
            )}

            {/* Scrollable Activity List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {visibleDayPanelEntries.length === 0 ? (
                <div className="px-6 py-14 text-center space-y-3">
                  <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                    <CalendarDays className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-slate-800">No activities on this date</h4>
                    <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                      There are no scheduled inspections, dispatches, or deadlines matching your active filters for this day.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDateKey(null);
                      onCreateTask();
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#056839] hover:bg-[#04522d] text-white text-xs font-bold transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create Task</span>
                  </button>
                </div>
              ) : (
                visibleDayPanelEntries.map((entry) => {
                  const { task, types, regions, dispatchCtrlNos } = entry;
                  const isOverdue = task.status === 'Overdue';

                  return (
                    <button
                      key={`${selectedDateKey}-${task.id}`}
                      type="button"
                      onClick={() => onSelectTask(task)}
                      className="w-full text-left px-5 py-4 hover:bg-slate-50/90 transition group cursor-pointer focus:outline-none focus-visible:bg-emerald-50/50"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 flex-wrap font-semibold">
                          {types.includes('DISPATCH') && (
                            <span className="inline-flex items-center gap-1 text-[#056839]">
                              <Truck className="w-3 h-3" />
                              <span>Dispatch</span>
                            </span>
                          )}
                          {types.includes('SCHEDULED') && (
                            <>
                              {types.includes('DISPATCH') && (
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <CalendarCheck className="w-3 h-3" />
                                <span>Scheduled</span>
                              </span>
                            </>
                          )}
                          {types.includes('DUE') && (
                            <>
                              {(types.includes('DISPATCH') || types.includes('SCHEDULED')) && (
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 text-amber-700">
                                <Clock className="w-3 h-3" />
                                <span>
                                  {entry.durationInfo
                                    ? `Day ${entry.durationInfo.dayIndex} of ${entry.durationInfo.totalDays}`
                                    : 'Due Date'}
                                </span>
                              </span>
                            </>
                          )}
                        </div>

                        <span
                          className={`font-bold shrink-0 inline-flex items-center gap-1 ${
                            isOverdue
                              ? 'text-rose-600'
                              : task.status === 'Completed'
                              ? 'text-emerald-700'
                              : task.status === 'In Progress'
                              ? 'text-blue-700'
                              : 'text-slate-600'
                          }`}
                        >
                          {isOverdue && <AlertTriangle className="w-3 h-3" />}
                          <span>{task.status}</span>
                        </span>
                      </div>

                      <div className="mt-1.5 flex items-start justify-between gap-2">
                        <h4 className="text-sm font-bold text-slate-900 group-hover:text-[#056839] transition leading-snug">
                          {task.taskTitle}
                        </h4>
                        <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-[#056839] group-hover:translate-x-0.5 transition shrink-0 mt-0.5" />
                      </div>

                      <div className="mt-2 space-y-1 text-xs text-slate-600">
                        <div className="flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="font-semibold text-slate-800 truncate">
                            {regions.join(', ')}
                          </span>
                          {task.dtn && task.dtn !== 'N/A' && (
                            <>
                              <span className="text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                                DTN {task.dtn}
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate">{task.assignedTo || 'Unassigned'}</span>
                        </div>

                        {task.location && task.location !== 'In-Office / N/A' && (
                          <div className="flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{task.location}</span>
                          </div>
                        )}

                        {entry.durationInfo && task.dueEndDate && (
                          <div className="flex items-center gap-1.5 text-[11px] text-amber-800 font-medium tabular-nums">
                            <CalendarDays className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>
                              Duration: {formatDateRange(task.dueDate, task.dueEndDate)} ({entry.durationInfo.totalDays} days)
                            </span>
                          </div>
                        )}

                        {dispatchCtrlNos.length > 0 && (
                          <div className="text-[11px] font-mono text-[#056839] font-semibold pt-0.5">
                            Dispatch Slip: {dispatchCtrlNos.join(', ')}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer Action */}
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] text-slate-500">
                Click any item to open full task details &amp; dispatch slips.
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedDateKey(null);
                  onCreateTask();
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-700 transition cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-[#056839]" />
                <span>New Task</span>
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
