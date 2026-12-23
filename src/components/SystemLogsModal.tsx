import React, { useState, useEffect } from 'react';
import {
  X,
  ShieldCheck,
  Search,
  Filter,
  Download,
  Trash2,
  Clock,
  User,
  CheckCircle2,
  FileText,
  AlertTriangle,
  Send,
  Building,
} from 'lucide-react';
import { SystemLog, SystemActionType, UserAccount } from '../types/auth';
import { getSystemLogs, clearSystemLogs } from '../utils/authStorage';
import { api } from '../api/client';

interface SystemLogsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserAccount;
}

export const SystemLogsModal: React.FC<SystemLogsModalProps> = ({
  isOpen,
  onClose,
  currentUser,
}) => {
  const [logs, setLogs] = useState<SystemLog[]>(() => getSystemLogs());
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedAction, setSelectedAction] = useState<string>('All');
  const [isConfirmingClear, setIsConfirmingClear] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;
    api
      .getSystemLogs()
      .then((remoteLogs) => {
        if (isMounted && remoteLogs && remoteLogs.length > 0) {
          setLogs(remoteLogs);
        }
      })
      .catch(() => {
        if (isMounted) setLogs(getSystemLogs());
      });
    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleClearLogs = () => {
    if (currentUser.role !== 'SUPERADMIN') return;
    clearSystemLogs();
    setLogs([]);
    setIsConfirmingClear(false);
  };

  const handleExportCsv = () => {
    const headers = ['Log ID', 'Timestamp', 'User', 'Email', 'Office', 'Role', 'Action Type', 'Description', 'Target Entity'];
    const rows = filteredLogs.map((l) => [
      `"${l.id}"`,
      `"${l.timestamp}"`,
      `"${l.userName}"`,
      `"${l.userEmail}"`,
      `"${l.office}"`,
      `"${l.role}"`,
      `"${l.actionType}"`,
      `"${l.description.replace(/"/g, '""')}"`,
      `"${(l.targetEntityName || l.targetEntityId || '').replace(/"/g, '""')}"`,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `FROO_Audit_Logs_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
  };

  const filteredLogs = logs.filter((log) => {
    const matchesSearch =
      log.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
      log.userName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      log.userEmail.toLowerCase().includes(searchTerm.toLowerCase()) ||
      log.office.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (log.targetEntityName && log.targetEntityName.toLowerCase().includes(searchTerm.toLowerCase()));

    const matchesAction = selectedAction === 'All' || log.actionType === selectedAction;

    return matchesSearch && matchesAction;
  });

  const getActionBadgeColor = (action: SystemActionType) => {
    switch (action) {
      case 'USER_LOGIN':
      case 'USER_LOGOUT':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'TASK_CREATED':
      case 'TASK_ASSIGNED':
        return 'bg-sky-50 text-sky-700 border-sky-200';
      case 'TASK_RECEIVED':
      case 'TASK_ROUTED_BACK':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'TASK_COMPLETED':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'DISPATCH_CREATED':
        return 'bg-indigo-50 text-indigo-700 border-indigo-200';
      case 'DISPATCH_APPROVED':
        return 'bg-green-50 text-green-700 border-green-200';
      case 'DISPATCH_REJECTED':
      case 'USER_DELETED':
      case 'TASK_DELETED':
        return 'bg-red-50 text-red-700 border-red-200';
      case 'USER_REGISTERED':
      case 'USER_STATUS_CHANGED':
      case 'USER_APPROVED':
      case 'USER_UPDATED':
      case 'SYSTEM_CONFIG_UPDATED':
      case 'REGIONAL_CONFIG_UPDATED':
        return 'bg-purple-50 text-purple-700 border-purple-200';
      case 'SESSION_TIMEOUT':
      case 'SESSION_REPLACED':
        return 'bg-amber-50 text-amber-800 border-amber-300';
      case 'DOCTRACK_BULK_UPLOAD':
        return 'bg-teal-50 text-teal-800 border-teal-200';
      case 'DOCTRACK_DTN_SEARCH':
        return 'bg-cyan-50 text-cyan-800 border-cyan-200';
      default:
        return 'bg-slate-50 text-slate-700 border-slate-200';
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-0 md:p-4">
      <div className="bg-white rounded-none md:rounded-xl shadow-2xl w-full max-w-5xl h-[100dvh] md:h-[88vh] flex flex-col border-0 md:border border-slate-200 overflow-hidden text-slate-800">
        {/* Header */}
        <div className="px-4 py-3 md:px-6 md:py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 md:gap-3 min-w-0">
            <div className="w-8 h-8 md:w-9 md:h-9 rounded-lg bg-emerald-100 text-[#056839] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 md:w-5 md:h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 md:gap-2 flex-wrap">
                <h2 className="text-sm md:text-base font-bold text-slate-900 truncate">
                  Global System Audit Trail
                </h2>
                <span className="hidden sm:inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-200 text-slate-700">
                  Compliance Log
                </span>
              </div>
              <p className="hidden sm:block text-xs text-slate-500">
                Immutable operational records of regulatory tasks, dispatches, supervisor approvals, and staff activity
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
            <button
              onClick={handleExportCsv}
              className="px-2.5 md:px-3 py-2 md:py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
              title="Export CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Export CSV</span>
            </button>

            {currentUser.role === 'SUPERADMIN' && (
              isConfirmingClear ? (
                <div className="flex items-center gap-1 bg-rose-50 border border-rose-200 px-2 py-1 rounded-lg">
                  <span className="text-[11px] font-semibold text-rose-800">Purge local logs?</span>
                  <button
                    type="button"
                    onClick={() => setIsConfirmingClear(false)}
                    className="px-2 py-0.5 text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 rounded cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleClearLogs}
                    className="px-2 py-0.5 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer"
                  >
                    Confirm
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setIsConfirmingClear(true)}
                  className="px-2.5 md:px-3 py-2 md:py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 border border-red-200 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="Clear Audit"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Clear Audit</span>
                </button>
              )
            )}

            <button
              onClick={onClose}
              className="p-2 md:p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg transition-colors"
              aria-label="Close System Audit Trail"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filter bar */}
        <div className="p-3 md:p-4 border-b border-slate-200 bg-white flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 md:gap-3">
          <div className="relative flex-1 min-w-0 sm:min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search audit trail by description, user, entity, or region..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-[#056839] focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="hidden sm:flex items-center gap-1 text-xs text-slate-500">
              <Filter className="w-3.5 h-3.5" />
              <span>Action:</span>
            </div>
            <select
              value={selectedAction}
              onChange={(e) => setSelectedAction(e.target.value)}
              className="flex-1 sm:flex-none text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 sm:py-1.5 focus:outline-none focus:border-[#056839]"
            >
              <option value="All">All Actions</option>
              <option value="TASK_CREATED">Task Created</option>
              <option value="TASK_ASSIGNED">Task Assigned</option>
              <option value="TASK_RECEIVED">Task Received / Accepted</option>
              <option value="TASK_ROUTED_BACK">Task Routed Back to Creator</option>
              <option value="TASK_COMPLETED">Task Completed</option>
              <option value="DISPATCH_CREATED">Dispatch Created</option>
              <option value="DISPATCH_APPROVED">Dispatch Approved</option>
              <option value="DISPATCH_REJECTED">Dispatch Rejected</option>
              <option value="DOCTRACK_BULK_UPLOAD">FIS Doctrack Bulk Upload</option>
              <option value="DOCTRACK_DTN_SEARCH">FIS Doctrack DTN Search</option>
              <option value="USER_LOGIN">User Login</option>
              <option value="USER_LOGOUT">User Logout</option>
              <option value="SESSION_TIMEOUT">Session Idle Timeout</option>
              <option value="SESSION_REPLACED">Concurrent Session Replaced</option>
              <option value="USER_REGISTERED">User Registered</option>
              <option value="USER_APPROVED">User Approved</option>
              <option value="USER_UPDATED">User / Password Updated</option>
              <option value="USER_STATUS_CHANGED">User Status Changed</option>
              <option value="REGIONAL_CONFIG_UPDATED">Regional Configuration Updated</option>
              <option value="SYSTEM_CONFIG_UPDATED">System Configuration Updated</option>
            </select>

            <span className="text-xs text-slate-400 sm:ml-1 shrink-0">
              {filteredLogs.length} events
            </span>
          </div>
        </div>

        {/* Logs Table */}
        <div className="flex-1 overflow-auto divide-y divide-slate-100">
          {filteredLogs.length === 0 ? (
            <div className="py-16 text-center text-slate-400 px-4">
              <Clock className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm font-semibold">No audit logs found</p>
              <p className="text-xs">Adjust your search terms or filter selection.</p>
            </div>
          ) : (
            filteredLogs.map((log) => (
              <div key={log.id} className="p-3.5 md:p-4 hover:bg-slate-50 transition-colors flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 sm:gap-4">
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 md:gap-2 flex-wrap">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getActionBadgeColor(
                        log.actionType
                      )}`}
                    >
                      {log.actionType.replace(/_/g, ' ')}
                    </span>
                    <span className="text-xs font-semibold text-slate-900">{log.userName}</span>
                    <span className="text-[11px] text-slate-400 font-mono break-all">({log.userEmail})</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 border border-slate-200">
                      {log.office}
                    </span>
                  </div>

                  <p className="text-xs text-slate-700 leading-relaxed font-normal break-words">
                    {log.description}
                  </p>

                  {log.targetEntityName && (
                    <div className="text-[11px] text-emerald-700 font-medium flex items-center gap-1 mt-0.5">
                      <FileText className="w-3 h-3 text-emerald-600 shrink-0" />
                      <span className="truncate">Target: {log.targetEntityName}</span>
                    </div>
                  )}
                </div>

                <div className="text-left sm:text-right text-[11px] text-slate-400 shrink-0 font-mono">
                  {log.timestamp}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
