import React, { useState, useEffect } from 'react';
import {
  X,
  Calendar,
  MapPin,
  User,
  Building,
  CheckCircle,
  AlertTriangle,
  Clock,
  Send,
  Edit2,
  Trash2,
  Check,
  ChevronDown,
  History,
  FileText,
  BadgeAlert,
  ArrowRight,
  Truck,
  FileCheck,
  FileDown,
  Eye,
  Plus,
  CheckCircle2,
  Inbox,
  ThumbsUp,
  ThumbsDown,
  ShieldAlert,
  ShieldCheck,
  Mail,
  UserPlus,
  Users,
  Database,
  CornerUpLeft,
} from 'lucide-react';
import { Task, TaskStatus, TaskPriority, ActivityItem, FrooUserPersona, DispatchSlip, DispatchStatus } from '../types/task';
import { UserAccount } from '../types/auth';
import { formatDate, formatDateRange, formatDateTime, getDateSpanDays } from '../utils/storage';
import { OUTCOMES, STATUSES, FROO_OFFICES, CATEGORIES } from '../data/offices';
import { logSystemAction, getStoredUsers } from '../utils/authStorage';
import {
  doesRegionMatch,
  splitAssigneeNames,
  isUserAssignedToTask,
  isUserCreatedTask,
} from '../utils/taskAuthorization';
import { getRegionsForCluster, resolveUserClusterCode } from '../data/clusters';
import { CreateDispatchModal } from './CreateDispatchModal';
import { DispatchSlipPreviewModal } from './DispatchSlipPreviewModal';
import { useSystemConfig } from '../utils/systemConfigStorage';
import { useRegionalConfig, findSignatureForOfficer, sortStaffByOffice } from '../utils/regionalConfigStorage';
import { api } from '../api/client';

interface TaskDetailsDrawerProps {
  task: Task | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdateTask: (updatedTask: Task) => void;
  onDeleteTask: (taskId: string) => void;
  currentPersona?: FrooUserPersona;
  currentUser?: UserAccount | null;
  allTasks?: Task[];
  allStaffUsers?: UserAccount[];
  onPromptReceiveTask?: (task: Task) => void;
}

