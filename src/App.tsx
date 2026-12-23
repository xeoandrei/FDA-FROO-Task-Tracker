/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Task, TaskStatus } from './types/task';
import { UserAccount, UserRole, ClusterCode } from './types/auth';
import {
  getStoredTasks,
  saveStoredTasks,
  resetStoredTasks,
  formatDateTime,
} from './utils/storage';
import {
  getCurrentUser,
  setCurrentUser,
  getStoredUsers,
  saveStoredUsers,
  logSystemAction,
} from './utils/authStorage';
import { FROO_CLUSTERS, getRegionsForCluster, resolveUserClusterCode } from './data/clusters';
import { FROO_OFFICES } from './data/offices';

import { LandingPage } from './components/LandingPage';
import { Header } from './components/Header';
import { StatsCards } from './components/StatsCards';
import { FiltersBar } from './components/FiltersBar';
import { TaskList } from './components/TaskList';
import { CreateTaskModal } from './components/CreateTaskModal';
import { TaskDetailsDrawer } from './components/TaskDetailsDrawer';
import { RegionalOverviewModal } from './components/RegionalOverviewModal';
import { UserManagementModal } from './components/UserManagementModal';
import { SystemLogsModal } from './components/SystemLogsModal';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { TaskViewTabs, TaskViewType } from './components/TaskViewTabs';
import { MobileBottomNav } from './components/MobileBottomNav';
import { ReceiveTaskModal } from './components/ReceiveTaskModal';
import { SessionTimeoutModal } from './components/SessionTimeoutModal';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import { FisDoctrackModule } from './components/FisDoctrackModule';
import { SystemConfigModule } from './components/SystemConfigModule';
import { RegionalConfigModule } from './components/RegionalConfigModule';
import { ActivityCalendarModule } from './components/ActivityCalendarModule';
import { WorkspaceModuleType, FisConnectionMode } from './types/doctrack';
import { useSystemConfig, saveStoredSystemConfig } from './utils/systemConfigStorage';
import { saveStoredRegionalConfig } from './utils/regionalConfigStorage';
import {
  isUserAssignedToTask,
  isUserCreatedTask,
  isTaskRequiringUserAction,
  validateCanReceiveTask,
  doesRegionMatch,
} from './utils/taskAuthorization';
import { ActivityItem } from './types/task';
import { ShieldCheck, CheckCircle2 } from 'lucide-react';
import { api, setAuthToken, getAuthToken, setSessionId, setSessionLogoutReason } from './api/client';

const IDLE_WARNING_SECONDS = 29 * 60; // 29 minutes (shows 60s countdown)
const IDLE_LIMIT_SECONDS = 30 * 60; // 30 minutes total inactivity timeout

