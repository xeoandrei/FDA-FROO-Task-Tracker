import React, { useState, useEffect } from 'react';
import {
  X,
  Users,
  UserPlus,
  Search,
  Shield,
  Trash2,
  CheckCircle,
  Ban,
  Filter,
  CheckCircle2,
  AlertCircle,
  Clock,
  Building,
  LogOut,
  KeyRound,
} from 'lucide-react';
import { UserAccount, UserPosition, UserRole, ClusterCode, AccountStatus } from '../types/auth';
import { FROO_OFFICES } from '../data/offices';
import { CLUSTERS_LIST, FROO_CLUSTERS } from '../data/clusters';
import {
  getStoredUsers,
  saveStoredUsers,
  isValidFdaEmail,
  determineRole,
  logSystemAction,
  SUPERADMIN_EMAIL,
} from '../utils/authStorage';
import { useSystemConfig, sortPositionsByRole } from '../utils/systemConfigStorage';
import { api } from '../api/client';

interface UserManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserAccount;
  onUserListChanged: () => void;
}

export const UserManagementModal: React.FC<UserManagementModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onUserListChanged,
}) => {
  const [users, setUsers] = useState<UserAccount[]>(() => getStoredUsers());
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);

  // Sync users with backend API on mount
  useEffect(() => {
    if (isOpen) {
      api.getUsers()
        .then((fetched) => {
          if (fetched && Array.isArray(fetched) && fetched.length > 0) {
            saveStoredUsers(fetched);
            setUsers(getStoredUsers());
          }
        })
        .catch(() => {
          // Keep current stored users on offline fallback
        });
    }
  }, [isOpen]);

  // New user form state
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('fda@2026');
  const [newFirstName, setNewFirstName] = useState('');
  const [newMiddleInitial, setNewMiddleInitial] = useState('');
  const [newLastName, setNewLastName] = useState('');
  const [newPosition, setNewPosition] = useState<UserPosition>('Food-Drug Regulation Officer (FDRO)');
  const [newOffice, setNewOffice] = useState('Region NCR');
  const [newCluster, setNewCluster] = useState<ClusterCode>('SLC');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [systemConfig] = useSystemConfig();
  const dynamicOffices = systemConfig.offices?.length ? systemConfig.offices : FROO_OFFICES;
  const dynamicPositions = sortPositionsByRole(
    (systemConfig.positions || []).filter((p) => p.title.toLowerCase() !== 'it developer')
  );
  const isSuperAdmin = currentUser.role === 'SUPERADMIN';

  const [confirmingUserAction, setConfirmingUserAction] = useState<{
    userId: string;
    type: 'approve' | 'toggle' | 'delete' | 'force-logout';
  } | null>(null);
  const [isProcessingUserAction, setIsProcessingUserAction] = useState(false);

  // Superadmin change user password state
  const [resetPasswordUserId, setResetPasswordUserId] = useState<string | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState('fda@2026');
  const [resetPasswordFeedback, setResetPasswordFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  if (!isOpen) return null;

  const refreshUsers = () => {
    const list = getStoredUsers();
    setUsers(list);
    onUserListChanged();
  };

  const handleApproveUser = async (target: UserAccount) => {
    try {
      setIsProcessingUserAction(true);
      await api.approveUser(target.id);
    } catch (err: any) {
      console.warn('Backend approve notice:', err.message);
    } finally {
      setIsProcessingUserAction(false);
      setConfirmingUserAction(null);
    }

    const updated: UserAccount[] = users.map((u) =>
      u.id === target.id
        ? { ...u, status: 'active' as AccountStatus, lastActivity: 'Approved by Administrator' }
        : u
    );

    saveStoredUsers(updated);
    setUsers(updated);
    onUserListChanged();

    logSystemAction(
      'USER_APPROVED',
      currentUser,
      `Approved and activated staff account of ${target.firstName} ${target.lastName} (${target.position}, ${target.office}).`,
      { targetEntityId: target.id, targetEntityName: target.email }
    );
  };

  const handleToggleStatus = async (target: UserAccount) => {
    if (target.email.toLowerCase() === SUPERADMIN_EMAIL) {
      return;
    }

    const nextStatus: AccountStatus = target.status === 'active' ? 'deactivated' : 'active';

    try {
      setIsProcessingUserAction(true);
      await api.updateUserStatus(target.id, nextStatus as 'active' | 'deactivated');
    } catch (err: any) {
      console.warn('Backend status update note:', err.message);
    } finally {
      setIsProcessingUserAction(false);
      setConfirmingUserAction(null);
    }

    const updated: UserAccount[] = users.map((u) =>
      u.id === target.id ? { ...u, status: nextStatus } : u
    );

    saveStoredUsers(updated);
    setUsers(updated);
    onUserListChanged();

    logSystemAction(
      'USER_STATUS_CHANGED',
      currentUser,
      `Changed account status of ${target.firstName} ${target.lastName} to ${nextStatus.toUpperCase()}.`,
      { targetEntityId: target.id, targetEntityName: target.email }
    );
  };

  const handleDeleteUser = async (target: UserAccount) => {
    if (target.email.toLowerCase() === SUPERADMIN_EMAIL) {
      return;
    }

    try {
      setIsProcessingUserAction(true);
      await api.deleteUser(target.id);
    } catch (err: any) {
      console.warn('Backend user deletion notice:', err.message);
    } finally {
      setIsProcessingUserAction(false);
      setConfirmingUserAction(null);
    }

    const updated = users.filter((u) => u.id !== target.id);
    saveStoredUsers(updated);
    setUsers(updated);
    onUserListChanged();

    logSystemAction(
      'USER_DELETED',
      currentUser,
      `Deleted FDA user account: ${target.firstName} ${target.lastName} (${target.email}).`,
      { targetEntityId: target.id, targetEntityName: target.email }
    );
  };

  const handleForceLogoutUser = async (target: UserAccount) => {
    try {
      setIsProcessingUserAction(true);
      await api.forceLogoutUser(target.id);
    } catch (err: any) {
      console.warn('Backend force logout notice:', err.message);
    } finally {
      setIsProcessingUserAction(false);
      setConfirmingUserAction(null);
    }

    const updated: UserAccount[] = users.map((u) =>
      u.id === target.id
        ? {
            ...u,
            hasActiveSession: false,
            lastActivity: 'Session terminated by Administrator',
          }
        : u
    );

    saveStoredUsers(updated);
    setUsers(updated);
    onUserListChanged();

    logSystemAction(
      'USER_LOGOUT',
      currentUser,
      `Administrator force-terminated active session of ${target.firstName} ${target.lastName} (${target.email}).`,
      { targetEntityId: target.id, targetEntityName: target.email }
    );
  };

  const handleSuperadminResetPassword = async (target: UserAccount) => {
    if (!isSuperAdmin) return;
    const cleanPass = resetPasswordInput.trim();
    if (cleanPass.length < 6) {
      setResetPasswordFeedback({
        type: 'error',
        message: 'New password must be at least 6 characters long.',
      });
      return;
    }

    try {
      setIsProcessingUserAction(true);
      await api.adminResetUserPassword(target.id, cleanPass);
    } catch (err: any) {
      console.warn('Backend password reset notice:', err.message);
    } finally {
      setIsProcessingUserAction(false);
    }

    const updated: UserAccount[] = users.map((u) =>
      u.id === target.id
        ? {
            ...u,
            password: cleanPass,
            hasActiveSession: false,
            lastActivity: 'Password changed by Superadmin',
          }
        : u
    );

    saveStoredUsers(updated);
    setUsers(updated);
    onUserListChanged();

    logSystemAction(
      'USER_UPDATED',
      currentUser,
      `Superadmin changed password for ${target.firstName} ${target.lastName} (${target.email}).`,
      { targetEntityId: target.id, targetEntityName: target.email }
    );

    setResetPasswordUserId(null);
    setResetPasswordFeedback({
      type: 'success',
      message: `Password for ${target.firstName} ${target.lastName} (${target.email}) updated to "${cleanPass}".`,
    });
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const emailTrimmed = newEmail.trim().toLowerCase();
    const usernameTrimmed = newUsername.trim().toLowerCase();

    if (!usernameTrimmed || !emailTrimmed || !newFirstName.trim() || !newLastName.trim()) {
      setFormError('Please fill out all required fields.');
      return;
    }

    if (!isValidFdaEmail(emailTrimmed)) {
      setFormError('Staff email address must strictly end with @fda.gov.ph');
      return;
    }

    if (users.some((u) => u.username.toLowerCase() === usernameTrimmed)) {
      setFormError('Username is already taken by another user.');
      return;
    }

    if (users.some((u) => u.email.toLowerCase() === emailTrimmed)) {
      setFormError('An account with this FDA email already exists.');
      return;
    }

    let finalOffice = newOffice;
    let finalCluster: ClusterCode | undefined = undefined;

    if (newPosition === 'Cluster Director') {
      finalOffice = FROO_CLUSTERS[newCluster].name;
      finalCluster = newCluster;
    } else if (
      newPosition === 'Deputy Director General, FROO' ||
      newPosition === 'Deputy Director General (DDG-FROO)' ||
      newPosition === 'ODDG-FROO EA' ||
      newPosition === 'ODDG-FROO Staff'
    ) {
      finalOffice = newOffice || 'ODDG-FROO';
    }

    const assignedRole = determineRole(emailTrimmed, finalOffice, newPosition);
    const formattedMiddleInitial = newMiddleInitial.trim()
      ? newMiddleInitial.trim().endsWith('.')
        ? newMiddleInitial.trim()
        : `${newMiddleInitial.trim()}.`
      : '';

    let created: UserAccount = {
      id: `usr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      username: usernameTrimmed,
      password: newPassword,
      email: emailTrimmed,
      firstName: newFirstName.trim(),
      middleInitial: formattedMiddleInitial,
      lastName: newLastName.trim(),
      position: newPosition,
      office: finalOffice,
      cluster: finalCluster,
      role: assignedRole,
      status: 'active',
      createdAt: new Date().toISOString(),
      lastLogin: undefined,
      lastActivity: 'Account created by Administrator',
    };

    try {
      const apiCreated = await api.createUser({
        username: created.username,
        password: newPassword,
        email: created.email,
        firstName: created.firstName,
        middleInitial: created.middleInitial,
        lastName: created.lastName,
        position: created.position,
        office: created.office,
        cluster: created.cluster,
        role: created.role,
        status: 'active',
      });
      created = apiCreated;
    } catch {
      // Fallback to local user object when local MySQL container is offline
    }

    const updated = [created, ...users];
    saveStoredUsers(updated);
    setUsers(updated);
    onUserListChanged();

    logSystemAction(
      'USER_REGISTERED',
      currentUser,
      `Administrator provisioned staff account: ${created.firstName} ${created.lastName} (${created.position}) with role ${created.role}.`,
      { targetEntityId: created.id, targetEntityName: created.email }
    );

    setFormSuccess('User successfully created and active!');
    setTimeout(() => {
      setIsAddUserOpen(false);
      setFormSuccess(null);
      // Reset form
      setNewUsername('');
      setNewEmail('');
      setNewFirstName('');
      setNewMiddleInitial('');
      setNewLastName('');
    }, 1200);
  };

  const pendingCount = users.filter((u) => u.status === 'pending').length;

  // Official Office / Jurisdiction sort rank helper so User Management is sorted by Office / Jurisdiction by default
  const getOfficeSortWeight = (officeRaw: string): number => {
    const office = (officeRaw || '').trim();
    if (!office) return 999;

    // 1. ODDG-FROO Headquarters first
    if (office.toUpperCase().includes('ODDG-FROO')) return 0;

    // 2. Cluster offices in official sequence
    const clusterIdx = CLUSTERS_LIST.findIndex(
      (c) =>
        office.toLowerCase().includes(c.name.toLowerCase()) ||
        office.toUpperCase().includes(`(${c.code})`)
    );
    if (clusterIdx !== -1) return 10 + clusterIdx;

    // 3. Regional Field Offices in official FROO_OFFICES order (Region NCR, CAR, Region 1..13)
    const officeIdx = FROO_OFFICES.findIndex(
      (o) =>
        o.code.toLowerCase() === office.toLowerCase() ||
        o.name.toLowerCase() === office.toLowerCase() ||
        office.toLowerCase().includes(o.code.toLowerCase())
    );
    if (officeIdx !== -1) return 100 + officeIdx;

    return 500;
  };

  const filteredUsers = users
    .filter((u) => {
      const matchesSearch =
        u.username.toLowerCase().includes(searchTerm.toLowerCase()) ||
        u.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
        `${u.firstName} ${u.lastName}`.toLowerCase().includes(searchTerm.toLowerCase()) ||
        u.office.toLowerCase().includes(searchTerm.toLowerCase());

      const matchesRole =
        roleFilter === 'All' ||
        u.role === roleFilter ||
        (roleFilter === 'STANDARD' && ((u.role as string) === 'RANK_AND_FILE' || u.role === 'STANDARD'));
      const matchesStatus = statusFilter === 'All' || u.status === statusFilter;

      return matchesSearch && matchesRole && matchesStatus;
    })
    .sort((a, b) => {
      const weightDiff = getOfficeSortWeight(a.office) - getOfficeSortWeight(b.office);
      if (weightDiff !== 0) return weightDiff;

      const officeAlpha = (a.office || '').localeCompare(b.office || '', undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      if (officeAlpha !== 0) return officeAlpha;

      return `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, undefined, {
        sensitivity: 'base',
      });
    });

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-0 md:p-4">
      <div className="bg-white rounded-none md:rounded-xl shadow-2xl w-full max-w-5xl h-[100dvh] md:h-[88vh] flex flex-col border-0 md:border border-slate-200 overflow-hidden text-slate-800">
        {/* Header */}
        <div className="px-4 py-3 md:px-6 md:py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 md:gap-3 min-w-0">
            <div className="w-8 h-8 md:w-9 md:h-9 rounded-lg bg-emerald-100 text-[#056839] flex items-center justify-center shrink-0">
              <Users className="w-4 h-4 md:w-5 md:h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 md:gap-2 flex-wrap">
                <h2 className="text-sm md:text-base font-bold text-slate-900 truncate">
                  FDA FROO User Management
                </h2>
                <span className="hidden sm:inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-50 text-[#056839] border border-emerald-200">
                  {currentUser.role === 'RANK_AND_FILE' ? 'STANDARD' : currentUser.role} Control
                </span>
                {pendingCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 inline-flex items-center gap-1 animate-pulse">
                    <Clock className="w-3 h-3 text-amber-600" />
                    <span>{pendingCount} Pending</span>
                  </span>
                )}
              </div>
              <p className="hidden sm:block text-xs text-slate-500">
                Manage staff accounts, assign regional office jurisdictions, and enforce role access
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
            <button
              onClick={() => {
                setIsAddUserOpen(true);
                setFormError(null);
                setFormSuccess(null);
              }}
              className="px-2.5 md:px-3.5 py-2 md:py-1.5 text-xs font-semibold text-white bg-[#056839] hover:bg-[#04522d] rounded-lg transition-colors flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span className="md:hidden">Add</span>
              <span className="hidden md:inline">Add Staff Account</span>
            </button>
            <button
              onClick={onClose}
              className="p-2 md:p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg transition-colors"
              aria-label="Close User Management"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Pending Review Alert Banner */}
        {pendingCount > 0 && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 md:px-6 py-2.5 flex items-center justify-between text-xs text-amber-900 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-2 w-2 rounded-full bg-amber-500 shrink-0" />
              <span className="font-bold">{pendingCount} Registration{pendingCount > 1 ? 's' : ''} Awaiting Approval</span>
              <span className="hidden md:inline text-amber-800">New accounts require Superadmin or ODDG-FROO Admin approval before staff can access the portal.</span>
            </div>
            {statusFilter !== 'pending' && (
              <button
                onClick={() => setStatusFilter('pending')}
                className="px-2.5 py-1 text-[11px] font-bold text-amber-900 bg-amber-200 hover:bg-amber-300 rounded transition-colors cursor-pointer"
              >
                Filter Pending ({pendingCount})
              </button>
            )}
          </div>
        )}

        {resetPasswordFeedback && (
          <div
            className={`px-4 md:px-6 py-2.5 border-b flex items-center justify-between text-xs gap-2 ${
              resetPasswordFeedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {resetPasswordFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span className="font-semibold">{resetPasswordFeedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setResetPasswordFeedback(null)}
              className="text-xs font-bold hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Filters and Controls */}
        <div className="p-3 md:p-4 border-b border-slate-200 bg-white flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-2.5 md:gap-3">
          <div className="relative flex-1 min-w-0 md:min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search name, email, username, office..."
              className="w-full pl-9 pr-3 py-2 md:py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-[#056839] focus:bg-white"
            />
          </div>

          <div className="grid grid-cols-2 md:flex md:items-center gap-2 md:flex-wrap">
            <div className="hidden md:flex items-center gap-1 text-xs text-slate-500">
              <Filter className="w-3.5 h-3.5" />
              <span>Role:</span>
            </div>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="w-full md:w-auto text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 md:py-1.5 focus:outline-none focus:border-[#056839]"
            >
              <option value="All">All Roles</option>
              <option value="SUPERADMIN">Superadmin</option>
              <option value="ADMIN">Admin (ODDG-FROO)</option>
              <option value="CLUSTER_DIRECTOR">Cluster Director</option>
              <option value="REGIONAL_SUPERVISOR">Regional Supervisor</option>
              <option value="STANDARD">Standard</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full md:w-auto text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 md:py-1.5 focus:outline-none focus:border-[#056839]"
            >
              <option value="All">All Statuses</option>
              <option value="pending">Pending Approval {pendingCount > 0 ? `(${pendingCount})` : ''}</option>
              <option value="active">Active</option>
              <option value="deactivated">Deactivated</option>
            </select>

            <span className="col-span-2 md:col-span-1 text-[11px] md:text-xs text-slate-400 md:ml-1">
              Showing {filteredUsers.length} of {users.length} accounts • Sorted by Office / Jurisdiction
            </span>
          </div>
        </div>

        {/* Users List Container: Mobile Cards (< md) + Desktop Table (>= md) */}
        <div className="flex-1 overflow-auto bg-slate-50/40 md:bg-white">
          {/* MOBILE USER CARDS (< 768px) */}
          <div className="md:hidden p-3 space-y-2.5 pb-6">
            {filteredUsers.length === 0 ? (
              <div className="py-12 text-center text-slate-400 bg-white rounded-xl border border-slate-200">
                <Users className="w-7 h-7 mx-auto mb-2 opacity-50" />
                <p className="text-sm font-semibold text-slate-600">No matching accounts</p>
                <p className="text-xs mt-0.5">Try clearing your search or role filters.</p>
              </div>
            ) : (
              filteredUsers.map((user) => {
                const isSuperadminAccount = user.email.toLowerCase() === SUPERADMIN_EMAIL;
                return (
                  <div
                    key={user.id}
                    className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs space-y-2.5"
                  >
                    {/* Top: Name & Role/Status */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-[13.5px] text-slate-900 leading-snug">
                          {user.firstName} {user.middleInitial} {user.lastName}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 break-all">
                          <span className="font-mono text-slate-700 font-medium">@{user.username}</span>
                          <span className="mx-1">•</span>
                          <span>{user.email}</span>
                        </div>
                      </div>
                      <div className="shrink-0 flex flex-col items-end gap-1">
                        {user.status === 'pending' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                            <Clock className="w-3 h-3 text-amber-600" />
                            Pending
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ${
                              user.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                user.status === 'active' ? 'bg-emerald-500' : 'bg-red-500'
                              }`}
                            />
                            {user.status === 'active' ? 'Active' : 'Deactivated'}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Office, Position & RBAC Role */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold border border-slate-200">
                        <Building className="w-3 h-3 text-slate-500 shrink-0" />
                        <span>{user.office}</span>
                      </span>
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                          user.role === 'SUPERADMIN'
                            ? 'bg-purple-100 text-purple-800 border border-purple-200'
                            : user.role === 'ADMIN'
                            ? 'bg-blue-100 text-blue-800 border border-blue-200'
                            : user.role === 'CLUSTER_DIRECTOR'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : user.role === 'REGIONAL_SUPERVISOR'
                            ? 'bg-teal-100 text-teal-800 border border-teal-200'
                            : 'bg-slate-100 text-slate-700 border border-slate-200'
                        }`}
                      >
                        {(user.role as string) === 'RANK_AND_FILE' ? 'STANDARD' : user.role}
                      </span>
                      {user.hasActiveSession && user.status === 'active' && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                          <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse" />
                          Online
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-slate-600 flex flex-col gap-0.5">
                      <span className="font-medium text-slate-700">{user.position}</span>
                      <span className="text-slate-400">
                        Last login: {user.lastLogin || 'Never logged in'}
                        {user.lastActivity ? ` • ${user.lastActivity}` : ''}
                      </span>
                    </div>

                    {/* Actions Row */}
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      {isSuperAdmin && resetPasswordUserId === user.id && (
                        <div className="p-2.5 rounded-lg bg-purple-50 border border-purple-200 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-purple-900 flex items-center gap-1">
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>Set New Password for {user.firstName}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setResetPasswordInput('fda@2026')}
                              className="text-[10px] font-bold text-purple-700 bg-white px-2 py-0.5 rounded border border-purple-200 cursor-pointer"
                            >
                              Use fda@2026
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={resetPasswordInput}
                              onChange={(e) => setResetPasswordInput(e.target.value)}
                              placeholder="Min 6 chars"
                              className="flex-1 text-xs font-mono bg-white border border-purple-300 rounded px-2.5 py-1.5"
                            />
                            <button
                              type="button"
                              disabled={isProcessingUserAction}
                              onClick={() => handleSuperadminResetPassword(user)}
                              className="px-2.5 py-1.5 text-[11px] font-bold text-white bg-purple-700 hover:bg-purple-800 rounded cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setResetPasswordUserId(null)}
                              className="px-2 py-1.5 text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 rounded cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {isSuperadminAccount ? (
                        <span className="inline-block text-[10.5px] text-purple-700 font-semibold px-2 py-0.5 bg-purple-50 rounded border border-purple-200">
                          Root Protected
                        </span>
                      ) : confirmingUserAction?.userId === user.id ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 border border-slate-300 px-2.5 py-2 rounded-lg">
                          <span className="text-[11px] font-semibold text-slate-800">
                            {confirmingUserAction.type === 'approve'
                              ? 'Approve & Send Email?'
                              : confirmingUserAction.type === 'force-logout'
                              ? 'Force Logout Session?'
                              : confirmingUserAction.type === 'toggle'
                              ? user.status === 'active'
                                ? 'Deactivate Account?'
                                : 'Reactivate Account?'
                              : user.status === 'pending'
                              ? 'Decline Account?'
                              : 'Delete Account?'}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isProcessingUserAction}
                              onClick={() => setConfirmingUserAction(null)}
                              className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isProcessingUserAction}
                              onClick={() => {
                                if (confirmingUserAction.type === 'approve') {
                                  handleApproveUser(user);
                                } else if (confirmingUserAction.type === 'force-logout') {
                                  handleForceLogoutUser(user);
                                } else if (confirmingUserAction.type === 'toggle') {
                                  handleToggleStatus(user);
                                } else {
                                  handleDeleteUser(user);
                                }
                              }}
                              className={`px-3 py-1.5 text-[11px] font-bold text-white rounded-md cursor-pointer disabled:opacity-50 ${
                                confirmingUserAction.type === 'approve'
                                  ? 'bg-emerald-600'
                                  : confirmingUserAction.type === 'toggle' ||
                                    confirmingUserAction.type === 'force-logout'
                                  ? 'bg-amber-600'
                                  : 'bg-rose-600'
                              }`}
                            >
                              {isProcessingUserAction ? '...' : 'Confirm'}
                            </button>
                          </div>
                        </div>
                      ) : user.status === 'pending' ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmingUserAction({ userId: user.id, type: 'approve' })
                            }
                            className="flex-1 min-h-[38px] px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Approve Account</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmingUserAction({ userId: user.id, type: 'delete' })
                            }
                            className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Decline</span>
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => {
                                setResetPasswordUserId(
                                  resetPasswordUserId === user.id ? null : user.id
                                );
                                setResetPasswordInput('fda@2026');
                              }}
                              className="min-h-[36px] px-2.5 py-1 text-[11px] font-semibold text-purple-800 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-lg flex items-center gap-1 cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>Change Password</span>
                            </button>
                          )}
                          {user.status === 'active' && user.id !== currentUser.id && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmingUserAction({
                                  userId: user.id,
                                  type: 'force-logout',
                                })
                              }
                              className="min-h-[36px] px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-amber-50 hover:text-amber-800 border border-slate-200 rounded-lg flex items-center gap-1 cursor-pointer"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              <span>Force Logout</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmingUserAction({ userId: user.id, type: 'toggle' })
                            }
                            className={`min-h-[36px] px-2.5 py-1 text-[11px] font-semibold rounded-lg border flex items-center gap-1 cursor-pointer ${
                              user.status === 'active'
                                ? 'text-amber-700 bg-amber-50 border-amber-200'
                                : 'text-emerald-700 bg-emerald-50 border-emerald-200'
                            }`}
                          >
                            {user.status === 'active' ? (
                              <>
                                <Ban className="w-3.5 h-3.5" />
                                <span>Deactivate</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle className="w-3.5 h-3.5" />
                                <span>Reactivate</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmingUserAction({ userId: user.id, type: 'delete' })
                            }
                            className="min-h-[36px] px-2.5 py-1 text-[11px] font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg flex items-center gap-1 cursor-pointer ml-auto"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* DESKTOP TABLE (>= 768px — UNTOUCHED) */}
          <div className="hidden md:block">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/80 text-slate-600 font-semibold sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4">Staff Name & Username</th>
                  <th className="py-2.5 px-3">Position</th>
                  <th className="py-2.5 px-3">Office / Jurisdiction</th>
                  <th className="py-2.5 px-3">RBAC Role</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Last Login / Activity</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.map((user) => {
                const isSuperadminAccount = user.email.toLowerCase() === SUPERADMIN_EMAIL;

                return (
                  <tr key={user.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">
                        {user.firstName} {user.middleInitial} {user.lastName}
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                        <span className="font-mono text-slate-600">@{user.username}</span>
                        <span>•</span>
                        <span>{user.email}</span>
                      </div>
                    </td>

                    <td className="py-3 px-3 text-slate-700 font-medium">{user.position}</td>

                    <td className="py-3 px-3">
                      <div className="flex items-center gap-1 text-slate-800">
                        <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate max-w-[200px]">{user.office}</span>
                      </div>
                    </td>

                    <td className="py-3 px-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                          user.role === 'SUPERADMIN'
                            ? 'bg-purple-100 text-purple-800 border border-purple-200'
                            : user.role === 'ADMIN'
                            ? 'bg-blue-100 text-blue-800 border border-blue-200'
                            : user.role === 'CLUSTER_DIRECTOR'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            : user.role === 'REGIONAL_SUPERVISOR'
                            ? 'bg-teal-100 text-teal-800 border border-teal-200'
                            : 'bg-slate-100 text-slate-700 border border-slate-200'
                        }`}
                      >
                        {(user.role as string) === 'RANK_AND_FILE' ? 'STANDARD' : user.role}
                      </span>
                    </td>

                    <td className="py-3 px-3">
                      {user.status === 'pending' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                          <Clock className="w-3 h-3 text-amber-600" />
                          Pending Approval
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ${
                            user.status === 'active'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-red-50 text-red-700 border border-red-200'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              user.status === 'active' ? 'bg-emerald-500' : 'bg-red-500'
                            }`}
                          />
                          {user.status === 'active' ? 'Active' : 'Deactivated'}
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3 text-slate-500 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span>{user.lastLogin || 'Never logged in'}</span>
                        {user.hasActiveSession && user.status === 'active' && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[9.5px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse" />
                            Online
                          </span>
                        )}
                      </div>
                      {user.lastActivity && (
                        <div className={`text-[10px] truncate max-w-[170px] ${user.status === 'pending' ? 'text-amber-700 font-medium' : 'text-slate-400'}`}>
                          {user.lastActivity}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {!isSuperadminAccount && (
                          <>
                            {confirmingUserAction?.userId === user.id ? (
                              <div className="flex items-center justify-end gap-1.5 bg-slate-100 border border-slate-300 px-2 py-1 rounded-md animate-in fade-in duration-100">
                                <span className="text-[10.5px] font-semibold text-slate-800 mr-1">
                                  {confirmingUserAction.type === 'approve'
                                    ? 'Approve & Send Email?'
                                    : confirmingUserAction.type === 'force-logout'
                                    ? 'Force Logout Session?'
                                    : confirmingUserAction.type === 'toggle'
                                    ? user.status === 'active'
                                      ? 'Deactivate?'
                                      : 'Reactivate?'
                                    : user.status === 'pending'
                                    ? 'Decline Account?'
                                    : 'Delete Account?'}
                                </span>
                                <button
                                  type="button"
                                  disabled={isProcessingUserAction}
                                  onClick={() => setConfirmingUserAction(null)}
                                  className="px-2 py-0.5 text-[10.5px] font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={isProcessingUserAction}
                                  onClick={() => {
                                    if (confirmingUserAction.type === 'approve') {
                                      handleApproveUser(user);
                                    } else if (confirmingUserAction.type === 'force-logout') {
                                      handleForceLogoutUser(user);
                                    } else if (confirmingUserAction.type === 'toggle') {
                                      handleToggleStatus(user);
                                    } else {
                                      handleDeleteUser(user);
                                    }
                                  }}
                                  className={`px-2 py-0.5 text-[10.5px] font-bold text-white rounded cursor-pointer disabled:opacity-50 ${
                                    confirmingUserAction.type === 'approve'
                                      ? 'bg-emerald-600 hover:bg-emerald-700'
                                      : confirmingUserAction.type === 'toggle' ||
                                        confirmingUserAction.type === 'force-logout'
                                      ? 'bg-amber-600 hover:bg-amber-700'
                                      : 'bg-rose-600 hover:bg-rose-700'
                                  }`}
                                >
                                  {isProcessingUserAction ? '...' : 'Confirm'}
                                </button>
                              </div>
                            ) : user.status === 'pending' ? (
                              <>
                                <button
                                  onClick={() =>
                                    setConfirmingUserAction({ userId: user.id, type: 'approve' })
                                  }
                                  className="px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-all shadow-xs flex items-center gap-1 cursor-pointer hover:scale-105"
                                  title="Approve and Activate Staff Account (with confirmation)"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Approve</span>
                                </button>
                                <button
                                  onClick={() =>
                                    setConfirmingUserAction({ userId: user.id, type: 'delete' })
                                  }
                                  title="Decline/Reject Registration"
                                  className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <>
                                {isSuperAdmin && resetPasswordUserId === user.id ? (
                                  <div className="flex items-center justify-end gap-1.5 bg-purple-50 border border-purple-200 px-2 py-1 rounded-md">
                                    <KeyRound className="w-3.5 h-3.5 text-purple-700 shrink-0" />
                                    <input
                                      type="text"
                                      value={resetPasswordInput}
                                      onChange={(e) => setResetPasswordInput(e.target.value)}
                                      placeholder="New password"
                                      className="w-28 text-[11px] font-mono bg-white border border-purple-300 rounded px-2 py-0.5 focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      disabled={isProcessingUserAction}
                                      onClick={() => handleSuperadminResetPassword(user)}
                                      className="px-2 py-0.5 text-[10.5px] font-bold text-white bg-purple-700 hover:bg-purple-800 rounded cursor-pointer"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setResetPasswordUserId(null)}
                                      className="px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600 bg-white border border-slate-300 rounded cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    {isSuperAdmin && (
                                      <button
                                        onClick={() => {
                                          setResetPasswordUserId(user.id);
                                          setResetPasswordInput('fda@2026');
                                        }}
                                        title="Change / Reset User Password (Superadmin)"
                                        className="px-2 py-1 text-[10.5px] font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded transition-colors flex items-center gap-1 cursor-pointer"
                                      >
                                        <KeyRound className="w-3 h-3" />
                                        <span>Password</span>
                                      </button>
                                    )}
                                    {user.status === 'active' && user.id !== currentUser.id && (
                                      <button
                                        onClick={() =>
                                          setConfirmingUserAction({
                                            userId: user.id,
                                            type: 'force-logout',
                                          })
                                        }
                                        title="Force Sign Out Active Session"
                                        className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded transition-colors cursor-pointer"
                                      >
                                        <LogOut className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button
                                      onClick={() =>
                                        setConfirmingUserAction({ userId: user.id, type: 'toggle' })
                                      }
                                      title={user.status === 'active' ? 'Deactivate Account' : 'Reactivate Account'}
                                      className={`p-1.5 rounded transition-colors cursor-pointer ${
                                        user.status === 'active'
                                          ? 'text-amber-600 hover:bg-amber-50'
                                          : 'text-emerald-600 hover:bg-emerald-50'
                                      }`}
                                    >
                                      {user.status === 'active' ? <Ban className="w-3.5 h-3.5" /> : <CheckCircle className="w-3.5 h-3.5" />}
                                    </button>
                                    <button
                                      onClick={() =>
                                        setConfirmingUserAction({ userId: user.id, type: 'delete' })
                                      }
                                      title="Delete Account"
                                      className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                          </>
                        )}
                        {isSuperadminAccount && (
                          <span className="text-[10px] text-purple-700 font-semibold px-2 py-0.5 bg-purple-50 rounded border border-purple-200">
                            Root Protected
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>

        {/* ADD USER SUBMODAL */}
        {isAddUserOpen && (
          <div className="fixed inset-0 z-60 bg-black/60 flex items-center justify-center p-2.5 sm:p-4">
            <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full max-h-[92dvh] overflow-y-auto p-4 sm:p-6 border border-slate-200 animate-in fade-in">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#056839]" />
                  <span>Provision New Staff Account</span>
                </h3>
                <button
                  onClick={() => setIsAddUserOpen(false)}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {formError && (
                <div className="mb-3 p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {formSuccess && (
                <div className="mb-3 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{formSuccess}</span>
                </div>
              )}

              <form onSubmit={handleCreateUser} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">First Name *</label>
                    <input
                      type="text"
                      value={newFirstName}
                      onChange={(e) => setNewFirstName(e.target.value)}
                      placeholder="e.g. Dennis"
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 focus:border-[#056839]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">M.I.</label>
                    <input
                      type="text"
                      maxLength={2}
                      value={newMiddleInitial}
                      onChange={(e) => setNewMiddleInitial(e.target.value.toUpperCase())}
                      placeholder="P."
                      className="w-full text-xs border border-slate-300 rounded px-2 py-2 sm:py-1.5 sm:text-center focus:border-[#056839]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">Last Name *</label>
                    <input
                      type="text"
                      value={newLastName}
                      onChange={(e) => setNewLastName(e.target.value)}
                      placeholder="e.g. Neri"
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 focus:border-[#056839]"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">Username *</label>
                    <input
                      type="text"
                      value={newUsername}
                      onChange={(e) => setNewUsername(e.target.value)}
                      placeholder="e.g. dneri"
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 focus:border-[#056839]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">Official FDA Email *</label>
                    <input
                      type="email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="user@fda.gov.ph"
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 sm:py-1.5 focus:border-[#056839]"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">Position *</label>
                  <select
                    value={newPosition}
                    onChange={(e) => {
                      const nextPos = e.target.value as UserPosition;
                      setNewPosition(nextPos);
                      if (
                        nextPos === 'Deputy Director General, FROO' ||
                        nextPos === 'Deputy Director General (DDG-FROO)' ||
                        nextPos === 'ODDG-FROO EA' ||
                        nextPos === 'ODDG-FROO Staff'
                      ) {
                        setNewOffice('ODDG-FROO');
                      }
                    }}
                    className="w-full text-xs border border-slate-300 rounded px-2.5 py-1.5 focus:border-[#056839]"
                  >
                    {dynamicPositions.map((p) => (
                      <option key={p.title} value={p.title}>
                        {p.title} ({p.defaultRole})
                      </option>
                    ))}
                  </select>
                </div>

                {newPosition === 'Cluster Director' ? (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">Cluster Jurisdiction *</label>
                    <select
                      value={newCluster}
                      onChange={(e) => setNewCluster(e.target.value as ClusterCode)}
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-1.5 focus:border-[#056839]"
                    >
                      {CLUSTERS_LIST.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">Offices *</label>
                    <select
                      value={newOffice}
                      onChange={(e) => setNewOffice(e.target.value)}
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-1.5 focus:border-[#056839]"
                    >
                      {dynamicOffices.map((o) => (
                        <option key={o.id} value={o.code}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">Temporary Password</label>
                  <input
                    type="text"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full text-xs font-mono border border-slate-300 rounded px-2.5 py-1.5 focus:border-[#056839]"
                    required
                  />
                </div>

                <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsAddUserOpen(false)}
                    className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded shadow-xs"
                  >
                    Save & Activate
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