export const TaskDetailsDrawer: React.FC<TaskDetailsDrawerProps> = ({
  task,
  isOpen,
  onClose,
  onUpdateTask,
  onDeleteTask,
  currentPersona,
  currentUser,
  allTasks = [],
  allStaffUsers,
  onPromptReceiveTask,
}) => {
  const [systemConfig] = useSystemConfig();
  const [regionalConfig] = useRegionalConfig();
  const dynamicOutcomes = systemConfig.outcomes?.length ? systemConfig.outcomes : OUTCOMES;

  // Dispatch state
  const [isCreateDispatchOpen, setIsCreateDispatchOpen] = useState(false);
  const [previewDispatchSlip, setPreviewDispatchSlip] = useState<DispatchSlip | null>(null);
  const [dispatchToEdit, setDispatchToEdit] = useState<DispatchSlip | null>(null);

  // Complete Task Modal state
  const [isCompleteModalOpen, setIsCompleteModalOpen] = useState(false);
  const [completionOutcome, setCompletionOutcome] = useState('Compliant - Passed');
  const [completionRemarks, setCompletionRemarks] = useState('');
  const [syncCompletionToFis, setSyncCompletionToFis] = useState(true);

  // Activity update form state
  const [actionTitle, setActionTitle] = useState('');
  const [activityNotes, setActivityNotes] = useState('');
  const [activityStatusChange, setActivityStatusChange] = useState<string>('no-change');
  const [syncActivityToFis, setSyncActivityToFis] = useState(true);

  // On-demand single activity item push to FIS state
  const [syncingActivityId, setSyncingActivityId] = useState<string | null>(null);
  const [syncedActivityIds, setSyncedActivityIds] = useState<string[]>([]);
  const [fisSyncNotice, setFisSyncNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Edit fields mode
  const [isEditingDetails, setIsEditingDetails] = useState(false);
  const [editDtn, setEditDtn] = useState(task?.dtn || '');
  const [editDueDateMode, setEditDueDateMode] = useState<'single' | 'range'>(
    task?.dueEndDate && task.dueEndDate > task.dueDate ? 'range' : 'single'
  );
  const [editDueDate, setEditDueDate] = useState(task?.dueDate || '');
  const [editDueEndDate, setEditDueEndDate] = useState(task?.dueEndDate || '');
  const [editScheduledDate, setEditScheduledDate] = useState(task?.scheduledDate || '');
  const [editLocation, setEditLocation] = useState(task?.location || '');
  const [editOutcome, setEditOutcome] = useState(task?.outcome || 'Scheduled');
  const [editRemarks, setEditRemarks] = useState(task?.remarks || '');
  const [editAssignedTo, setEditAssignedTo] = useState(task?.assignedTo || '');
  const [editRegion, setEditRegion] = useState(task?.region || '');

  // Email reminder state
  const [isConfirmingReminder, setIsConfirmingReminder] = useState(false);
  const [isSendingReminder, setIsSendingReminder] = useState(false);
  const [reminderCooldown, setReminderCooldown] = useState(0);
  const [reminderFeedback, setReminderFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);

  // Route back to creator state
  const [isRoutingBack, setIsRoutingBack] = useState(false);
  const [routeBackRemarks, setRouteBackRemarks] = useState('');
  const [isSubmittingRouteBack, setIsSubmittingRouteBack] = useState(false);
  const [routeBackError, setRouteBackError] = useState('');
  const [routeBackNotice, setRouteBackNotice] = useState<string | null>(null);

  // Inline delete confirmation state (avoids browser popup blockers)
  const [isConfirmingDeleteTask, setIsConfirmingDeleteTask] = useState(false);
  const [isDeletingTask, setIsDeletingTask] = useState(false);

  // Inline confirmation for Dispatch Slip actions (Recommending Approval / Approved by / Disapproved / Delete)
  const [confirmingDispatchAction, setConfirmingDispatchAction] = useState<{
    slipId: string;
    type: 'recommend' | 'approve' | 'reject' | 'delete';
  } | null>(null);
  const [rejectDispatchReason, setRejectDispatchReason] = useState('');

  // Add more personnel state (under Operational Details)
  const [isAddingPersonnel, setIsAddingPersonnel] = useState(false);
  const [selectedNewPersonnel, setSelectedNewPersonnel] = useState<string[]>([]);
  const [customPersonnelInput, setCustomPersonnelInput] = useState('');
  const [showAllOfficesPersonnel, setShowAllOfficesPersonnel] = useState(false);
  const [isConfirmingAddPersonnel, setIsConfirmingAddPersonnel] = useState(false);
  const [isSavingPersonnel, setIsSavingPersonnel] = useState(false);

  useEffect(() => {
    setReminderFeedback(null);
    setIsConfirmingReminder(false);
    setReminderCooldown(0);
    setIsRoutingBack(false);
    setRouteBackRemarks('');
    setIsSubmittingRouteBack(false);
    setRouteBackError('');
    setRouteBackNotice(null);
    setIsConfirmingDeleteTask(false);
    setIsDeletingTask(false);
    setConfirmingDispatchAction(null);
    setRejectDispatchReason('');
    setIsAddingPersonnel(false);
    setSelectedNewPersonnel([]);
    setCustomPersonnelInput('');
    setShowAllOfficesPersonnel(false);
    setIsConfirmingAddPersonnel(false);
    setIsSavingPersonnel(false);
    if (task) {
      setEditDtn(task.dtn || '');
      setEditDueDateMode(task.dueEndDate && task.dueEndDate > task.dueDate ? 'range' : 'single');
      setEditDueDate(task.dueDate || '');
      setEditDueEndDate(task.dueEndDate || '');
      setEditScheduledDate(task.scheduledDate || '');
      setEditLocation(task.location || '');
      setEditOutcome(task.outcome || 'Scheduled');
      setEditRemarks(task.remarks || '');
      setEditAssignedTo(task.assignedTo);
      setEditRegion(task.region);
    }
  }, [task?.id]);

  // Countdown timer for anti-spam email reminder cooldown
  useEffect(() => {
    if (reminderCooldown <= 0) return;
    const timer = setInterval(() => {
      setReminderCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [reminderCooldown]);

  if (!isOpen || !task) return null;

  // Active user name and office fallback
  const actorName = currentUser
    ? `${currentUser.firstName} ${currentUser.lastName}`
    : currentPersona?.name || 'Authorized Officer';
  const actorOffice = currentUser?.office || currentPersona?.officeName || task.region;
  const shortActorAlias = currentUser
    ? `${currentUser.firstName.trim().charAt(0).toUpperCase()}. ${currentUser.lastName.trim()}`
    : actorName;
  const hasValid14DigitDtn = Boolean(task.dtn && /^\d{14}$/.test(task.dtn.trim()));

  // Push any individual Activity History entry to FDA FIS (doctrack.fda.gov.ph)
  const handlePushActivityItemToFis = async (item: ActivityItem) => {
    if (!hasValid14DigitDtn || syncingActivityId) return;
    const cleanNote = (item.notes || '').replace(/\s*•?\s*\[Logged to FDA FIS Doctrack\]/gi, '').trim();
    const remarkText = cleanNote ? `${item.action} — ${cleanNote}` : item.action;

    setSyncingActivityId(item.id);
    setFisSyncNotice(null);
    try {
      const res = await api.syncTaskActivityToFis(task.id, remarkText);
      setSyncedActivityIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
      setFisSyncNotice({
        type: 'success',
        message: `Written to FDA FIS (${res.mode === 'LIVE_FIS' ? 'Live FIS' : 'Local Test Mode'}): ${
          res.finalRemarks || remarkText
        }`,
      });
    } catch (err: any) {
      setFisSyncNotice({
        type: 'error',
        message: err?.message || 'Could not write activity log to FDA FIS.',
      });
    } finally {
      setSyncingActivityId(null);
    }
  };

  // Receive Task handler
  const handleReceiveTask = async () => {
    try {
      const updatedFromBackend = await api.receiveTask(task.id);
      if (updatedFromBackend) {
        onUpdateTask(updatedFromBackend);
        return;
      }
    } catch {
      // Fallback to local state when local MySQL container is offline
    }

    const formattedNow = formatDateTime(new Date());
    const newActivity: ActivityItem = {
      id: `act-${Date.now()}`,
      action: `Task received and accepted into In-Progress execution.`,
      actor: actorName,
      actorOffice: actorOffice,
      date: formattedNow,
      notes: `Official receipt recorded by ${actorName}. Task execution initiated.`,
      newStatus: 'In Progress',
    };

    const updatedTask: Task = {
      ...task,
      status: 'In Progress',
      receivedAt: new Date().toISOString(),
      receivedBy: actorName,
      activityHistory: [newActivity, ...(task.activityHistory || [])],
    };

    onUpdateTask(updatedTask);

    if (currentUser) {
      logSystemAction(
        'TASK_RECEIVED',
        currentUser,
        `Task "${task.taskTitle}" received and accepted by ${actorName}. Status updated to In Progress.`,
        { targetEntityId: task.id, targetEntityName: task.taskTitle }
      );
    }
  };

  // Resolve clean creator display name (strip trailing office in parentheses if present)
  const cleanCreatorName = (task.createdBy || 'Task Creator')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim() || 'Task Creator';

  const isAlreadyAssignedOnlyToCreator = (() => {
    const assignees = splitAssigneeNames(task.assignedTo).map((n) =>
      n.replace(/\s*\([^)]*\)\s*/g, '').toLowerCase().trim()
    );
    return (
      assignees.length === 1 &&
      assignees[0] === cleanCreatorName.toLowerCase()
    );
  })();

  const isCurrentUserCreator = isUserCreatedTask(task, currentUser || null);
  const canRouteBackToCreator = (() => {
    if (task.status === 'Completed') return false;
    if (isCurrentUserCreator && isAlreadyAssignedOnlyToCreator) return false;
    if (!currentUser) return true;
    const role = (currentUser.role || '').toUpperCase();
    if (role === 'SUPERADMIN' || role === 'ADMIN' || role === 'CLUSTER_DIRECTOR') {
      return true;
    }
    return (
      isUserAssignedToTask(task, currentUser) ||
      doesRegionMatch(task.region, currentUser.office)
    );
  })();

  // Route Back to Creator handler
  const handleConfirmRouteBack = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = routeBackRemarks.trim();
    if (!trimmed) {
      setRouteBackError('Please enter short remarks explaining why you are routing this task back.');
      return;
    }
    if (trimmed.length > 500) {
      setRouteBackError('Remarks must be 500 characters or fewer.');
      return;
    }

    setIsSubmittingRouteBack(true);
    setRouteBackError('');
    const previousAssignees = task.assignedTo || 'Assigned Personnel';

    try {
      const updatedFromBackend = await api.routeBackTask(task.id, trimmed);
      if (updatedFromBackend) {
        onUpdateTask(updatedFromBackend);
        setIsRoutingBack(false);
        setRouteBackRemarks('');
        setRouteBackNotice(
          `Task routed back to ${cleanCreatorName} with your remarks.`
        );
        return;
      }
    } catch (err: any) {
      const msg = String(err?.message || '');
      // Surface real validation / authorization errors from the backend
      if (
        msg.includes('authorized') ||
        msg.includes('Completed') ||
        msg.includes('remarks') ||
        msg.includes('500 characters')
      ) {
        setRouteBackError(msg);
        setIsSubmittingRouteBack(false);
        return;
      }
      // Otherwise fall back to local state update when MySQL backend is offline
    } finally {
      setIsSubmittingRouteBack(false);
    }

    const formattedNow = formatDateTime(new Date());
    const routedRemarksSummary = `[Routed back by ${actorName} (${actorOffice})]: ${trimmed}`;
    const newActivity: ActivityItem = {
      id: `act-${Date.now()}`,
      action: `Task routed back to creator (${cleanCreatorName})`,
      actor: actorName,
      actorOffice: actorOffice,
      date: formattedNow,
      notes: `Reason: ${trimmed} • Previously assigned to: ${previousAssignees}`,
      newStatus: 'Open',
    };

    const updatedTask: Task = {
      ...task,
      status: 'Open',
      assignedTo: cleanCreatorName,
      receivedAt: undefined,
      receivedBy: undefined,
      remarks: routedRemarksSummary,
      activityHistory: [newActivity, ...(task.activityHistory || [])],
    };

    onUpdateTask(updatedTask);
    setIsRoutingBack(false);
    setRouteBackRemarks('');
    setRouteBackNotice(`Task routed back to ${cleanCreatorName} with your remarks.`);

    if (currentUser) {
      logSystemAction(
        'TASK_ROUTED_BACK',
        currentUser,
        `Task "${task.taskTitle}" routed back to creator (${cleanCreatorName}) by ${actorName}. Reason: ${trimmed}`,
        { targetEntityId: task.id, targetEntityName: task.taskTitle }
      );
    }
  };

  // Send Email Reminder handler (only called after explicit user confirmation)
  const handleSendReminderEmail = async () => {
    if (isSendingReminder || reminderCooldown > 0) return;
    try {
      setIsSendingReminder(true);
      setIsConfirmingReminder(false);
      setReminderFeedback(null);
      const res = await api.sendTaskReminder(task.id);
      if (res.task) {
        onUpdateTask(res.task);
      }
      // Enforce 60-second anti-spam cooldown after sending
      setReminderCooldown(60);
      if (res.sent) {
        setReminderFeedback({
          type: 'success',
          message: `Email reminder sent from oddgfroo@fda.gov.ph to: ${res.recipients.join(', ')}`,
        });
      } else {
        setReminderFeedback({
          type: 'info',
          message:
            res.error ||
            `Reminder logged in Activity History for ${
              res.recipients?.join(', ') || task.assignedTo
            }. (Connect GMAIL_WEBHOOK_URL in Railway/.env to enable live email delivery)`,
        });
      }
    } catch (err: any) {
      setReminderFeedback({
        type: 'error',
        message: err?.message || 'Unable to send reminder email right now.',
      });
    } finally {
      setIsSendingReminder(false);
    }
  };

  // Complete Task handler
  const handleConfirmCompletion = async (e: React.FormEvent) => {
    e.preventDefault();
    const shouldSyncFis = hasValid14DigitDtn && syncCompletionToFis;
    try {
      const updatedFromBackend = await api.completeTask(task.id, {
        outcome: completionOutcome,
        remarks: completionRemarks || undefined,
        syncToFis: shouldSyncFis,
      });
      if (updatedFromBackend) {
        onUpdateTask(updatedFromBackend);
        setIsCompleteModalOpen(false);
        return;
      }
    } catch {
      // Fallback to local state when local MySQL container is offline
    }

    const formattedNow = formatDateTime(new Date());
    const baseNote = completionRemarks || 'Task concluded and marked as completed.';

    const newActivity: ActivityItem = {
      id: `act-${Date.now()}`,
      action: `Task marked as Completed. Final Outcome: ${completionOutcome}.`,
      actor: actorName,
      actorOffice: actorOffice,
      date: formattedNow,
      notes: shouldSyncFis ? `${baseNote} • [Logged to FDA FIS Doctrack]` : baseNote,
      newStatus: 'Completed',
    };

    const updatedTask: Task = {
      ...task,
      status: 'Completed',
      outcome: completionOutcome,
      remarks: completionRemarks ? `${task.remarks ? task.remarks + ' | ' : ''}${completionRemarks}` : task.remarks,
      completedAt: new Date().toISOString(),
      completedBy: actorName,
      activityHistory: [newActivity, ...(task.activityHistory || [])],
    };

    onUpdateTask(updatedTask);
    setIsCompleteModalOpen(false);

    if (currentUser) {
      logSystemAction(
        'TASK_COMPLETED',
        currentUser,
        `Task "${task.taskTitle}" marked as Completed. Outcome: ${completionOutcome}.`,
        { targetEntityId: task.id, targetEntityName: task.taskTitle }
      );
    }
  };

  const handleAddActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTitle.trim()) return;

    const newStatus =
      activityStatusChange !== 'no-change'
        ? (activityStatusChange as TaskStatus)
        : undefined;

    const isSuperOrAdmin = currentUser?.role === 'SUPERADMIN' || currentUser?.role === 'ADMIN';
    if (newStatus === 'Open' && (task.receivedAt || task.status !== 'Open') && !isSuperOrAdmin) {
      setFisSyncNotice({
        type: 'error',
        message: 'Action restricted: Ordinary users are not authorized to revert a received task back to Open status.',
      });
      return;
    }

    const shouldSyncFis = hasValid14DigitDtn && syncActivityToFis;

    try {
      const updatedFromBackend = await api.addTaskActivity(task.id, {
        action: actionTitle.trim(),
        notes: activityNotes.trim() || undefined,
        newStatus,
        syncToFis: shouldSyncFis,
      });
      if (updatedFromBackend) {
        onUpdateTask(updatedFromBackend);
        setActionTitle('');
        setActivityNotes('');
        setActivityStatusChange('no-change');
        if (shouldSyncFis) {
          setFisSyncNotice({
            type: 'success',
            message: `Activity log recorded and written to FDA FIS Doctrack for DTN ${task.dtn}.`,
          });
        }
        return;
      }
    } catch {
      // Fallback to local state when local MySQL container is offline
    }

    const rawNote = activityNotes.trim();
    const finalNote = shouldSyncFis
      ? rawNote
        ? `${rawNote} • [Logged to FDA FIS Doctrack]`
        : '[Logged to FDA FIS Doctrack]'
      : rawNote || undefined;

    const newActivity: ActivityItem = {
      id: `act-${Date.now()}`,
      action: actionTitle.trim(),
      actor: actorName,
      actorOffice: actorOffice,
      date: formatDateTime(new Date()),
      notes: finalNote,
      newStatus: newStatus,
    };

    const updatedTask: Task = {
      ...task,
      status: newStatus || task.status,
      activityHistory: [newActivity, ...(task.activityHistory || [])],
    };

    onUpdateTask(updatedTask);

    if (currentUser) {
      logSystemAction(
        'TASK_STATUS_CHANGED',
        currentUser,
        `Updated activity on "${task.taskTitle}": ${actionTitle.trim()}`,
        { targetEntityId: task.id, targetEntityName: task.taskTitle }
      );
    }

    // Reset inputs
    setActionTitle('');
    setActivityNotes('');
    setActivityStatusChange('no-change');
  };

  const handleOpenEditDetails = () => {
    setEditDtn(task.dtn || '');
    setEditDueDateMode(task.dueEndDate && task.dueEndDate > task.dueDate ? 'range' : 'single');
    setEditDueDate(task.dueDate || '');
    setEditDueEndDate(task.dueEndDate || '');
    setEditScheduledDate(task.scheduledDate || '');
    setEditLocation(task.location || '');
    setEditOutcome(task.outcome || 'Scheduled');
    setEditRemarks(task.remarks || '');
    setEditAssignedTo(task.assignedTo || '');
    setEditRegion(task.region || '');
    setIsEditingDetails(true);
  };

  const handleSaveOperationalDetails = async () => {
    const resolvedDueDate = editDueDate || task.dueDate;
    const resolvedDueEndDate =
      editDueDateMode === 'range' && editDueEndDate && editDueEndDate > resolvedDueDate
        ? editDueEndDate
        : undefined;

    const trimmedAssignedTo = editAssignedTo.trim() || task.assignedTo;
    const trimmedRegion = editRegion.trim() || task.region;
    const wasRoutedBack = Boolean(task.remarks && task.remarks.startsWith('[Routed back by '));
    const didReassign =
      trimmedAssignedTo.toLowerCase() !== (task.assignedTo || '').toLowerCase() ||
      trimmedRegion.toLowerCase() !== (task.region || '').toLowerCase();

    // If reassigning a routed-back task and remarks weren't manually rewritten, clear the routed-back banner prefix
    const resolvedRemarks =
      wasRoutedBack && didReassign && editRemarks === task.remarks
        ? `Reassigned to ${trimmedAssignedTo} (${trimmedRegion}) by ${actorName}`
        : editRemarks;

    const cleanDtn = editDtn.trim();
    const resolvedDtn =
      !cleanDtn || cleanDtn.toUpperCase() === 'N/A'
        ? 'N/A'
        : cleanDtn.length === 14
        ? cleanDtn
        : task.dtn;

    try {
      const updatedFromBackend = await api.updateTask(task.id, {
        dtn: resolvedDtn,
        dueDate: resolvedDueDate,
        dueEndDate: resolvedDueEndDate || null,
        scheduledDate: editScheduledDate,
        location: editLocation,
        outcome: editOutcome,
        remarks: resolvedRemarks,
        assignedTo: trimmedAssignedTo,
        region: trimmedRegion,
      });
      if (updatedFromBackend) {
        onUpdateTask(updatedFromBackend);
        setIsEditingDetails(false);
        return;
      }
    } catch {
      // Fallback to local state when local MySQL container is offline
    }

    const updated: Task = {
      ...task,
      dtn: resolvedDtn || undefined,
      dueDate: resolvedDueDate,
      dueEndDate: resolvedDueEndDate,
      scheduledDate: editScheduledDate,
      location: editLocation,
      outcome: editOutcome,
      remarks: resolvedRemarks,
      assignedTo: trimmedAssignedTo,
      region: trimmedRegion,
      activityHistory: [
        {
          id: `act-${Date.now()}`,
          action: didReassign
            ? `Task reassigned to ${trimmedAssignedTo} (${trimmedRegion}).`
            : 'Operational details updated.',
          actor: actorName,
          actorOffice: actorOffice,
          date: formatDateTime(new Date()),
          notes: didReassign
            ? `Reassigned from "${task.assignedTo}" to "${trimmedAssignedTo}" (${trimmedRegion}).`
            : `Updated outcome to "${editOutcome}" & location to "${editLocation}"`,
        },
        ...(task.activityHistory || []),
      ],
    };
    onUpdateTask(updated);
    setIsEditingDetails(false);
  };

  // Current assigned personnel list & candidate staff pool for "+ Add Personnel"
  const currentAssignedList = splitAssigneeNames(task.assignedTo).filter(
    (s) => s.toLowerCase() !== 'unassigned'
  );

  const staffPool = sortStaffByOffice(
    (allStaffUsers && allStaffUsers.length > 0 ? allStaffUsers : getStoredUsers()).filter((u) => {
      if (u.status !== 'active') return false;
      if (!currentUser || currentUser.role === 'SUPERADMIN' || currentUser.role === 'ADMIN') {
        return true;
      }
      if (currentUser.role === 'CLUSTER_DIRECTOR') {
        const clusterRegions = getRegionsForCluster(resolveUserClusterCode(currentUser));
        return (
          doesRegionMatch(u.office, currentUser.office) ||
          clusterRegions.some((r) => doesRegionMatch(u.office, r))
        );
      }
      // REGIONAL_SUPERVISOR or STANDARD staff: strictly scoped to their own Regional Field Office
      return doesRegionMatch(u.office, currentUser.office) || doesRegionMatch(task.region, u.office);
    })
  );

  const isStaffAlreadyAssigned = (u: UserAccount) => {
    const fullName = `${u.firstName} ${u.lastName}`.trim().toLowerCase();
    const fullWithMi = `${u.firstName} ${u.middleInitial || ''} ${u.lastName}`
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    return currentAssignedList.some((existing) => {
      const cleanExisting = existing.replace(/\s*\([^)]*\)\s*/g, '').trim().toLowerCase();
      return cleanExisting === fullName || cleanExisting === fullWithMi;
    });
  };

  const unassignedActiveStaff = staffPool.filter((u) => !isStaffAlreadyAssigned(u));
  const regionMatchedStaff = unassignedActiveStaff.filter((u) =>
    doesRegionMatch(task.region, u.office)
  );
  const otherOfficesStaff = unassignedActiveStaff.filter(
    (u) => !doesRegionMatch(task.region, u.office)
  );

  const pendingPersonnelToAdd = Array.from(
    new Set([
      ...selectedNewPersonnel,
      ...splitAssigneeNames(customPersonnelInput),
    ])
  ).filter(
    (candidate) =>
      !currentAssignedList.some(
        (existing) => existing.toLowerCase() === candidate.toLowerCase()
      )
  );

  const toggleSelectNewPersonnel = (staffName: string) => {
    setSelectedNewPersonnel((prev) =>
      prev.includes(staffName) ? prev.filter((n) => n !== staffName) : [...prev, staffName]
    );
    setIsConfirmingAddPersonnel(false);
  };

  const handleConfirmAddPersonnel = async () => {
    if (pendingPersonnelToAdd.length === 0 || isSavingPersonnel) return;

    const mergedAssignees = [...currentAssignedList, ...pendingPersonnelToAdd].join(', ');
    setIsSavingPersonnel(true);

    try {
      const backendUpdated = await api.updateTask(task.id, {
        assignedTo: mergedAssignees,
        addedPersonnel: pendingPersonnelToAdd,
      });

      if (backendUpdated) {
        onUpdateTask(backendUpdated);
        setEditAssignedTo(backendUpdated.assignedTo);
        setSelectedNewPersonnel([]);
        setCustomPersonnelInput('');
        setIsConfirmingAddPersonnel(false);
        setIsAddingPersonnel(false);
        setIsSavingPersonnel(false);
        if (currentUser) {
          logSystemAction(
            'TASK_ASSIGNED',
            currentUser,
            `Added personnel (${pendingPersonnelToAdd.join(', ')}) to task "${task.taskTitle}".`,
            { targetEntityId: task.id, targetEntityName: task.taskTitle }
          );
        }
        return;
      }
    } catch {
      // Fallback to local state when local MySQL container is offline
    }

    const newActivity: ActivityItem = {
      id: `act-${Date.now()}`,
      action: `Added assigned personnel to task: ${pendingPersonnelToAdd.join(', ')}.`,
      actor: actorName,
      actorOffice: actorOffice,
      date: formatDateTime(new Date()),
      notes: `Updated Assigned Personnel list: ${mergedAssignees}`,
    };

    const updated: Task = {
      ...task,
      assignedTo: mergedAssignees,
      activityHistory: [newActivity, ...(task.activityHistory || [])],
    };

    onUpdateTask(updated);
    setEditAssignedTo(mergedAssignees);
    setSelectedNewPersonnel([]);
    setCustomPersonnelInput('');
    setIsConfirmingAddPersonnel(false);
    setIsAddingPersonnel(false);
    setIsSavingPersonnel(false);

    if (currentUser) {
      logSystemAction(
        'TASK_ASSIGNED',
        currentUser,
        `Added personnel (${pendingPersonnelToAdd.join(', ')}) to task "${task.taskTitle}".`,
        { targetEntityId: task.id, targetEntityName: task.taskTitle }
      );
    }
  };

  const handleSaveDispatch = async (slip: DispatchSlip) => {
    const existingIndex = (task.dispatchSlips || []).findIndex((s) => s.id === slip.id);
    let updatedSlips: DispatchSlip[];
    let actionText = '';

    if (existingIndex >= 0) {
      updatedSlips = [...(task.dispatchSlips || [])];
      updatedSlips[existingIndex] = slip;
      actionText = `Dispatch slip ${slip.ctrlNo} updated. Status: ${slip.status}.`;
    } else {
      try {
        await api.createDispatch(task.id, slip);
      } catch {
        // Fallback to local state when local MySQL container is offline
      }
      updatedSlips = [slip, ...(task.dispatchSlips || [])];
      actionText = `Dispatch slip ${slip.ctrlNo} generated for ${slip.teamLeader}. Status: ${slip.status}.`;
    }

    const newActivity: ActivityItem = {
      id: `act-${Date.now()}`,
      action: actionText,
      actor: actorName,
      actorOffice: actorOffice,
      date: formatDateTime(new Date()),
      notes: `Target: ${slip.establishments.join(', ')} • Date: ${slip.dispatchDate}`,
    };

    const updatedTask: Task = {
      ...task,
      dispatchSlips: updatedSlips,
      activityHistory: [newActivity, ...(task.activityHistory || [])],
    };

    onUpdateTask(updatedTask);
    setDispatchToEdit(null);

    if (currentUser) {
      logSystemAction(
        'DISPATCH_CREATED',
        currentUser,
        `Generated dispatch slip ${slip.ctrlNo} for task "${task.taskTitle}". Status: ${slip.status}.`,
        { targetEntityId: slip.ctrlNo, targetEntityName: slip.establishments[0] }
      );
    }
  };

  // Sequential Two-Stage Dispatch Signing & Disapproval Authorization
  const isRecommendedSigned = (slip: DispatchSlip): boolean => {
    return Boolean(
      slip.recommendedBy?.signatureDataUrl ||
        slip.recommendedBy?.signedAt ||
        slip.recommendedBy?.signedBy
    );
  };

  const getDispatchSigningPermissions = (
    slip: DispatchSlip
  ): {
    canRecommend: boolean;
    canApproveFinal: boolean;
    canDisapprove: boolean;
    reason?: string;
  } => {
    if (!currentUser) {
      return {
        canRecommend: false,
        canApproveFinal: false,
        canDisapprove: false,
        reason: 'Authentication required',
      };
    }

    const userPosNorm = String(currentUser.position || '').trim().toLowerCase();

    if (
      currentUser.role === 'STANDARD' ||
      (currentUser.role as string) === 'RANK_AND_FILE' ||
      userPosNorm === 'oddg-froo staff'
    ) {
      return {
        canRecommend: false,
        canApproveFinal: false,
        canDisapprove: false,
        reason:
          userPosNorm === 'oddg-froo staff'
            ? 'ODDG-FROO Staff accounts do not have signatory authority. Requires ODDG-FROO EA or DDG-FROO authority.'
            : 'Standard staff accounts are not authorized to sign dispatch slips.',
      };
    }

    const recommendedDone = isRecommendedSigned(slip);
    const isTopSignatoryAdmin =
      currentUser.role === 'SUPERADMIN' ||
      userPosNorm === 'deputy director general, froo' ||
      userPosNorm === 'deputy director general (ddg-froo)' ||
      userPosNorm === 'ddg-froo' ||
      userPosNorm === 'oddg-froo ea' ||
      userPosNorm === 'oddg froo ea';

    const clusterRegions =
      currentUser.role === 'CLUSTER_DIRECTOR'
        ? getRegionsForCluster(resolveUserClusterCode(currentUser))
        : [];
    const isClusterDirectorForTask =
      currentUser.role === 'CLUSTER_DIRECTOR' &&
      (doesRegionMatch(task.region, currentUser.office) ||
        clusterRegions.some((r) => doesRegionMatch(task.region, r)));

    const isOddgDispatch =
      slip.status === 'Pending ODDG FROO Approval' || slip.status === 'Pending ODDG Approval';
    const isReuDispatch = slip.status === 'Pending REU Approval';

    if (isOddgDispatch) {
      const canActOnOddg = isTopSignatoryAdmin;
      return {
        canRecommend: canActOnOddg && !recommendedDone,
        canApproveFinal: canActOnOddg && recommendedDone,
        canDisapprove: canActOnOddg,
        reason: !canActOnOddg
          ? 'Requires ODDG-FROO EA / Deputy Director General, FROO authority'
          : !recommendedDone
          ? 'Sequential signing: Recommending Approval must be signed first'
          : undefined,
      };
    }

    if (isReuDispatch) {
      const isReuSupervisor =
        currentUser.role === 'REGIONAL_SUPERVISOR' &&
        (currentUser.position === 'REU - Area Supervisor' ||
          doesRegionMatch(task.region, currentUser.office));

      const canRec =
        (isReuSupervisor || isClusterDirectorForTask || isTopSignatoryAdmin) && !recommendedDone;
      const canApp = (isClusterDirectorForTask || isTopSignatoryAdmin) && recommendedDone;
      const canDis = isReuSupervisor || isClusterDirectorForTask || isTopSignatoryAdmin;

      return {
        canRecommend: canRec,
        canApproveFinal: canApp,
        canDisapprove: canDis,
        reason: !recommendedDone
          ? 'Awaiting Recommending Approval by REU - Area Supervisor'
          : 'Awaiting Approved by signature from Cluster Director',
      };
    }

    // Default: Pending RFO Approval (or legacy Pending Regional Supervisor Approval)
    const isRegionalSupervisorForTask =
      currentUser.role === 'REGIONAL_SUPERVISOR' &&
      doesRegionMatch(task.region, currentUser.office);

    const canRec =
      (isRegionalSupervisorForTask || isClusterDirectorForTask || isTopSignatoryAdmin) &&
      !recommendedDone;
    const canApp = (isClusterDirectorForTask || isTopSignatoryAdmin) && recommendedDone;
    const canDis = isRegionalSupervisorForTask || isClusterDirectorForTask || isTopSignatoryAdmin;

    return {
      canRecommend: canRec,
      canApproveFinal: canApp,
      canDisapprove: canDis,
      reason: !recommendedDone
        ? `Awaiting Recommending Approval by Regional Supervisor (${task.region})`
        : 'Awaiting Approved by signature from Cluster Director',
    };
  };

  const resolveOfficerPngSignature = (
    designatedOfficerName: string,
    designatedRolePosition?: string
  ): string | undefined => {
    const sigs = regionalConfig.signatures || [];
    // 1. Try matching the designated signatory printed on the slip
    const byDesignated = findSignatureForOfficer(sigs, {
      officerName: designatedOfficerName,
      position: designatedRolePosition,
      office: task.region,
    });
    if (byDesignated?.signatureDataUrl) return byDesignated.signatureDataUrl;

    // 2. Fallback to the current logged-in signing officer's registered signature
    if (currentUser) {
      const currentFullName = `${currentUser.firstName} ${
        currentUser.middleInitial ? `${currentUser.middleInitial.replace(/\.*$/, '.')}` : ''
      } ${currentUser.lastName}`
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();

      const byCurrentUser = findSignatureForOfficer(sigs, {
        userId: currentUser.id,
        userEmail: currentUser.email,
        officerName: currentFullName,
        position: currentUser.position,
        office: currentUser.office,
      });
      if (byCurrentUser?.signatureDataUrl) return byCurrentUser.signatureDataUrl;
    }

    return undefined;
  };

  // Stage 1: Recommending Approval Handler
  const handleRecommendDispatchSlip = async (slip: DispatchSlip) => {
    const designatedName = slip.recommendedBy?.name || actorName.toUpperCase();
    const designatedTitle =
      slip.recommendedBy?.title ||
      (currentUser ? `${currentUser.position}, ${currentUser.office}` : 'Regional Supervisor');

    const signatureDataUrl =
      resolveOfficerPngSignature(designatedName, currentUser?.position) ||
      slip.recommendedBy?.signatureDataUrl;

    try {
      await api.approveDispatch(slip.id, {
        stage: 'recommend',
        signatureDataUrl,
      });
    } catch {
      // Fallback to local state when local MySQL container is offline
    }

    const nowIso = new Date().toISOString();
    const actorDisplayName = currentUser
      ? `${currentUser.firstName} ${currentUser.lastName}`
      : 'Authorized Supervisor';

    const updatedSlip: DispatchSlip = {
      ...slip,
      recommendedBy: {
        name: designatedName,
        title: designatedTitle,
        signatureDataUrl,
        signedBy: currentUser?.email || actorDisplayName,
        signedAt: nowIso,
      },
    };

    const updatedSlips = (task.dispatchSlips || []).map((s) =>
      s.id === slip.id ? updatedSlip : s
    );

    const newActivity: ActivityItem = {
      id: `act-${Date.now()}`,
      action: `Dispatch Slip ${slip.ctrlNo} RECOMMENDING APPROVAL signed by ${actorDisplayName}.`,
      actor: actorDisplayName,
      actorOffice: actorOffice,
      date: formatDateTime(new Date()),
      notes: `Recommending signatory: ${designatedName} (${designatedTitle}). Now awaiting final Approved by signature.`,
    };

    const updatedTask: Task = {
      ...task,
      dispatchSlips: updatedSlips,
      activityHistory: [newActivity, ...(task.activityHistory || [])],
    };

    onUpdateTask(updatedTask);

    if (currentUser) {
      logSystemAction(
        'DISPATCH_APPROVED',
        currentUser,
        `Signed Recommending Approval on dispatch slip ${slip.ctrlNo} for task "${task.taskTitle}".`,
        { targetEntityId: slip.ctrlNo, targetEntityName: slip.establishments[0] }
      );
    }
  };

  // Stage 2: Final Approval ("Approved by") Handler
  const handleApproveDispatchSlip = async (slip: DispatchSlip) => {
    const designatedName = slip.approvedBy?.name || actorName.toUpperCase();
    const designatedTitle =
      slip.approvedBy?.title ||
      (currentUser ? `${currentUser.position}, ${currentUser.office}` : 'Cluster Director');

    const signatureDataUrl =
      resolveOfficerPngSignature(designatedName, currentUser?.position) ||
      slip.approvedBy?.signatureDataUrl;

    try {
      await api.approveDispatch(slip.id, {
        stage: 'approve',
        signatureDataUrl,
      });
    } catch {
      // Fallback to local state when local MySQL container is offline
    }

    const nowIso = new Date().toISOString();
    const actorDisplayName = currentUser
      ? `${currentUser.firstName} ${currentUser.lastName}`
      : 'Authorized Official';
    const actorPosition = currentUser ? currentUser.position : 'Officer';

    const updatedSlip: DispatchSlip = {
      ...slip,
      status: 'Approved',
      approvedBy: {
        name: designatedName,
        title: designatedTitle,
        signatureDataUrl,
        signedBy: currentUser?.email || 'ODDG-FROO',
        signedAt: nowIso,
      },
    };

    const updatedSlips = (task.dispatchSlips || []).map((s) => (s.id === slip.id ? updatedSlip : s));

    const newActivity: ActivityItem = {
      id: `act-${Date.now()}`,
      action: `Official Dispatch Slip ${slip.ctrlNo} APPROVED by ${actorDisplayName} (${actorPosition}). Signatory: ${designatedName}.`,
      actor: actorDisplayName,
      actorOffice: actorOffice,
      date: formatDateTime(new Date()),
      notes: `Authorization granted for field deployment on ${slip.dispatchDate}.`,
    };

    const updatedTask: Task = {
      ...task,
      dispatchSlips: updatedSlips,
      activityHistory: [newActivity, ...(task.activityHistory || [])],
    };

    onUpdateTask(updatedTask);

    if (currentUser) {
      logSystemAction(
        'DISPATCH_APPROVED',
        currentUser,
        `Approved dispatch slip ${slip.ctrlNo} for task "${task.taskTitle}". Authorized field execution.`,
        { targetEntityId: slip.ctrlNo, targetEntityName: slip.establishments[0] }
      );
    }
  };

  const handleRejectDispatchSlip = async (slip: DispatchSlip, explicitReason?: string) => {
    const reason = (explicitReason ?? rejectDispatchReason).trim();
    if (!reason) return;

    try {
      await api.rejectDispatch(slip.id, reason);
    } catch {
      // Fallback to local state when local MySQL container is offline
    }

    const updatedSlip: DispatchSlip = {
      ...slip,
      status: 'Disapproved',
      rejectionReason: reason,
    };

    const updatedSlips = (task.dispatchSlips || []).map((s) => (s.id === slip.id ? updatedSlip : s));

    const newActivity: ActivityItem = {
      id: `act-${Date.now()}`,
      action: `Dispatch Slip ${slip.ctrlNo} DISAPPROVED.`,
      actor: actorName,
      actorOffice: actorOffice,
      date: formatDateTime(new Date()),
      notes: `Reason: ${reason}`,
    };

    const updatedTask: Task = {
      ...task,
      dispatchSlips: updatedSlips,
      activityHistory: [newActivity, ...(task.activityHistory || [])],
    };

    onUpdateTask(updatedTask);
    setConfirmingDispatchAction(null);
    setRejectDispatchReason('');

    if (currentUser) {
      logSystemAction(
        'DISPATCH_REJECTED',
        currentUser,
        `Disapproved dispatch slip ${slip.ctrlNo}. Reason: ${reason}`,
        { targetEntityId: slip.ctrlNo }
      );
    }
  };

  const handleDeleteDispatch = async (dispatchId: string) => {
    try {
      await api.deleteDispatch(dispatchId);
    } catch {
      // Fallback to local state when local MySQL container is offline
    }
    const filtered = (task.dispatchSlips || []).filter((s) => s.id !== dispatchId);
    const updatedTask: Task = {
      ...task,
      dispatchSlips: filtered,
    };
    onUpdateTask(updatedTask);
    setConfirmingDispatchAction(null);
  };

  const getStatusColor = (status: TaskStatus) => {
    switch (status) {
      case 'In Progress':
        return 'bg-amber-100 text-amber-900 border-amber-300';
      case 'Open':
        return 'bg-blue-100 text-blue-900 border-blue-300';
      case 'Completed':
        return 'bg-emerald-100 text-emerald-900 border-emerald-300';
      case 'Overdue':
        return 'bg-rose-100 text-rose-900 border-rose-300';
      default:
        return 'bg-slate-100 text-slate-800 border-slate-300';
    }
  };

  return (
    <div className="fixed inset-0 z-40 overflow-hidden bg-slate-900/40 backdrop-blur-2xs flex justify-end">
      {/* Sliding Drawer */}
      <div className="w-full max-w-xl sm:max-w-2xl bg-white h-full shadow-2xl flex flex-col border-l border-slate-200 animate-in slide-in-from-right duration-200 font-sans">
        {/* Drawer Header */}
        <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
          <div className="min-w-0">
            <span className="text-[10.5px] sm:text-[11px] font-bold tracking-wider text-slate-400 uppercase block truncate">
              FROO Task File • {task.id} {task.dtn ? `• DTN: ${task.dtn}` : ''}
            </span>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 line-clamp-1">
              Task Details
            </h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setIsConfirmingDeleteTask((prev) => !prev)}
              className={`p-2 sm:p-1.5 rounded-md transition cursor-pointer ${
                isConfirmingDeleteTask
                  ? 'text-rose-700 bg-rose-100'
                  : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
              }`}
              title="Delete Task"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 sm:p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-md transition cursor-pointer"
              aria-label="Close Task Details"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Inline Delete Confirmation Banner */}
        {isConfirmingDeleteTask && (
          <div className="px-4 sm:px-6 py-3 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-3 flex-wrap animate-in fade-in duration-150">
            <div className="flex items-center gap-2 text-xs text-rose-900">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span className="font-semibold">
                Permanently delete this task and all associated logs/dispatch slips?
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isDeletingTask}
                onClick={() => setIsConfirmingDeleteTask(false)}
                className="px-3 py-1.5 sm:py-1 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingTask}
                onClick={async () => {
                  setIsDeletingTask(true);
                  await onDeleteTask(task.id);
                }}
                className="px-3 py-1.5 sm:py-1 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-md shadow-2xs transition cursor-pointer disabled:opacity-50"
              >
                {isDeletingTask ? 'Deleting...' : 'Yes, Delete Task'}
              </button>
            </div>
          </div>
        )}

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 sm:space-y-6 text-xs text-slate-600">
          {/* Main Task Title & Badges */}
          <div className="space-y-2">
            <h3 className="text-lg font-bold text-slate-900 leading-snug">
              {task.taskTitle}
            </h3>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${getStatusColor(
                  task.status
                )}`}
              >
                {task.status}
              </span>
              <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200">
                Priority: <strong>{task.priority}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
                Category: <strong>{task.category}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-800 border border-blue-200">
                Region / Office: <strong>{task.region}</strong>
              </span>
            </div>
          </div>

          {/* TASK LIFECYCLE ACTION BANNER (Open -> Receive -> In Progress -> Complete) */}
          {task.status === 'Open' && !task.receivedAt && (
            <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-xl p-4 shadow-xs">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Inbox className="w-5 h-5" />
                </div>
                <div className="flex-1">
                  <h4 className="text-xs font-bold text-blue-950 uppercase tracking-wide">
                    Task Awaiting Assignee Acceptance
                  </h4>
                  <p className="text-[11.5px] text-blue-800 mt-0.5 leading-snug">
                    Assigned to <strong>{task.assignedTo}</strong> ({task.region}). Click Receive Task to confirm acceptance and advance status to <em>In Progress</em>.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => {
                        if (onPromptReceiveTask) {
                          onPromptReceiveTask(task);
                        } else {
                          handleReceiveTask();
                        }
                      }}
                      className="px-4 py-2 text-xs font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded-lg shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Receive & Accept Task</span>
                    </button>

                    <button
                      type="button"
                      disabled={isSendingReminder || reminderCooldown > 0}
                      onClick={() => setIsConfirmingReminder(true)}
                      className="px-3.5 py-2 text-xs font-semibold text-blue-900 bg-white hover:bg-blue-100/80 border border-blue-300 rounded-lg shadow-2xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                      title="Send email reminder from oddgfroo@fda.gov.ph to assigned staff to receive this task"
                    >
                      <Mail className="w-3.5 h-3.5 text-blue-700" />
                      <span>
                        {isSendingReminder
                          ? 'Sending Reminder...'
                          : reminderCooldown > 0
                          ? `Reminder Sent (${reminderCooldown}s)`
                          : 'Send Email Reminder'}
                      </span>
                    </button>

                    {canRouteBackToCreator && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsConfirmingReminder(false);
                          setRouteBackError('');
                          setIsRoutingBack((prev) => !prev);
                        }}
                        className="px-3.5 py-2 text-xs font-semibold text-amber-900 bg-white hover:bg-amber-50 border border-amber-300 rounded-lg shadow-2xs transition flex items-center gap-1.5 cursor-pointer"
                        title={`Return this task to ${cleanCreatorName} if misassigned or needs review`}
                      >
                        <CornerUpLeft className="w-3.5 h-3.5 text-amber-700" />
                        <span>Route Back to Creator</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {task.receivedAt && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <div className="text-xs text-emerald-900">
                <span className="font-bold">Official Receipt Acknowledged</span>
                <span className="block text-[11px] text-emerald-700">
                  Received by <strong>{task.receivedBy || task.assignedTo}</strong> on {task.receivedAt ? new Date(task.receivedAt).toLocaleDateString() : 'N/A'}.
                </span>
              </div>
            </div>
          )}

          {(task.status === 'In Progress' || task.status === 'Overdue') && (
            <div className="bg-gradient-to-r from-amber-50 to-emerald-50 border border-amber-200 rounded-xl p-4 shadow-xs">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-amber-950 uppercase tracking-wide">
                      Task Execution {task.status === 'Overdue' ? '— Overdue Follow-Up' : 'In Progress'}
                    </h4>
                    <p className="text-[11.5px] text-amber-900 mt-0.5 leading-snug">
                      Task is currently being processed. Once all assigned duties and requirements have been fulfilled, mark as completed.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 self-center">
                  <button
                    type="button"
                    disabled={isSendingReminder || reminderCooldown > 0}
                    onClick={() => setIsConfirmingReminder(true)}
                    className="px-3.5 py-2 text-xs font-semibold text-amber-950 bg-white hover:bg-amber-100/80 border border-amber-300 rounded-lg shadow-2xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                    title="Send email reminder from oddgfroo@fda.gov.ph to update task progress or mark as completed"
                  >
                    <Mail className="w-3.5 h-3.5 text-amber-700" />
                    <span>
                      {isSendingReminder
                        ? 'Sending Reminder...'
                        : reminderCooldown > 0
                        ? `Reminder Sent (${reminderCooldown}s)`
                        : 'Send Update Reminder'}
                    </span>
                  </button>

                  {canRouteBackToCreator && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsConfirmingReminder(false);
                        setRouteBackError('');
                        setIsRoutingBack((prev) => !prev);
                      }}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-amber-50 border border-slate-300 hover:border-amber-300 rounded-lg shadow-2xs transition flex items-center gap-1.5 cursor-pointer"
                      title={`Return this task to ${cleanCreatorName} if misassigned or needs reassignment`}
                    >
                      <CornerUpLeft className="w-3.5 h-3.5 text-amber-700" />
                      <span>Route Back</span>
                    </button>
                  )}

                  <button
                    onClick={() => setIsCompleteModalOpen(true)}
                    className="px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg shadow-sm transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Mark as Completed</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Inline Route Back to Creator Form */}
          {isRoutingBack && canRouteBackToCreator && (
            <form
              onSubmit={handleConfirmRouteBack}
              className="rounded-xl p-4 bg-amber-50/90 border border-amber-300 text-amber-950 space-y-3 animate-in fade-in duration-150 shadow-2xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <CornerUpLeft className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="text-xs leading-snug">
                    <span className="font-bold block text-amber-950">
                      Route Task Back to Creator
                    </span>
                    <span className="text-[11.5px] text-amber-900">
                      This will return the task to <strong>{cleanCreatorName}</strong> as{' '}
                      <em>Open</em> so they can review or reassign it to the correct personnel.
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsRoutingBack(false);
                    setRouteBackError('');
                  }}
                  className="text-amber-700 hover:text-amber-950 p-1 rounded cursor-pointer"
                  aria-label="Close route back form"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Quick Reason Presets */}
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Assigned to wrong personnel',
                  'Assigned to wrong region / office',
                  'Needs clarification from creator',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setRouteBackRemarks(preset);
                      setRouteBackError('');
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                      routeBackRemarks.trim() === preset
                        ? 'bg-amber-700 text-white border-amber-700'
                        : 'bg-white text-amber-900 border-amber-200 hover:bg-amber-100/70'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-amber-950">
                    Short Remarks / Reason <span className="text-rose-600">*</span>
                  </label>
                  <span className="text-[10.5px] text-amber-700 tabular-nums">
                    {routeBackRemarks.length}/500
                  </span>
                </div>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={routeBackRemarks}
                  onChange={(e) => {
                    setRouteBackRemarks(e.target.value);
                    if (routeBackError) setRouteBackError('');
                  }}
                  placeholder="Briefly explain why this task is being routed back (e.g., wrong personnel assigned or belongs to another region)..."
                  className="w-full text-xs bg-white text-slate-900 border border-amber-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-amber-500/25 focus:border-amber-600"
                />
                {routeBackError && (
                  <p className="text-[11px] text-rose-700 font-semibold mt-1">{routeBackError}</p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={isSubmittingRouteBack}
                  onClick={() => {
                    setIsRoutingBack(false);
                    setRouteBackError('');
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingRouteBack || !routeBackRemarks.trim()}
                  className="px-3.5 py-1.5 text-xs font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-lg shadow-2xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <CornerUpLeft className="w-3.5 h-3.5" />
                  <span>{isSubmittingRouteBack ? 'Routing Back...' : 'Confirm Route Back'}</span>
                </button>
              </div>
            </form>
          )}

          {routeBackNotice && (
            <div className="rounded-xl p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CornerUpLeft className="w-4 h-4 text-[#056839] shrink-0" />
                <span className="font-medium">{routeBackNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setRouteBackNotice(null)}
                className="text-[11px] font-bold hover:underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Routed Back Banner (Visible when task was returned to creator for reassignment) */}
          {task.status === 'Open' &&
            !task.receivedAt &&
            task.remarks &&
            task.remarks.startsWith('[Routed back by ') && (
              <div className="rounded-xl p-3.5 bg-amber-50 border border-amber-200 text-amber-950 flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <CornerUpLeft className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="text-xs space-y-0.5 min-w-0">
                    <span className="font-bold text-amber-950 block">
                      Task Routed Back for Review / Reassignment
                    </span>
                    <p className="text-[11.5px] text-amber-900 leading-relaxed break-words">
                      {task.remarks}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleOpenEditDetails}
                  className="px-3 py-1.5 text-xs font-bold text-amber-950 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg transition cursor-pointer shrink-0"
                >
                  Reassign Task
                </button>
              </div>
            )}

          {/* Anti-Spam Confirmation Banner before sending Email Reminder */}
          {isConfirmingReminder && (
            <div className="rounded-xl p-3.5 bg-blue-50 border border-blue-300 text-blue-950 space-y-2.5 animate-in fade-in duration-150 shadow-2xs">
              <div className="flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                <div className="text-xs leading-relaxed">
                  <span className="font-bold block text-blue-950">
                    Confirm Email Reminder Notification
                  </span>
                  <span>
                    Send an official reminder email from{' '}
                    <strong className="font-mono">oddgfroo@fda.gov.ph</strong> to{' '}
                    <strong>{task.receivedBy || task.assignedTo}</strong> ({task.region}) for task{' '}
                    <strong>{task.id}</strong>?
                  </span>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSendingReminder}
                  onClick={() => setIsConfirmingReminder(false)}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSendingReminder}
                  onClick={handleSendReminderEmail}
                  className="px-3.5 py-1.5 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg shadow-2xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isSendingReminder ? 'Sending...' : 'Confirm & Send Email'}</span>
                </button>
              </div>
            </div>
          )}

          {reminderFeedback && (
            <div
              className={`rounded-xl p-3 border text-xs flex items-center justify-between gap-2 ${
                reminderFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : reminderFeedback.type === 'info'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 shrink-0" />
                <span>{reminderFeedback.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setReminderFeedback(null)}
                className="text-[11px] font-bold hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {task.status === 'Completed' && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
              <div>
                <span className="text-xs font-bold text-emerald-900 block">
                  Task Successfully Completed
                </span>
                <span className="text-[11px] text-emerald-800">
                  Concluded by <strong>{task.completedBy || task.assignedTo}</strong>. Outcome: {task.outcome || 'Passed'}.
                </span>
              </div>
            </div>
          )}

          {/* Quick Info Grid (Matching Screenshot 3) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 p-4 bg-slate-50 rounded-xl border border-slate-200">
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Category</span>
              <span className="font-semibold text-slate-800 text-xs">{task.category}</span>
            </div>

            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Origin</span>
              <span className="font-semibold text-slate-800 text-xs">{task.origin}</span>
            </div>

            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Assigned To</span>
              <div className="flex items-center gap-1 text-slate-800 font-semibold text-xs">
                <User className="w-3.5 h-3.5 text-slate-400" />
                <span>{task.assignedTo}</span>
              </div>
            </div>

            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Region / Office</span>
              <span className="font-semibold text-slate-800 text-xs">{task.region}</span>
            </div>

            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">
                {task.dueEndDate && task.dueEndDate > task.dueDate ? 'Duration' : 'Due Date'}
              </span>
              <div className="flex items-center gap-1 text-slate-800 font-semibold text-xs flex-wrap">
                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="tabular-nums">{formatDateRange(task.dueDate, task.dueEndDate)}</span>
                {task.dueEndDate && task.dueEndDate > task.dueDate && (
                  <span className="text-[11px] font-medium text-[#056839] tabular-nums">
                    ({getDateSpanDays(task.dueDate, task.dueEndDate)} days)
                  </span>
                )}
              </div>
            </div>

            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">DTN (Tracking No.)</span>
              <span className="font-mono font-semibold text-emerald-800 text-xs">
                {task.dtn || 'None recorded'}
              </span>
            </div>

            <div>
              <span className="text-[10px] uppercase font-bold text-slate-400 block">Priority</span>
              <span className="font-semibold text-slate-800 text-xs">{task.priority}</span>
            </div>
          </div>

          {/* Operational Details (Matching Screenshot 3) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider">
                Operational Details
              </h4>
              <button
                type="button"
                onClick={() => {
                  if (isEditingDetails) {
                    setIsEditingDetails(false);
                  } else {
                    handleOpenEditDetails();
                  }
                }}
                className="text-xs text-[#056839] hover:underline flex items-center gap-1 font-semibold cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>{isEditingDetails ? 'Cancel' : 'Edit Details'}</span>
              </button>
            </div>

            {isEditingDetails ? (
              <div className="space-y-3 p-3.5 sm:p-4 bg-slate-50 rounded-xl border border-slate-200 animate-in fade-in">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">DTN (14 digits or N/A)</label>
                    <input
                      type="text"
                      maxLength={14}
                      value={editDtn}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val.toUpperCase() === 'N/A' || val.toUpperCase() === 'N/' || val.toUpperCase() === 'N') {
                          setEditDtn(val.toUpperCase());
                        } else {
                          setEditDtn(val.replace(/\D/g, '').slice(0, 14));
                        }
                      }}
                      placeholder="14-digit DTN or N/A"
                      className="w-full text-xs font-mono border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 bg-white focus:border-[#056839]"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Region / Office</label>
                    <input
                      type="text"
                      list="froo-edit-regions-list"
                      value={editRegion}
                      onChange={(e) => setEditRegion(e.target.value)}
                      placeholder="e.g., Region NCR or ODDG-FROO"
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 bg-white focus:border-[#056839]"
                    />
                    <datalist id="froo-edit-regions-list">
                      {(systemConfig.offices?.length ? systemConfig.offices : FROO_OFFICES).map((o) => (
                        <option key={o.id} value={o.code}>
                          {o.name}
                        </option>
                      ))}
                    </datalist>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Assigned Personnel</label>
                  <input
                    type="text"
                    list="froo-edit-staff-list"
                    value={editAssignedTo}
                    onChange={(e) => setEditAssignedTo(e.target.value)}
                    placeholder="Type or select personnel name(s), comma-separated"
                    className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 bg-white focus:border-[#056839]"
                  />
                  <datalist id="froo-edit-staff-list">
                    {staffPool.map((u) => (
                      <option key={u.id} value={`${u.firstName} ${u.lastName}`}>
                        {u.position} ({u.office})
                      </option>
                    ))}
                  </datalist>
                </div>

                {/* Due Date / Multi-Day Duration Editor */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-slate-700 font-semibold">
                      {editDueDateMode === 'range' ? 'Task Duration' : 'Due Date'}
                    </label>
                    <div className="inline-flex items-center p-0.5 bg-white border border-slate-200 rounded-md">
                      <button
                        type="button"
                        onClick={() => {
                          setEditDueDateMode('single');
                          setEditDueEndDate('');
                        }}
                        className={`px-2 py-0.5 rounded text-[10.5px] font-semibold transition cursor-pointer ${
                          editDueDateMode === 'single'
                            ? 'bg-emerald-50 text-[#056839]'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        Single Date
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditDueDateMode('range');
                          if (editDueDate && !editDueEndDate) {
                            setEditDueEndDate(editDueDate);
                          }
                        }}
                        className={`px-2 py-0.5 rounded text-[10.5px] font-semibold transition cursor-pointer ${
                          editDueDateMode === 'range'
                            ? 'bg-emerald-50 text-[#056839]'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        Multi-Day
                      </button>
                    </div>
                  </div>
                  {editDueDateMode === 'single' ? (
                    <input
                      type="date"
                      value={editDueDate}
                      onChange={(e) => setEditDueDate(e.target.value)}
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 bg-white focus:border-[#056839]"
                    />
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10.5px] text-slate-500 mb-0.5">Start Date</label>
                        <input
                          type="date"
                          value={editDueDate}
                          onChange={(e) => {
                            const nextStart = e.target.value;
                            setEditDueDate(nextStart);
                            if (editDueEndDate && nextStart && editDueEndDate < nextStart) {
                              setEditDueEndDate(nextStart);
                            }
                          }}
                          className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 bg-white focus:border-[#056839]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-slate-500 mb-0.5">End Date</label>
                        <input
                          type="date"
                          min={editDueDate || undefined}
                          value={editDueEndDate}
                          onChange={(e) => setEditDueEndDate(e.target.value)}
                          className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 bg-white focus:border-[#056839]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Scheduled Date</label>
                    <input
                      type="date"
                      value={editScheduledDate}
                      onChange={(e) => setEditScheduledDate(e.target.value)}
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 focus:border-[#056839]"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Outcome</label>
                    <select
                      value={editOutcome}
                      onChange={(e) => setEditOutcome(e.target.value)}
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 focus:border-[#056839]"
                    >
                      {dynamicOutcomes.map((o) => (
                        <option key={o} value={o}>{o}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Location / Establishment</label>
                  <input
                    type="text"
                    value={editLocation}
                    onChange={(e) => setEditLocation(e.target.value)}
                    className="w-full text-xs border border-slate-300 rounded px-2.5 py-1.5 focus:border-[#056839]"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Remarks & Field Findings</label>
                  <textarea
                    rows={2}
                    value={editRemarks}
                    onChange={(e) => setEditRemarks(e.target.value)}
                    className="w-full text-xs border border-slate-300 rounded px-2.5 py-1.5 focus:border-[#056839]"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsEditingDetails(false)}
                    className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-200 rounded"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveOperationalDetails}
                    className="px-3 py-1.5 text-xs bg-[#056839] text-white rounded font-semibold hover:bg-[#04522d]"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block">Description</span>
                  <p className="text-slate-800 font-normal leading-relaxed text-xs mt-0.5">
                    {task.description || 'No operational description provided.'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-[11px] font-semibold text-slate-400 block">Scheduled Date</span>
                    <span className="text-slate-800 font-medium text-xs">
                      {task.scheduledDate ? formatDate(task.scheduledDate) : 'Not scheduled'}
                    </span>
                  </div>

                  <div>
                    <span className="text-[11px] font-semibold text-slate-400 block">Location</span>
                    <span className="text-slate-800 font-medium text-xs">
                      {task.location || 'Not specified'}
                    </span>
                  </div>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block">Outcome</span>
                  <span className="font-semibold text-slate-900 text-xs">
                    {task.outcome || 'Scheduled'}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-400 block">Remarks</span>
                  <p className="text-slate-700 italic text-xs mt-0.5">
                    {task.remarks || 'No operational remarks yet.'}
                  </p>
                </div>
              </div>
            )}

            {/* Assigned Personnel & Add Personnel Section (Right below Operational Details) */}
            <div className="pt-3 mt-3 border-t border-slate-200/80 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#056839]" />
                  <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide">
                    Assigned Personnel ({currentAssignedList.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsAddingPersonnel((prev) => !prev);
                    setIsConfirmingAddPersonnel(false);
                  }}
                  className="px-2.5 py-1 text-xs font-semibold text-[#056839] bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition flex items-center gap-1 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{isAddingPersonnel ? 'Close Panel' : '+ Add Personnel'}</span>
                </button>
              </div>

              {/* Current Assigned Personnel Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                {currentAssignedList.length === 0 ? (
                  <span className="text-xs text-slate-400 italic">No personnel currently assigned</span>
                ) : (
                  currentAssignedList.map((personName, idx) => (
                    <span
                      key={`${personName}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-100 text-slate-800 border border-slate-200"
                    >
                      <User className="w-3 h-3 text-[#056839]" />
                      <span>{personName}</span>
                    </span>
                  ))
                )}
              </div>

              {/* Add Personnel Selector & Confirmation Panel */}
              {isAddingPersonnel && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <span className="text-xs font-bold text-slate-800 block">
                        Add Additional Personnel to Task
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Showing active staff in <strong>{task.region}</strong> first
                      </span>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer select-none bg-white px-2.5 py-1 rounded-md border border-slate-200">
                      <input
                        type="checkbox"
                        checked={showAllOfficesPersonnel}
                        onChange={(e) => setShowAllOfficesPersonnel(e.target.checked)}
                        className="rounded border-slate-300 text-[#056839] focus:ring-[#056839]"
                      />
                      <span>Include staff from all offices</span>
                    </label>
                  </div>

                  {/* Staff Selection List (Task Region First, then Other Offices if toggled or if region has none) */}
                  <div className="max-h-44 overflow-y-auto bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {regionMatchedStaff.length > 0 && (
                      <div className="p-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 px-1.5 pb-1">
                          {task.region} Staff ({regionMatchedStaff.length})
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                          {regionMatchedStaff.map((u) => {
                            const fullName = `${u.firstName} ${u.lastName}`;
                            const isChecked = selectedNewPersonnel.includes(fullName);
                            return (
                              <label
                                key={u.id}
                                className={`flex items-center gap-2 px-2 py-1.5 rounded-md text-xs cursor-pointer transition ${
                                  isChecked
                                    ? 'bg-emerald-50 text-emerald-950 font-semibold border border-emerald-200'
                                    : 'hover:bg-slate-50 text-slate-700'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleSelectNewPersonnel(fullName)}
                                  className="rounded border-slate-300 text-[#056839] focus:ring-[#056839]"
                                />
                                <div className="truncate">
                                  <div className="truncate">{fullName}</div>
                                  <div className="text-[10px] text-slate-400 truncate">
                                    {u.position} • {u.office}
                                  </div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {(showAllOfficesPersonnel || regionMatchedStaff.length === 0) &&
                      otherOfficesStaff.length > 0 && (
                        <div className="p-2">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-1.5 pb-1">
                            Other FROO Offices ({otherOfficesStaff.length})
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                            {otherOfficesStaff.map((u) => {
                              const fullName = `${u.firstName} ${u.lastName}`;
                              const isChecked = selectedNewPersonnel.includes(fullName);
                              return (
                                <label
                                  key={u.id}
                                  className={`flex items-center gap-2 px-2 py-1.5 rounded-md text-xs cursor-pointer transition ${
                                    isChecked
                                      ? 'bg-emerald-50 text-emerald-950 font-semibold border border-emerald-200'
                                      : 'hover:bg-slate-50 text-slate-700'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleSelectNewPersonnel(fullName)}
                                    className="rounded border-slate-300 text-[#056839] focus:ring-[#056839]"
                                  />
                                  <div className="truncate">
                                    <div className="truncate">{fullName}</div>
                                    <div className="text-[10px] text-slate-400 truncate">
                                      {u.position} • {u.office}
                                    </div>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}

                    {regionMatchedStaff.length === 0 &&
                      !showAllOfficesPersonnel &&
                      otherOfficesStaff.length === 0 && (
                        <div className="p-4 text-center text-xs text-slate-400">
                          All active staff members are already assigned to this task.
                        </div>
                      )}
                  </div>

                  {/* Optional Manual Name Entry */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Or enter additional staff name(s) (comma-separated):
                    </label>
                    <input
                      type="text"
                      value={customPersonnelInput}
                      onChange={(e) => {
                        setCustomPersonnelInput(e.target.value);
                        setIsConfirmingAddPersonnel(false);
                      }}
                      placeholder="e.g. Juan Dela Cruz"
                      className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-[#056839]"
                    />
                  </div>

                  {/* Step 1 Action or Step 2 Inline Confirmation */}
                  {!isConfirmingAddPersonnel ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-slate-500">
                        {pendingPersonnelToAdd.length > 0
                          ? `Selected (${pendingPersonnelToAdd.length}): ${pendingPersonnelToAdd.join(', ')}`
                          : 'Select one or more personnel above to add'}
                      </span>
                      <div className="flex items-center gap-2 ml-auto">
                        <button
                          type="button"
                          onClick={() => {
                            setIsAddingPersonnel(false);
                            setSelectedNewPersonnel([]);
                            setCustomPersonnelInput('');
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg transition cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={pendingPersonnelToAdd.length === 0}
                          onClick={() => setIsConfirmingAddPersonnel(true)}
                          className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded-lg shadow-2xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          Add Selected Personnel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-950 space-y-2 animate-in fade-in duration-100">
                      <div className="text-xs leading-relaxed">
                        <span className="font-bold block text-emerald-950">
                          Confirm Saving Additional Personnel
                        </span>
                        <span>
                          Add <strong>{pendingPersonnelToAdd.join(', ')}</strong> to task{' '}
                          <strong>&ldquo;{task.taskTitle}&rdquo;</strong>? This will update the assigned personnel list and record an official entry in Activity History.
                        </span>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={isSavingPersonnel}
                          onClick={() => setIsConfirmingAddPersonnel(false)}
                          className="px-3 py-1 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition cursor-pointer"
                        >
                          Back
                        </button>
                        <button
                          type="button"
                          disabled={isSavingPersonnel}
                          onClick={handleConfirmAddPersonnel}
                          className="px-3.5 py-1 text-xs font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded-md shadow-2xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{isSavingPersonnel ? 'Saving...' : 'Confirm & Save Personnel'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Activity History Section (Matching Screenshot 4) */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-2">
                <History className="w-4 h-4 text-slate-500" />
                <span>Activity History</span>
              </h4>
              <span className="text-[11px] text-slate-400">
                {(task.activityHistory || []).length} logs
              </span>
            </div>

            {/* FIS Doctrack Sync Feedback Banner */}
            {fisSyncNotice && (
              <div
                className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                  fisSyncNotice.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Database className="w-3.5 h-3.5 shrink-0 text-[#056839]" />
                  <span className="truncate">{fisSyncNotice.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setFisSyncNotice(null)}
                  className="text-[11px] font-bold hover:underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Timeline */}
            <div className="relative pl-4 space-y-4 before:absolute before:left-1.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
              {task.activityHistory && task.activityHistory.length > 0 ? (
                task.activityHistory.map((item) => {
                  const isAlreadyLoggedToFis =
                    Boolean(item.notes && item.notes.includes('[Logged to FDA FIS Doctrack]')) ||
                    syncedActivityIds.includes(item.id);

                  return (
                    <div key={item.id} className="relative group">
                      <div className="absolute -left-4 top-1.5 w-3 h-3 rounded-full bg-blue-600 ring-4 ring-white" />
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-medium text-slate-900 text-xs">
                            {item.action}
                          </div>

                          {hasValid14DigitDtn && (
                            <div className="shrink-0">
                              {isAlreadyLoggedToFis ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-[#056839] border border-emerald-200">
                                  <Check className="w-3 h-3" />
                                  <span>Logged to FIS</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={syncingActivityId === item.id}
                                  onClick={() => handlePushActivityItemToFis(item)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-white hover:bg-emerald-50 text-[#056839] border border-emerald-300 transition cursor-pointer disabled:opacity-50"
                                  title={`Write this progress log to FDA FIS (DTN: ${task.dtn})`}
                                >
                                  <Database className="w-2.5 h-2.5" />
                                  <span>
                                    {syncingActivityId === item.id ? 'Writing...' : 'Write to FIS'}
                                  </span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1 flex-wrap">
                          <span>{item.actor}</span>
                          {item.actorOffice && (
                            <>
                              <span>•</span>
                              <span className="font-medium text-slate-600">{item.actorOffice}</span>
                            </>
                          )}
                          <span>•</span>
                          <span>{item.date}</span>
                        </div>
                        {item.notes && (
                          <p className="mt-1 text-[11.5px] text-slate-600 bg-slate-50 p-2 rounded-lg border border-slate-200">
                            {item.notes}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-xs text-slate-400 italic">No activity recorded yet.</p>
              )}
            </div>

            {/* Quick Log Form */}
            <form onSubmit={handleAddActivity} className="mt-4 pt-4 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide block">
                  + Add Activity Log
                </span>
                {hasValid14DigitDtn && (
                  <span className="text-[10.5px] font-mono font-semibold text-[#056839] bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    DTN: {task.dtn}
                  </span>
                )}
              </div>
              <input
                type="text"
                required
                value={actionTitle}
                onChange={(e) => setActionTitle(e.target.value)}
                placeholder="Action taken (e.g., Sample collected, For evaluation, Forwarded to RFO)..."
                className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#056839]"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={activityStatusChange}
                  onChange={(e) => setActivityStatusChange(e.target.value)}
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 focus:border-[#056839]"
                >
                  <option value="no-change">Leave Status: {task.status}</option>
                  {STATUSES.filter((s) => {
                    const isSuperOrAdmin = currentUser?.role === 'SUPERADMIN' || currentUser?.role === 'ADMIN';
                    if (s === 'Open' && (task.receivedAt || task.status !== 'Open') && !isSuperOrAdmin) {
                      return false;
                    }
                    return true;
                  }).map((s) => (
                    <option key={s} value={s}>Change Status to: {s}</option>
                  ))}
                </select>

                <input
                  type="text"
                  value={activityNotes}
                  onChange={(e) => setActivityNotes(e.target.value)}
                  placeholder="Additional notes / reference..."
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 focus:border-[#056839]"
                />
              </div>

              {/* Automatic FDA FIS Doctrack write option for tasks with a 14-digit DTN */}
              {hasValid14DigitDtn && (
                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={syncActivityToFis}
                    onChange={(e) => setSyncActivityToFis(e.target.checked)}
                    className="mt-0.5 rounded border-emerald-300 text-[#056839] focus:ring-[#056839] w-3.5 h-3.5 cursor-pointer shrink-0"
                  />
                  <div className="text-[11px] text-emerald-950 leading-snug">
                    <span className="font-bold text-[#056839] flex items-center gap-1">
                      <Database className="w-3 h-3 shrink-0" />
                      <span>Automatically write this activity log to FDA FIS (doctrack.fda.gov.ph)</span>
                    </span>
                    <span className="block text-[10.5px] text-emerald-800 mt-0.5 font-mono">
                      — Remarks by: {shortActorAlias} ({actorOffice} | via FROO Tracker)
                    </span>
                  </div>
                </label>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#056839] hover:bg-[#04522d] rounded-lg transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{hasValid14DigitDtn && syncActivityToFis ? 'Log Activity & Write to FIS' : 'Log Activity'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* DISPATCH SECTION (Following User Request) */}
          <div className="space-y-3 pt-4 border-t-2 border-dashed border-slate-200">
            <div className="flex items-center justify-between pb-1">
              <div>
                <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-2">
                  <Truck className="w-4 h-4 text-[#056839]" />
                  <span>Field Dispatch Slips</span>
                </h4>
                <p className="text-[11px] text-slate-400">
                  Official mission orders, FDRO authorizations, and supervisor approvals
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setDispatchToEdit(null);
                  setIsCreateDispatchOpen(true);
                }}
                className="text-xs bg-[#056839] hover:bg-[#04522d] text-white font-medium px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <FileCheck className="w-3.5 h-3.5" />
                <span>+ Create Dispatch</span>
              </button>
            </div>

            {/* Slips List */}
            <div className="space-y-3">
              {task.dispatchSlips && task.dispatchSlips.length > 0 ? (
                task.dispatchSlips.map((slip) => {
                  const recommendedSigned = isRecommendedSigned(slip);
                  const {
                    canRecommend,
                    canApproveFinal,
                    canDisapprove,
                    reason,
                  } = getDispatchSigningPermissions(slip);

                  const displayStatusLabel =
                    slip.status === 'Pending Regional Supervisor Approval'
                      ? 'Pending RFO Approval'
                      : slip.status === 'Pending ODDG Approval'
                      ? 'Pending ODDG FROO Approval'
                      : slip.status === 'Rejected'
                      ? 'Disapproved'
                      : slip.status;

                  return (
                    <div
                      key={slip.id}
                      className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs hover:border-emerald-300 transition space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-xs bg-emerald-50 text-emerald-900 border border-emerald-200 px-2 py-0.5 rounded">
                              CTRL: {slip.ctrlNo}
                            </span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                slip.status === 'Approved'
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                  : slip.status === 'Pending RFO Approval' ||
                                    slip.status === 'Pending Regional Supervisor Approval'
                                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                                  : slip.status === 'Pending REU Approval'
                                  ? 'bg-teal-100 text-teal-900 border-teal-300'
                                  : slip.status === 'Pending ODDG FROO Approval' ||
                                    slip.status === 'Pending ODDG Approval'
                                  ? 'bg-indigo-100 text-indigo-900 border-indigo-300'
                                  : slip.status === 'Disapproved' || slip.status === 'Rejected'
                                  ? 'bg-rose-100 text-rose-900 border-rose-300'
                                  : 'bg-slate-100 text-slate-800 border-slate-300'
                              }`}
                            >
                              {displayStatusLabel}
                            </span>
                            {slip.status.includes('Pending') && recommendedSigned && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-[#056839] border border-emerald-200">
                                Recommending Signed ✓
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500 block mt-1">
                            Dispatch Date: <strong className="text-slate-800">{slip.dispatchDate}</strong>
                          </span>
                        </div>

                        {/* Top Actions */}
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => setPreviewDispatchSlip(slip)}
                            className="p-1.5 text-slate-500 hover:text-[#056839] hover:bg-emerald-50 rounded-md transition cursor-pointer"
                            title="Preview Dispatch Slip"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => {
                              setDispatchToEdit(slip);
                              setIsCreateDispatchOpen(true);
                            }}
                            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-md transition cursor-pointer"
                            title="Edit Dispatch Slip"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() =>
                              setConfirmingDispatchAction(
                                confirmingDispatchAction?.slipId === slip.id &&
                                  confirmingDispatchAction.type === 'delete'
                                  ? null
                                  : { slipId: slip.id, type: 'delete' }
                              )
                            }
                            className={`p-1.5 rounded-md transition cursor-pointer ${
                              confirmingDispatchAction?.slipId === slip.id &&
                              confirmingDispatchAction.type === 'delete'
                                ? 'text-rose-700 bg-rose-100'
                                : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                            }`}
                            title="Delete Dispatch Slip"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Inline Delete Confirmation for Dispatch Slip */}
                      {confirmingDispatchAction?.slipId === slip.id &&
                        confirmingDispatchAction.type === 'delete' && (
                          <div className="bg-rose-50 border border-rose-200 rounded-lg p-2.5 flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[11px] font-semibold text-rose-900">
                              Delete Dispatch Slip {slip.ctrlNo}?
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setConfirmingDispatchAction(null)}
                                className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteDispatch(slip.id)}
                                className="px-2.5 py-1 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer"
                              >
                                Yes, Delete
                              </button>
                            </div>
                          </div>
                        )}

                      {/* Establishments preview */}
                      <div className="text-xs">
                        <span className="text-[11px] text-slate-400 font-medium block">
                          Establishments ({slip.establishments.length}):
                        </span>
                        <div className="space-y-0.5 mt-0.5">
                          {slip.establishments.map((est, idx) => (
                            <div key={idx} className="font-semibold text-slate-800 text-[11px] truncate">
                              {idx + 1}. {est}
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Team Leader & Vehicle */}
                      <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2 text-[11px] text-slate-600">
                        <div>
                          <span className="text-slate-400 block text-[10px]">Team Leader:</span>
                          <span className="font-medium text-slate-800 truncate block">
                            {slip.teamLeader}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[10px]">Vehicle / Plate:</span>
                          <span className="font-medium text-slate-800 truncate block">
                            {slip.vehiclePlateNumber || 'N/A'}
                          </span>
                        </div>
                      </div>

                      {/* Signatories Summary Row */}
                      <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div className="bg-slate-50/80 rounded-lg p-2 border border-slate-200/70">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-semibold text-slate-500">
                              Recommended by:
                            </span>
                            {recommendedSigned && (
                              <span className="text-[10px] font-bold text-[#056839]">Signed ✓</span>
                            )}
                          </div>
                          <div className="font-bold text-slate-800 truncate mt-0.5">
                            {slip.recommendedBy?.name || '—'}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {slip.recommendedBy?.title || ''}
                          </div>
                        </div>

                        <div className="bg-slate-50/80 rounded-lg p-2 border border-slate-200/70">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-semibold text-slate-500">
                              Approved by:
                            </span>
                            {slip.status === 'Approved' && (
                              <span className="text-[10px] font-bold text-[#056839]">Signed ✓</span>
                            )}
                          </div>
                          <div className="font-bold text-slate-800 truncate mt-0.5">
                            {slip.approvedBy?.name || '—'}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {slip.approvedBy?.title || ''}
                          </div>
                        </div>
                      </div>

                      {/* TWO-STAGE SEQUENTIAL SIGNING BAR (Recommending Approval -> Approved by / Disapproved) */}
                      {slip.status.includes('Pending') && (
                        <div className="mt-2 pt-2 border-t border-slate-100 bg-slate-50 p-2.5 rounded-lg space-y-2">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="text-[11px] text-slate-600">
                              <span className="font-semibold text-slate-800 block">
                                Sequential Dispatch Signing:
                              </span>
                              {!recommendedSigned ? (
                                <span>
                                  Step 1: Awaiting <strong>Recommending Approval</strong> (
                                  {slip.recommendedBy?.name || 'Supervisor'})
                                </span>
                              ) : (
                                <span className="text-[#056839] font-medium">
                                  Step 2: Recommended ✓ — Now awaiting <strong>Approved by</strong> (
                                  {slip.approvedBy?.name || 'Approver'})
                                </span>
                              )}
                            </div>

                            {canRecommend || canApproveFinal || canDisapprove ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {/* 1. Recommending Approval Button */}
                                <button
                                  type="button"
                                  disabled={!canRecommend || recommendedSigned}
                                  onClick={() =>
                                    setConfirmingDispatchAction({
                                      slipId: slip.id,
                                      type: 'recommend',
                                    })
                                  }
                                  title={
                                    recommendedSigned
                                      ? 'Recommending Approval has already been signed'
                                      : canRecommend
                                      ? 'Stamp Recommending Approval signature'
                                      : 'Recommending Approval reserved for designated Supervisor / EA'
                                  }
                                  className={`px-2.5 py-1.5 text-[11px] font-bold rounded transition flex items-center gap-1 shadow-2xs ${
                                    recommendedSigned
                                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 cursor-default'
                                      : canRecommend
                                      ? 'bg-[#056839] hover:bg-[#04522d] text-white cursor-pointer'
                                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                                  }`}
                                >
                                  <Check className="w-3 h-3" />
                                  <span>
                                    {recommendedSigned
                                      ? 'Recommended ✓'
                                      : 'Recommending Approval'}
                                  </span>
                                </button>

                                {/* 2. Approved by Button (Sequentially enabled after Recommending Approval) */}
                                <button
                                  type="button"
                                  disabled={!recommendedSigned || !canApproveFinal}
                                  onClick={() =>
                                    setConfirmingDispatchAction({
                                      slipId: slip.id,
                                      type: 'approve',
                                    })
                                  }
                                  title={
                                    !recommendedSigned
                                      ? 'Recommending Approval must be signed first before Approved by'
                                      : canApproveFinal
                                      ? 'Stamp Approved by signature and finalize dispatch'
                                      : 'Approved by reserved for Cluster Director or DDG-FROO'
                                  }
                                  className={`px-2.5 py-1.5 text-[11px] font-bold rounded transition flex items-center gap-1 shadow-2xs ${
                                    recommendedSigned && canApproveFinal
                                      ? 'bg-[#056839] hover:bg-[#04522d] text-white cursor-pointer'
                                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                                  }`}
                                >
                                  <ThumbsUp className="w-3 h-3" />
                                  <span>Approved by</span>
                                </button>

                                {/* 3. Disapproved Button */}
                                {canDisapprove && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRejectDispatchReason('');
                                      setConfirmingDispatchAction({
                                        slipId: slip.id,
                                        type: 'reject',
                                      });
                                    }}
                                    className="px-2.5 py-1.5 text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded transition flex items-center gap-1 cursor-pointer"
                                  >
                                    <ThumbsDown className="w-3 h-3" />
                                    <span>Disapproved</span>
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] text-slate-400 italic">
                                {reason || 'Signing rights reserved to authorized supervisor / director'}
                              </span>
                            )}
                          </div>

                          {/* Inline Confirmation for Stage 1: Recommending Approval */}
                          {confirmingDispatchAction?.slipId === slip.id &&
                            confirmingDispatchAction.type === 'recommend' && (
                              <div className="bg-emerald-50 border border-emerald-200 rounded-md p-2.5 flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-[11px] font-semibold text-emerald-950">
                                  Sign <strong>Recommending Approval</strong> and stamp transparent PNG signature above{' '}
                                  <strong>{slip.recommendedBy?.name || actorName}</strong>?
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setConfirmingDispatchAction(null)}
                                    className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmingDispatchAction(null);
                                      handleRecommendDispatchSlip(slip);
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded cursor-pointer"
                                  >
                                    Confirm &amp; Stamp Signature
                                  </button>
                                </div>
                              </div>
                            )}

                          {/* Inline Confirmation for Stage 2: Approved by */}
                          {confirmingDispatchAction?.slipId === slip.id &&
                            confirmingDispatchAction.type === 'approve' && (
                              <div className="bg-emerald-50 border border-emerald-200 rounded-md p-2.5 flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-[11px] font-semibold text-emerald-950">
                                  Sign <strong>Approved by</strong> and stamp transparent PNG signature above{' '}
                                  <strong>{slip.approvedBy?.name || actorName}</strong> for Dispatch Slip {slip.ctrlNo}?
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setConfirmingDispatchAction(null)}
                                    className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmingDispatchAction(null);
                                      handleApproveDispatchSlip(slip);
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded cursor-pointer"
                                  >
                                    Confirm Final Approval
                                  </button>
                                </div>
                              </div>
                            )}

                          {/* Inline Confirmation & Reason Input for Disapproved Dispatch */}
                          {confirmingDispatchAction?.slipId === slip.id &&
                            confirmingDispatchAction.type === 'reject' && (
                              <div className="bg-rose-50 border border-rose-200 rounded-md p-2.5 space-y-2">
                                <span className="text-[11px] font-semibold text-rose-950 block">
                                  Enter reason for disapproving Dispatch Slip {slip.ctrlNo}:
                                </span>
                                <input
                                  type="text"
                                  value={rejectDispatchReason}
                                  onChange={(e) => setRejectDispatchReason(e.target.value)}
                                  placeholder="e.g., Incomplete itinerary or conflicting schedule..."
                                  className="w-full text-xs bg-white border border-rose-300 rounded px-2.5 py-1.5 focus:outline-none focus:border-rose-600"
                                />
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmingDispatchAction(null);
                                      setRejectDispatchReason('');
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!rejectDispatchReason.trim()}
                                    onClick={() => handleRejectDispatchSlip(slip, rejectDispatchReason)}
                                    className="px-2.5 py-1 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer disabled:opacity-50"
                                  >
                                    Confirm Disapproved
                                  </button>
                                </div>
                              </div>
                            )}
                        </div>
                      )}

                      {slip.status === 'Approved' && slip.approvedBy && (
                        <div className="mt-1 text-[10.5px] text-emerald-800 bg-emerald-50/70 p-2 rounded border border-emerald-100 flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>
                            Approved by: <strong>{slip.approvedBy.name}</strong> ({slip.approvedBy.title})
                          </span>
                        </div>
                      )}

                      {(slip.status === 'Disapproved' || slip.status === 'Rejected') &&
                        slip.rejectionReason && (
                          <div className="mt-1 text-[10.5px] text-rose-800 bg-rose-50/80 p-2 rounded border border-rose-200 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                            <span>
                              Disapproved Reason: <strong>{slip.rejectionReason}</strong>
                            </span>
                          </div>
                        )}

                      {/* Bottom Quick Button: Extract to PDF */}
                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                        <span className="text-[10.5px] text-slate-400">
                          Template: FROO Dispatch Order (Standard Form)
                        </span>
                        <button
                          onClick={() => setPreviewDispatchSlip(slip)}
                          className="text-xs text-[#056839] hover:text-[#04522d] font-semibold flex items-center gap-1 hover:underline cursor-pointer"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          <span>Extract to PDF</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="text-center py-6 bg-slate-50 border border-dashed border-slate-200 rounded-xl p-4">
                  <Truck className="w-6 h-6 text-slate-400 mx-auto mb-1.5" />
                  <p className="text-xs font-semibold text-slate-600">No dispatch slips created yet</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Generate official dispatch slips for field inspections, PMS surveillance, or regulatory monitoring.
                  </p>
                  <button
                    onClick={() => {
                      setDispatchToEdit(null);
                      setIsCreateDispatchOpen(true);
                    }}
                    className="mt-3 text-xs text-[#056839] font-bold hover:underline inline-flex items-center gap-1"
                  >
                    <span>Create first dispatch slip</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Drawer Footer */}
        <div className="px-4 py-3 sm:px-6 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap text-xs pb-safe">
          <span className="text-slate-400 text-[11px] truncate max-w-[70%]">
            Created by <strong className="text-slate-700">{task.createdBy}</strong>
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 sm:py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition shadow-2xs"
          >
            Close
          </button>
        </div>
      </div>

      {/* COMPLETE TASK MODAL */}
      {isCompleteModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-5 border border-slate-200 animate-in fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Mark Task as Completed</span>
              </h3>
              <button
                onClick={() => setIsCompleteModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmCompletion} className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Regulatory Outcome *
                </label>
                <select
                  value={completionOutcome}
                  onChange={(e) => setCompletionOutcome(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 focus:border-[#056839]"
                >
                  {dynamicOutcomes.map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Final Remarks & Output Summary
                </label>
                <textarea
                  rows={3}
                  value={completionRemarks}
                  onChange={(e) => setCompletionRemarks(e.target.value)}
                  placeholder="Summarize the actions taken, output, findings, or resolution..."
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 focus:border-[#056839]"
                />
              </div>

              {hasValid14DigitDtn && (
                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-emerald-50/90 border border-emerald-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={syncCompletionToFis}
                    onChange={(e) => setSyncCompletionToFis(e.target.checked)}
                    className="mt-0.5 rounded border-emerald-300 text-[#056839] focus:ring-[#056839] w-3.5 h-3.5 cursor-pointer shrink-0"
                  />
                  <div className="text-[11px] text-emerald-950 leading-snug">
                    <span className="font-bold text-[#056839] block">
                      Automatically write completion remark to FDA FIS (doctrack.fda.gov.ph)
                    </span>
                    <span className="text-[10.5px] text-emerald-800 block mt-0.5">
                      Logs final outcome & remarks for DTN <strong className="font-mono">{task.dtn}</strong> into FIS Doctrack.
                    </span>
                  </div>
                </label>
              )}

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsCompleteModalOpen(false)}
                  className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 text-xs font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded shadow-xs"
                >
                  Complete Task
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Create or Edit Dispatch Slip */}
      <CreateDispatchModal
        isOpen={isCreateDispatchOpen}
        onClose={() => {
          setIsCreateDispatchOpen(false);
          setDispatchToEdit(null);
        }}
        onSaveDispatch={handleSaveDispatch}
        task={task}
        existingSlip={dispatchToEdit}
        allTasks={allTasks}
        allStaffUsers={allStaffUsers}
        currentUser={currentUser}
      />

      {/* Modal: Preview Dispatch Slip and Export to PDF */}
      <DispatchSlipPreviewModal
        isOpen={Boolean(previewDispatchSlip)}
        onClose={() => setPreviewDispatchSlip(null)}
        slip={previewDispatchSlip}
        task={task}
      />
    </div>
  );
};