export default function App() {
  // Current authenticated user session
  const [currentUser, setCurrentUserState] = useState<UserAccount | null>(() => getCurrentUser());
  const [allStaffUsers, setAllStaffUsers] = useState<UserAccount[]>(() => getStoredUsers());
  const [systemConfig] = useSystemConfig();
  const dynamicOffices = systemConfig.offices?.length ? systemConfig.offices : FROO_OFFICES;

  // Task data
  const [tasks, setTasks] = useState<Task[]>(() => getStoredTasks());

  // Database / API connectivity state
  const [dbStatus, setDbStatus] = useState<'connecting' | 'online' | 'offline'>('connecting');

  // Modals & Panels
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isRegionalOverviewOpen, setIsRegionalOverviewOpen] = useState(false);
  const [isUserManagementOpen, setIsUserManagementOpen] = useState(false);
  const [isSystemLogsOpen, setIsSystemLogsOpen] = useState(false);
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);

  // Workspace module state (Activity Calendar is the default home screen for all users)
  const [activeWorkspaceModule, setActiveWorkspaceModule] = useState<WorkspaceModuleType>('CALENDAR');
  const [fisConnectionMode, setFisConnectionMode] = useState<FisConnectionMode>('LOCAL_TEST');

  // Task views state (Defaults to 'MY_TASKS' per user specification)
  const [activeView, setActiveView] = useState<TaskViewType>('MY_TASKS');
  const [taskToConfirmReceive, setTaskToConfirmReceive] = useState<Task | null>(null);

  // Toast feedback
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Idle timeout tracking state
  const lastActivityRef = useRef<number>(Date.now());
  const [idleWarningRemaining, setIdleWarningRemaining] = useState<number | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const closeAllWorkspaceModals = useCallback(() => {
    setIsCreateModalOpen(false);
    setIsRegionalOverviewOpen(false);
    setIsUserManagementOpen(false);
    setIsSystemLogsOpen(false);
    setIsChangePasswordOpen(false);
    setSelectedTask(null);
    setTaskToConfirmReceive(null);
    setIdleWarningRemaining(null);
  }, []);

  const handleSessionInvalidated = useCallback(
    (code: string, message: string, notifyBackendIdle = false) => {
      if (notifyBackendIdle) {
        api.logout('IDLE_TIMEOUT').catch(() => {});
      }
      if (currentUser) {
        const logActionType = code === 'SESSION_IDLE_TIMEOUT' ? 'SESSION_TIMEOUT' : 'SESSION_REPLACED';
        logSystemAction(logActionType, currentUser, message);
      }
      setSessionLogoutReason(message);
      setAuthToken(null);
      setSessionId(null);
      setCurrentUser(null);
      setCurrentUserState(null);
      closeAllWorkspaceModals();
    },
    [currentUser, closeAllWorkspaceModals]
  );

  // Authoritative deduplicated task list from backend database (never resurrect deleted tasks from localStorage)
  const syncTasksFromBackend = async (remoteTasks: Task[]): Promise<Task[]> => {
    const seenIds = new Set<string>();
    const deduplicated: Task[] = [];
    for (const item of remoteTasks) {
      if (item && item.id && !seenIds.has(item.id)) {
        seenIds.add(item.id);
        deduplicated.push(item);
      }
    }
    return deduplicated;
  };

  // Sync with Express backend & MySQL database when available
  useEffect(() => {
    let isMounted = true;
    async function checkAndSync() {
      try {
        const health = await api.checkHealth();
        if (health && health.status === 'ok') {
          if (isMounted) setDbStatus('online');

          const [usersRes, tasksRes, configRes, regionalConfigRes] = await Promise.allSettled([
            api.getUsers(),
            api.getTasks(),
            api.getSystemConfig(),
            api.getRegionalConfig(),
          ]);

          if (isMounted && configRes.status === 'fulfilled' && configRes.value) {
            saveStoredSystemConfig(configRes.value);
          }

          if (isMounted && regionalConfigRes.status === 'fulfilled' && regionalConfigRes.value) {
            saveStoredRegionalConfig(regionalConfigRes.value);
          }

          if (isMounted && usersRes.status === 'fulfilled' && Array.isArray(usersRes.value)) {
            saveStoredUsers(usersRes.value);
            setAllStaffUsers(getStoredUsers());
          }

          if (isMounted && tasksRes.status === 'fulfilled' && Array.isArray(tasksRes.value)) {
            const merged = await syncTasksFromBackend(tasksRes.value);
            if (isMounted) {
              setTasks(merged);
              saveStoredTasks(merged);
              setSelectedTask((prev) =>
                prev ? merged.find((t) => t.id === prev.id) || null : null
              );
            }
          }
        } else {
          if (isMounted) setDbStatus('offline');
        }
      } catch {
        if (isMounted) setDbStatus('offline');
      }
    }

    checkAndSync();

    // Keep browsers synced with MySQL whenever the tab regains focus
    const handleWindowFocus = () => {
      if (currentUser) {
        api.checkSession().catch(() => {});
        checkAndSync();
      }
    };
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      isMounted = false;
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [currentUser?.id]);

  // Listen for session invalidation events (concurrent login on another device, admin force-logout, or server idle expiry)
  useEffect(() => {
    const onInvalidated = (e: Event) => {
      const customEvent = e as CustomEvent<{ code: string; message: string }>;
      if (!currentUser) return;
      const code = customEvent.detail?.code || 'SESSION_EXPIRED';
      const message =
        customEvent.detail?.message ||
        'Your session is no longer active. Please sign in again.';
      handleSessionInvalidated(code, message, false);
    };

    window.addEventListener('froo-session-invalidated', onInvalidated);
    return () => {
      window.removeEventListener('froo-session-invalidated', onInvalidated);
    };
  }, [currentUser, handleSessionInvalidated]);

  // 30-Minute Idle Auto-Timeout (with 60s Warning Modal at 29m) & 25-Second Single-Session Heartbeat
  useEffect(() => {
    if (!currentUser) {
      setIdleWarningRemaining(null);
      return;
    }

    lastActivityRef.current = Date.now();
    let lastRecordedEvent = 0;

    const recordUserActivity = () => {
      const now = Date.now();
      // Throttle DOM activity updates to every 2 seconds; ignore passive mouse moves while countdown modal is open
      if (now - lastRecordedEvent < 2000) return;
      const elapsedSeconds = Math.floor((now - lastActivityRef.current) / 1000);
      if (elapsedSeconds >= IDLE_WARNING_SECONDS) {
        // Once in the final 60s warning window, require explicit "Stay Signed In" click
        return;
      }
      lastRecordedEvent = now;
      lastActivityRef.current = now;
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'click',
    ];
    activityEvents.forEach((evt) =>
      window.addEventListener(evt, recordUserActivity, { passive: true })
    );

    const idleTickInterval = window.setInterval(() => {
      const elapsedSeconds = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      if (elapsedSeconds >= IDLE_LIMIT_SECONDS) {
        handleSessionInvalidated(
          'SESSION_IDLE_TIMEOUT',
          'Your session expired after 30 minutes of inactivity. Please sign in again to continue.',
          true
        );
      } else if (elapsedSeconds >= IDLE_WARNING_SECONDS) {
        const remaining = Math.max(0, IDLE_LIMIT_SECONDS - elapsedSeconds);
        setIdleWarningRemaining(remaining);
      } else {
        setIdleWarningRemaining((prev) => (prev !== null ? null : prev));
      }
    }, 1000);

    // 25-second heartbeat to verify single-device concurrency & refresh server activity timestamp if user was recently active
    const heartbeatInterval = window.setInterval(() => {
      api.checkSession().catch(() => {});
    }, 25000);

    return () => {
      activityEvents.forEach((evt) => window.removeEventListener(evt, recordUserActivity));
      window.clearInterval(idleTickInterval);
      window.clearInterval(heartbeatInterval);
    };
  }, [currentUser, handleSessionInvalidated]);

  const handleStaySignedIn = () => {
    lastActivityRef.current = Date.now();
    setIdleWarningRemaining(null);
    api.checkSession().catch(() => {});
    showToast('Session extended. You remain signed in.');
  };

  // Persist tasks whenever changed
  useEffect(() => {
    saveStoredTasks(tasks);
  }, [tasks]);

  // Compute allowed regional jurisdiction based on user role & cluster
  const { allowedRegions, defaultRegionFilter, scopeLabel } = useMemo(() => {
    if (!currentUser) {
      return {
        allowedRegions: dynamicOffices.map((o) => o.code),
        defaultRegionFilter: 'All',
        scopeLabel: 'Public Overview',
      };
    }

    if (currentUser.role === 'SUPERADMIN' || currentUser.role === 'ADMIN') {
      return {
        allowedRegions: dynamicOffices.map((o) => o.code),
        defaultRegionFilter: 'All',
        scopeLabel: `National Scope (ODDG-FROO & All ${dynamicOffices.length} Regional Offices)`,
      };
    }

    if (currentUser.role === 'CLUSTER_DIRECTOR') {
      const clusterKey = resolveUserClusterCode(currentUser);
      const clusterInfo = FROO_CLUSTERS[clusterKey];
      const regions = clusterInfo ? clusterInfo.regions : [];

      return {
        allowedRegions: regions,
        defaultRegionFilter: 'All',
        scopeLabel: `${clusterInfo?.name || 'Cluster'} Jurisdiction (${regions.join(', ')})`,
      };
    }

    // Regional Supervisor or Standard Staff (FDRO, Licensing Officer, Information Officer)
    const userRegion = currentUser.office;
    return {
      allowedRegions: [userRegion],
      defaultRegionFilter: 'All',
      scopeLabel: `${userRegion} Field Jurisdiction`,
    };
  }, [currentUser, dynamicOffices]);

  // Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [selectedOrigin, setSelectedOrigin] = useState('All');
  const [selectedRegion, setSelectedRegion] = useState(defaultRegionFilter);
  const [selectedStatus, setSelectedStatus] = useState('All');
  const [selectedPriority, setSelectedPriority] = useState('All');

  // Sync region filter when user switches perspective
  useEffect(() => {
    setSelectedRegion(defaultRegionFilter);
  }, [defaultRegionFilter]);

  const canAccessRegionalConfig =
    currentUser?.role === 'SUPERADMIN' ||
    currentUser?.role === 'ADMIN' ||
    currentUser?.role === 'CLUSTER_DIRECTOR' ||
    currentUser?.role === 'REGIONAL_SUPERVISOR';

  // Ensure unauthorized users never stay on SYSTEM_CONFIG or REGIONAL_CONFIG workspace modules
  useEffect(() => {
    if (
      activeWorkspaceModule === 'SYSTEM_CONFIG' &&
      currentUser?.role !== 'SUPERADMIN' &&
      currentUser?.role !== 'ADMIN'
    ) {
      setActiveWorkspaceModule('TASKS');
    } else if (activeWorkspaceModule === 'REGIONAL_CONFIG' && !canAccessRegionalConfig) {
      setActiveWorkspaceModule('TASKS');
    }
  }, [activeWorkspaceModule, currentUser?.role, canAccessRegionalConfig]);

  // Login handler
  const handleLoginSuccess = async (user: UserAccount) => {
    lastActivityRef.current = Date.now();
    setIdleWarningRemaining(null);
    setSessionLogoutReason(null);
    setCurrentUserState(user);
    setActiveView('MY_TASKS');
    setActiveWorkspaceModule('CALENDAR');
    showToast(`Welcome back, ${user.firstName} ${user.lastName}! Access granted.`);

    // Fetch fresh task and user list with the authenticated token
    try {
      const [usersRes, tasksRes] = await Promise.allSettled([
        api.getUsers(),
        api.getTasks(),
      ]);
      if (usersRes.status === 'fulfilled' && Array.isArray(usersRes.value)) {
        saveStoredUsers(usersRes.value);
        setAllStaffUsers(getStoredUsers());
      }
      if (tasksRes.status === 'fulfilled' && Array.isArray(tasksRes.value)) {
        setDbStatus('online');
        const merged = await syncTasksFromBackend(tasksRes.value);
        setTasks(merged);
        saveStoredTasks(merged);
      }
    } catch {
      // Keep existing tasks and users
    }
  };

  // Logout handler
  const handleLogout = () => {
    api.logout('MANUAL').catch(() => {});
    if (currentUser) {
      logSystemAction(
        'USER_LOGOUT',
        currentUser,
        `User ${currentUser.firstName} ${currentUser.lastName} signed out of the system.`
      );
    }
    setSessionLogoutReason(null);
    setAuthToken(null);
    setSessionId(null);
    setCurrentUser(null);
    setCurrentUserState(null);
    closeAllWorkspaceModals();
    showToast('You have been safely signed out.');
  };

  // Quick switch between demo personas
  const handleSwitchUser = (target: UserAccount) => {
    const updated: UserAccount = {
      ...target,
      status: 'active',
      lastLogin: new Date().toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      lastActivity: 'Active in session',
    };
    setCurrentUser(updated);
    setCurrentUserState(updated);
    setActiveView('MY_TASKS');
    showToast(`Switched perspective to ${updated.firstName} ${updated.lastName} (${updated.role})`);
  };

  const handleRefreshUserList = () => {
    const list = getStoredUsers();
    setAllStaffUsers(list);
    // If current user was updated or deleted
    if (currentUser) {
      const match = list.find((u) => u.id === currentUser.id);
      if (match) {
        if (match.status === 'deactivated') {
          handleLogout();
        } else {
          setCurrentUserState(match);
        }
      }
    }
  };

  // 1. Jurisdiction base tasks (filtered by user's authorized role, direct assignment, creation, or regions)
  const jurisdictionTasks = useMemo(() => {
    return tasks.filter((task) => {
      if (!currentUser) return true;
      if (currentUser.role === 'SUPERADMIN' || currentUser.role === 'ADMIN') return true;
      if (isUserAssignedToTask(task, currentUser) || isUserCreatedTask(task, currentUser)) return true;
      return allowedRegions.some(
        (ar) =>
          doesRegionMatch(task.region, ar) ||
          (task.assignedOffice ? doesRegionMatch(task.assignedOffice, ar) : false)
      );
    });
  }, [tasks, currentUser, allowedRegions]);

  // View 1: My Tasks (Strictly tasks directly assigned to or created by the current user)
  const myTasks = useMemo(() => {
    if (!currentUser) return jurisdictionTasks;
    return jurisdictionTasks.filter((task) => {
      return (
        isUserAssignedToTask(task, currentUser) ||
        isUserCreatedTask(task, currentUser)
      );
    });
  }, [jurisdictionTasks, currentUser]);

  // View 2: Tasks to Receive (Strictly unreceived Open tasks directly assigned to the current user)
  const tasksToReceive = useMemo(() => {
    if (!currentUser) return [];
    return jurisdictionTasks.filter((task) => {
      if (task.status !== 'Open' || task.receivedAt) return false;
      return isUserAssignedToTask(task, currentUser);
    });
  }, [jurisdictionTasks, currentUser]);

  // View 3: All Tasks (Tasks visible according to the user's existing role and jurisdiction)
  const allTasks = jurisdictionTasks;

  // Active view base tasks
  const activeViewTasks = useMemo(() => {
    switch (activeView) {
      case 'MY_TASKS':
        return myTasks;
      case 'TASKS_TO_RECEIVE':
        return tasksToReceive;
      case 'ALL_TASKS':
      default:
        return allTasks;
    }
  }, [activeView, myTasks, tasksToReceive, allTasks]);

  // Filtered Tasks logic (reflects active view + dropdown filters)
  const filteredTasks = useMemo(() => {
    return activeViewTasks.filter((task) => {
      // 1. Region Dropdown Filter
      if (selectedRegion !== 'All') {
        if (!doesRegionMatch(task.region, selectedRegion)) return false;
      }

      // 2. Search Query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchesTitle = task.taskTitle.toLowerCase().includes(query);
        const matchesAssigned = task.assignedTo.toLowerCase().includes(query);
        const matchesLocation = (task.location || '').toLowerCase().includes(query);
        const matchesDesc = (task.description || '').toLowerCase().includes(query);
        const matchesId = task.id.toLowerCase().includes(query);
        const matchesDtn = (task.dtn || '').toLowerCase().includes(query);
        if (!matchesTitle && !matchesAssigned && !matchesLocation && !matchesDesc && !matchesId && !matchesDtn) {
          return false;
        }
      }

      // 3. Category
      if (selectedCategory !== 'All' && task.category !== selectedCategory) {
        return false;
      }

      // 4. Origin
      if (selectedOrigin !== 'All' && task.origin !== selectedOrigin) {
        return false;
      }

      // 5. Status
      if (selectedStatus !== 'All' && task.status !== selectedStatus) {
        return false;
      }

      // 6. Priority
      if (selectedPriority !== 'All' && task.priority !== selectedPriority) {
        return false;
      }

      return true;
    });
  }, [
    activeViewTasks,
    selectedRegion,
    searchQuery,
    selectedCategory,
    selectedOrigin,
    selectedStatus,
    selectedPriority,
  ]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    selectedCategory !== 'All' ||
    selectedOrigin !== 'All' ||
    selectedRegion !== defaultRegionFilter ||
    selectedStatus !== 'All' ||
    selectedPriority !== 'All';

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedCategory('All');
    setSelectedOrigin('All');
    setSelectedRegion(defaultRegionFilter);
    setSelectedStatus('All');
    setSelectedPriority('All');
  };

  // Task creation
  const handleCreateTask = async (newTask: Task, syncToFis = false) => {
    try {
      const created = await api.createTask({
        taskTitle: newTask.taskTitle,
        category: newTask.category,
        origin: newTask.origin,
        originDetails: newTask.originDetails,
        assignedTo: newTask.assignedTo,
        region: newTask.region,
        dueDate: newTask.dueDate,
        dueEndDate: newTask.dueEndDate,
        scheduledDate: newTask.scheduledDate,
        location: newTask.location,
        description: newTask.description,
        priority: newTask.priority,
        dtn: newTask.dtn,
        isManualCreate: true,
        syncToFis,
      });

      if (created) {
        setDbStatus('online');
        setTasks((prev) => {
          const next = [created, ...prev.filter((t) => t.id !== created.id)];
          saveStoredTasks(next);
          return next;
        });
        showToast(
          syncToFis && created.dtn && /^\d{14}$/.test(created.dtn)
            ? `Task "${created.taskTitle}" created & logged to FDA FIS Doctrack.`
            : `Task "${created.taskTitle}" saved and assigned to ${created.assignedTo}.`
        );
        return;
      }
    } catch (err: any) {
      console.warn('API task creation note:', err.message);
    }

    setTasks((prev) => {
      const next = [newTask, ...prev.filter((t) => t.id !== newTask.id)];
      saveStoredTasks(next);
      return next;
    });
    showToast(`Task "${newTask.taskTitle}" created and assigned to ${newTask.assignedTo}.`);

    if (currentUser) {
      logSystemAction(
        'TASK_CREATED',
        currentUser,
        `Created operational task: "${newTask.taskTitle}" in ${newTask.region}. Assigned to ${newTask.assignedTo}.`,
        { targetEntityId: newTask.id, targetEntityName: newTask.taskTitle }
      );
    }
  };

  // Update existing task
  const handleUpdateTask = (updatedTask: Task) => {
    setTasks((prev) => {
      const next = prev.map((t) => (t.id === updatedTask.id ? updatedTask : t));
      saveStoredTasks(next);
      return next;
    });
    if (selectedTask?.id === updatedTask.id) {
      setSelectedTask(updatedTask);
    }
    showToast(`Task details and dispatch slips updated.`);
  };

  // Delete task
  const handleDeleteTask = async (taskId: string) => {
    const target = tasks.find((t) => t.id === taskId);
    try {
      await api.deleteTask(taskId);
    } catch (err: any) {
      console.error('Backend delete task error:', err.message);
      showToast(`Unable to delete task: ${err.message || 'Server error'}`);
      return;
    }

    setTasks((prev) => {
      const next = prev.filter((t) => t.id !== taskId);
      saveStoredTasks(next);
      return next;
    });
    if (selectedTask?.id === taskId) {
      setSelectedTask(null);
    }

    // Re-fetch authoritative task list from MySQL backend to guarantee synchronization
    try {
      const remoteTasks = await api.getTasks();
      if (Array.isArray(remoteTasks)) {
        const merged = await syncTasksFromBackend(remoteTasks);
        setTasks(merged);
        saveStoredTasks(merged);
      }
    } catch {
      // Keep local filtered state
    }

    showToast('Task deleted permanently.');

    if (currentUser && target) {
      logSystemAction(
        'TASK_DELETED',
        currentUser,
        `Deleted operational task: "${target.taskTitle}" (${target.region}).`,
        { targetEntityId: taskId, targetEntityName: target.taskTitle }
      );
    }
  };

  // Trigger receipt confirmation modal
  const handlePromptReceiveTask = (taskToReceive: Task) => {
    setTaskToConfirmReceive(taskToReceive);
  };

  // Confirmed Receive Task handler with validation, identity & timestamp recording
  const handleConfirmAcceptTask = async (taskToReceive: Task, syncToFis = true) => {
    const validation = validateCanReceiveTask(taskToReceive, currentUser);
    if (!validation.allowed) {
      showToast(validation.reason || 'You are not authorized to receive this task.');
      setTaskToConfirmReceive(null);
      return;
    }

    if (dbStatus === 'online') {
      try {
        const updated = await api.receiveTask(taskToReceive.id, syncToFis);
        if (updated) {
          setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
          if (selectedTask?.id === updated.id) {
            setSelectedTask(updated);
          }
          setTaskToConfirmReceive(null);
          showToast(
            syncToFis && updated.dtn && /^\d{14}$/.test(updated.dtn)
              ? `Task "${updated.taskTitle}" received & receipt logged to FDA FIS Doctrack.`
              : `Task "${updated.taskTitle}" officially received & accepted into execution.`
          );
          return;
        }
      } catch (err: any) {
        console.warn('Backend receive task notice:', err.message);
      }
    }

    const actorName = currentUser
      ? `${currentUser.firstName} ${currentUser.lastName}`
      : taskToReceive.assignedTo;
    const actorOffice = currentUser?.office || taskToReceive.region;
    const actorPosition = currentUser?.position || 'Authorized Staff';

    const formattedNow = formatDateTime(new Date());
    const newActivity: ActivityItem = {
      id: `act-${Date.now()}`,
      action: `Task received and accepted into In-Progress execution.`,
      actor: actorName,
      actorOffice: actorOffice,
      date: formattedNow,
      notes: `Official receipt recorded by ${actorName} (${actorPosition}, ${actorOffice}). Task execution initiated.`,
      newStatus: 'In Progress',
    };

    const updated: Task = {
      ...taskToReceive,
      status: 'In Progress',
      receivedAt: new Date().toISOString(),
      receivedBy: `${actorName} (${actorPosition}, ${actorOffice})`,
      activityHistory: [newActivity, ...(taskToReceive.activityHistory || [])],
    };

    setTasks((prev) => prev.map((t) => (t.id === taskToReceive.id ? updated : t)));
    if (selectedTask?.id === taskToReceive.id) {
      setSelectedTask(updated);
    }

    if (currentUser) {
      logSystemAction(
        'TASK_RECEIVED',
        currentUser,
        `Task "${taskToReceive.taskTitle}" (DTN: ${taskToReceive.dtn || 'N/A'}) received and accepted by ${actorName}. Status updated to In Progress.`,
        { targetEntityId: taskToReceive.id, targetEntityName: taskToReceive.taskTitle }
      );
    }

    setTaskToConfirmReceive(null);
    showToast(`Task "${taskToReceive.taskTitle}" officially received & accepted into execution.`);
  };

  // If not logged in, render the official FDA FROO Landing Page
  if (!currentUser) {
    return <LandingPage onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-800 flex flex-col font-sans overflow-x-hidden">
      {/* Toast */}
      {toastMessage && (
        <div className="fixed bottom-20 left-4 right-4 md:left-auto md:bottom-6 md:right-6 z-50 bg-slate-900 text-white text-xs px-4 py-2.5 rounded-xl md:rounded-lg shadow-lg flex items-center gap-2 border border-slate-700 animate-in fade-in slide-in-from-bottom-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="leading-snug">{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <Header
        onCreateTask={() => setIsCreateModalOpen(true)}
        currentUser={currentUser}
        onLogout={handleLogout}
        onOpenUserManagement={() => setIsUserManagementOpen(true)}
        onOpenSystemLogs={() => setIsSystemLogsOpen(true)}
        onOpenRegionalOverview={() => setIsRegionalOverviewOpen(true)}
        onOpenChangePassword={() => setIsChangePasswordOpen(true)}
        selectedRegionFilter={selectedRegion}
        onSelectRegionFilter={setSelectedRegion}
        allowedRegions={allowedRegions}
        scopeLabel={scopeLabel}
        allStaffUsers={allStaffUsers}
        dbStatus={dbStatus}
        activeWorkspaceModule={activeWorkspaceModule}
        onSelectWorkspaceModule={setActiveWorkspaceModule}
      />

      {/* Workspace Body with Left Collapsible Sidebar Rail on Desktop */}
      <div className="flex-1 flex min-h-0">
        <WorkspaceSidebar
          activeModule={activeWorkspaceModule}
          onSelectModule={setActiveWorkspaceModule}
          totalTasksCount={allTasks.length}
          tasksToReceiveCount={tasksToReceive.length}
          fisConnectionMode={fisConnectionMode}
          isSuperAdmin={currentUser.role === 'SUPERADMIN' || currentUser.role === 'ADMIN'}
          canAccessRegionalConfig={canAccessRegionalConfig}
          onOpenRegionalOverview={() => setIsRegionalOverviewOpen(true)}
          onOpenUserManagement={() => setIsUserManagementOpen(true)}
          onOpenSystemLogs={() => setIsSystemLogsOpen(true)}
          pendingUsersCount={allStaffUsers.filter((u) => u.status === 'pending').length}
        />

        {/* Main Body */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 pb-24 md:py-6 min-w-0">
          {activeWorkspaceModule === 'SYSTEM_CONFIG' &&
          (currentUser.role === 'SUPERADMIN' || currentUser.role === 'ADMIN') ? (
            <SystemConfigModule
              currentUser={currentUser}
              onShowToast={showToast}
            />
          ) : activeWorkspaceModule === 'REGIONAL_CONFIG' && canAccessRegionalConfig ? (
            <RegionalConfigModule
              currentUser={currentUser}
              allowedRegions={allowedRegions}
              allStaffUsers={allStaffUsers}
              onShowToast={showToast}
            />
          ) : activeWorkspaceModule === 'CALENDAR' ? (
            <ActivityCalendarModule
              tasks={jurisdictionTasks}
              currentUser={currentUser}
              allowedRegions={allowedRegions}
              selectedRegionFilter={selectedRegion}
              onSelectRegionFilter={setSelectedRegion}
              onSelectTask={(task) => setSelectedTask(task)}
              onCreateTask={() => setIsCreateModalOpen(true)}
              tasksToReceiveCount={tasksToReceive.length}
              onNavigateToTasks={(view, status = 'All') => {
                setActiveWorkspaceModule('TASKS');
                setActiveView(view);
                setSelectedStatus(status);
              }}
            />
          ) : activeWorkspaceModule === 'FIS_DOCTRACK' ? (
            <FisDoctrackModule
              currentUser={currentUser}
              tasks={tasks}
              onBackToTasks={() => setActiveWorkspaceModule('TASKS')}
              onOpenTaskDetails={(task) => setSelectedTask(task)}
              onTasksSynced={async () => {
                try {
                  const remoteTasks = await api.getTasks();
                  if (Array.isArray(remoteTasks)) {
                    const merged = await syncTasksFromBackend(remoteTasks);
                    setTasks(merged);
                    saveStoredTasks(merged);
                  }
                } catch {
                  // Ignore refresh error
                }
              }}
              onShowToast={showToast}
              onConnectionModeChange={setFisConnectionMode}
            />
          ) : (
            <>
              {/* Separate Task Views Tabs (My Tasks, Tasks to Receive, All Tasks) */}
              <TaskViewTabs
                activeView={activeView}
                onSelectView={(v) => {
                  setActiveView(v);
                  setSelectedStatus('All');
                }}
                myTasksCount={myTasks.length}
                tasksToReceiveCount={tasksToReceive.length}
                allTasksCount={allTasks.length}
              />

              {/* Metric Cards - counts reflect active view base tasks */}
              <StatsCards
                tasks={activeViewTasks}
                activeStatusFilter={selectedStatus}
                onSelectStatusFilter={setSelectedStatus}
              />

              {/* Filters Bar (matching screenshot 1) */}
              <FiltersBar
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                selectedCategory={selectedCategory}
                onCategoryChange={setSelectedCategory}
                selectedOrigin={selectedOrigin}
                onOriginChange={setSelectedOrigin}
                selectedRegion={selectedRegion}
                onRegionChange={setSelectedRegion}
                selectedStatus={selectedStatus}
                onStatusChange={setSelectedStatus}
                selectedPriority={selectedPriority}
                onPriorityChange={setSelectedPriority}
                onResetFilters={handleResetFilters}
                hasActiveFilters={hasActiveFilters}
                allowedRegions={allowedRegions}
                userRole={currentUser.role}
                scopeLabel={scopeLabel}
              />

              {/* Task List (Modern Table + Kanban Board on Desktop, Streamlined Card Feed on Mobile) */}
              <TaskList
                tasks={filteredTasks}
                onSelectTask={(task) => setSelectedTask(task)}
                selectedTaskId={selectedTask?.id}
                onReceiveTask={handlePromptReceiveTask}
                currentUser={currentUser}
                currentUserName={`${currentUser.firstName} ${currentUser.lastName}`}
                activeView={activeView}
              />
            </>
          )}

          {/* Footer Note */}
          <div className="mt-8 pt-4 border-t border-slate-200 text-center text-xs text-slate-400 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#056839]" />
              <span>Field Regulatory Operations Office (FROO) Task Tracking Portal</span>
            </div>
            <div>Food and Drug Administration Philippines • Department of Health</div>
          </div>
        </main>
      </div>

      {/* Create Task Modal (matching screenshot 2) */}
      <CreateTaskModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onCreate={handleCreateTask}
        currentUser={currentUser}
        allowedRegions={allowedRegions}
        allStaffUsers={allStaffUsers}
      />

      {/* Task Details Drawer (matching screenshots 3 & 4 + Dispatch & Approvals) */}
      <TaskDetailsDrawer
        task={selectedTask}
        isOpen={Boolean(selectedTask)}
        onClose={() => setSelectedTask(null)}
        onUpdateTask={handleUpdateTask}
        onDeleteTask={handleDeleteTask}
        currentUser={currentUser}
        allTasks={tasks}
        allStaffUsers={allStaffUsers}
        onPromptReceiveTask={handlePromptReceiveTask}
      />

      {/* Receive and Accept Task Confirmation Modal */}
      <ReceiveTaskModal
        isOpen={Boolean(taskToConfirmReceive)}
        onClose={() => setTaskToConfirmReceive(null)}
        task={taskToConfirmReceive}
        currentUser={currentUser}
        onConfirmAccept={handleConfirmAcceptTask}
      />

      {/* Regional Workload & Directory Modal */}
      <RegionalOverviewModal
        isOpen={isRegionalOverviewOpen}
        onClose={() => setIsRegionalOverviewOpen(false)}
        tasks={jurisdictionTasks}
        onSelectOfficeFilter={(code) => setSelectedRegion(code)}
        currentOfficeFilter={selectedRegion}
        allowedRegions={allowedRegions}
      />

      {/* User Management Modal (Admin & Superadmin only) */}
      <UserManagementModal
        isOpen={isUserManagementOpen}
        onClose={() => setIsUserManagementOpen(false)}
        currentUser={currentUser}
        onUserListChanged={handleRefreshUserList}
      />

      {/* Global System Logs Modal (Admin & Superadmin only) */}
      <SystemLogsModal
        isOpen={isSystemLogsOpen}
        onClose={() => setIsSystemLogsOpen(false)}
        currentUser={currentUser}
      />

      {/* Change Account Password Modal */}
      <ChangePasswordModal
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
        currentUser={currentUser}
        onSuccessToast={showToast}
      />

      {/* 30-Minute Idle Auto-Timeout 60s Warning Modal */}
      <SessionTimeoutModal
        isOpen={idleWarningRemaining !== null}
        remainingSeconds={idleWarningRemaining ?? 60}
        userName={`${currentUser.firstName} ${currentUser.lastName}`}
        onStaySignedIn={handleStaySignedIn}
        onSignOutNow={handleLogout}
      />

      {/* Mobile Fixed Thumb-Zone Bottom Navigation (< 768px) */}
      <MobileBottomNav
        activeWorkspaceModule={activeWorkspaceModule}
        activeView={activeView}
        onSelectCalendar={() => setActiveWorkspaceModule('CALENDAR')}
        onSelectView={(v) => {
          setActiveWorkspaceModule('TASKS');
          setActiveView(v);
          setSelectedStatus('All');
        }}
        onCreateTask={() => setIsCreateModalOpen(true)}
        myTasksCount={myTasks.length}
        tasksToReceiveCount={tasksToReceive.length}
      />
    </div>
  );
}
