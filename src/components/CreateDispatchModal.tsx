import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Plus,
  Trash2,
  Calendar,
  FileText,
  ShieldCheck,
  RotateCcw,
  CheckCircle,
} from 'lucide-react';
import { Task, DispatchSlip, DispatchStatus } from '../types/task';
import { UserAccount } from '../types/auth';
import { generateDispatchControlNumber } from '../utils/dispatchNumber';
import { getStoredTasks } from '../utils/storage';
import {
  useRegionalConfig,
  formatVehicleDispatchLabel,
  getRegionSortIndex,
} from '../utils/regionalConfigStorage';
import { getStoredUsers } from '../utils/authStorage';
import { doesRegionMatch, resolveUserClusterCode } from '../utils/taskAuthorization';
import { getClusterForRegion } from '../data/clusters';

interface CreateDispatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveDispatch: (slip: DispatchSlip) => void;
  task: Task;
  existingSlip?: DispatchSlip | null;
  allTasks?: Task[];
  allStaffUsers?: UserAccount[];
  currentUser?: UserAccount | null;
}

function formatStaffOfficialName(user: UserAccount): string {
  const first = (user.firstName || '').trim();
  const miRaw = (user.middleInitial || '').trim();
  const mi = miRaw ? (miRaw.endsWith('.') ? miRaw : `${miRaw}.`) : '';
  const last = (user.lastName || '').trim();
  return [first, mi, last].filter(Boolean).join(' ');
}

interface TargetDateRange {
  startDate: string;
  endDate: string;
}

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

function toIsoDateString(dateObj: Date): string {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseIsoParts(iso: string): { year: number; monthIdx: number; day: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { year: y, monthIdx: m - 1, day: d };
}

function parseTargetDateToRange(raw?: string, fallbackIso?: string): TargetDateRange {
  const defaultIso =
    fallbackIso && /^\d{4}-\d{2}-\d{2}$/.test(fallbackIso)
      ? fallbackIso
      : toIsoDateString(new Date());

  if (!raw || !raw.trim()) {
    return { startDate: defaultIso, endDate: '' };
  }

  const trimmed = raw.trim();

  // Direct ISO date YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { startDate: trimmed, endDate: '' };
  }

  // Pattern like "10-13 March 2026" or "6 March 2026"
  const rangeSameMonthMatch = trimmed.match(/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s+([A-Za-z]+)\s+(\d{4})$/);
  if (rangeSameMonthMatch) {
    const day1 = Number(rangeSameMonthMatch[1]);
    const day2 = rangeSameMonthMatch[2] ? Number(rangeSameMonthMatch[2]) : null;
    const monthName = rangeSameMonthMatch[3].toLowerCase();
    const year = Number(rangeSameMonthMatch[4]);
    const mIdx = MONTH_NAMES.findIndex((m) => m.toLowerCase() === monthName);
    if (mIdx >= 0) {
      const mStr = String(mIdx + 1).padStart(2, '0');
      const startIso = `${year}-${mStr}-${String(day1).padStart(2, '0')}`;
      const endIso = day2 ? `${year}-${mStr}-${String(day2).padStart(2, '0')}` : '';
      return { startDate: startIso, endDate: endIso };
    }
  }

  // Fallback native Date parse (e.g. "October 27, 2026")
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    return { startDate: toIsoDateString(parsed), endDate: '' };
  }

  return { startDate: defaultIso, endDate: '' };
}

export function formatSingleTargetDateRange(range: TargetDateRange): string {
  const start = parseIsoParts(range.startDate);
  if (!start) return '';

  const end = range.endDate ? parseIsoParts(range.endDate) : null;
  if (!end || range.endDate === range.startDate || range.endDate < range.startDate) {
    return `${start.day} ${MONTH_NAMES[start.monthIdx]} ${start.year}`;
  }

  if (start.year === end.year && start.monthIdx === end.monthIdx) {
    return `${start.day}-${end.day} ${MONTH_NAMES[start.monthIdx]} ${start.year}`;
  }

  if (start.year === end.year) {
    return `${start.day} ${MONTH_NAMES[start.monthIdx]} - ${end.day} ${MONTH_NAMES[end.monthIdx]} ${start.year}`;
  }

  return `${start.day} ${MONTH_NAMES[start.monthIdx]} ${start.year} - ${end.day} ${MONTH_NAMES[end.monthIdx]} ${end.year}`;
}

export function formatConsolidatedDispatchDates(ranges: TargetDateRange[]): string {
  const valid = ranges
    .filter((r) => Boolean(parseIsoParts(r.startDate)))
    .map((r) => ({
      startDate: r.startDate,
      endDate: r.endDate && r.endDate >= r.startDate ? r.endDate : r.startDate,
    }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));

  if (valid.length === 0) return '';

  // Deduplicate identical date ranges
  const unique: Array<{ startDate: string; endDate: string }> = [];
  for (const item of valid) {
    if (!unique.some((u) => u.startDate === item.startDate && u.endDate === item.endDate)) {
      unique.push(item);
    }
  }

  // Group by Month + Year when start and end fall in the same month & year
  const groups: Array<{ monthYear: string | null; tokens: string[] }> = [];

  for (const item of unique) {
    const s = parseIsoParts(item.startDate)!;
    const e = parseIsoParts(item.endDate)!;

    if (s.year === e.year && s.monthIdx === e.monthIdx) {
      const monthYear = `${MONTH_NAMES[s.monthIdx]} ${s.year}`;
      const token = s.day === e.day ? `${s.day}` : `${s.day}-${e.day}`;
      const lastGroup = groups[groups.length - 1];
      if (lastGroup && lastGroup.monthYear === monthYear) {
        if (!lastGroup.tokens.includes(token)) {
          lastGroup.tokens.push(token);
        }
      } else {
        groups.push({ monthYear, tokens: [token] });
      }
    } else {
      groups.push({
        monthYear: null,
        tokens: [formatSingleTargetDateRange({ startDate: item.startDate, endDate: item.endDate })],
      });
    }
  }

  const formattedGroups = groups.map((g) => {
    if (!g.monthYear) {
      return g.tokens[0];
    }
    const t = g.tokens;
    let joinedDays = '';
    if (t.length === 1) {
      joinedDays = t[0];
    } else if (t.length === 2) {
      joinedDays = `${t[0]} & ${t[1]}`;
    } else {
      joinedDays = `${t.slice(0, -1).join(', ')}, & ${t[t.length - 1]}`;
    }
    return `${joinedDays} ${g.monthYear}`;
  });

  if (formattedGroups.length === 1) return formattedGroups[0];
  if (formattedGroups.length === 2) return `${formattedGroups[0]} & ${formattedGroups[1]}`;
  return `${formattedGroups.slice(0, -1).join('; ')}; & ${formattedGroups[formattedGroups.length - 1]}`;
}

export const CreateDispatchModal: React.FC<CreateDispatchModalProps> = ({
  isOpen,
  onClose,
  onSaveDispatch,
  task,
  existingSlip,
  allTasks = [],
  allStaffUsers,
  currentUser,
}) => {
  const taskRegistry = allTasks && allTasks.length > 0 ? allTasks : getStoredTasks();
  const staffRegistry = useMemo(
    () => (allStaffUsers && allStaffUsers.length > 0 ? allStaffUsers : getStoredUsers()),
    [allStaffUsers]
  );
  const defaultTaskIsoDate =
    task.scheduledDate && /^\d{4}-\d{2}-\d{2}$/.test(task.scheduledDate)
      ? task.scheduledDate
      : task.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(task.dueDate)
      ? task.dueDate
      : toIsoDateString(new Date());

  const [establishments, setEstablishments] = useState<string[]>(
    existingSlip?.establishments && existingSlip.establishments.length > 0
      ? existingSlip.establishments
      : [
          task.taskTitle.replace(/^(Conduct inspection of|Investigate|Monitor|Audit)\s*/i, '').toUpperCase(),
        ]
  );

  const [locations, setLocations] = useState<string[]>(
    existingSlip?.locations && existingSlip.locations.length > 0
      ? existingSlip.locations
      : [task.location || `${task.region} Regional Jurisdiction`]
  );

  const [targetDateRanges, setTargetDateRanges] = useState<TargetDateRange[]>(() => {
    const count =
      existingSlip?.establishments && existingSlip.establishments.length > 0
        ? existingSlip.establishments.length
        : 1;
    return Array.from({ length: count }, (_, idx) =>
      parseTargetDateToRange(
        existingSlip?.targetDates?.[idx] || existingSlip?.dispatchDate,
        defaultTaskIsoDate
      )
    );
  });

  const consolidatedDispatchDate = useMemo(() => {
    const formatted = formatConsolidatedDispatchDates(targetDateRanges);
    return formatted || existingSlip?.dispatchDate || formatSingleTargetDateRange({ startDate: defaultTaskIsoDate, endDate: '' });
  }, [targetDateRanges, existingSlip, defaultTaskIsoDate]);

  // Compute auto-generated sequence control number based on region, year, and dispatches so far
  const initialAutoCtrl = generateDispatchControlNumber(task.region, consolidatedDispatchDate, taskRegistry);
  const [ctrlNo, setCtrlNo] = useState(
    existingSlip?.ctrlNo || initialAutoCtrl.ctrlNo
  );
  const [ctrlMeta, setCtrlMeta] = useState(initialAutoCtrl);

  const [purposes, setPurposes] = useState(
    existingSlip?.purposes || {
      inspection: task.category.toLowerCase().includes('inspect'),
      postMarketSurveillance: task.category.toLowerCase().includes('surveillance') || task.category.toLowerCase().includes('post-market'),
      attendanceToMeeting: task.category.toLowerCase().includes('meeting'),
      investigation: task.category.toLowerCase().includes('investig'),
      witnessForDestruction: false,
    }
  );

  const hasInitialOthers = Boolean(
    existingSlip?.othersPurpose &&
      existingSlip.othersPurpose.trim() !== '' &&
      existingSlip.othersPurpose.trim().toUpperCase() !== 'N/A'
  );
  const [isOthersChecked, setIsOthersChecked] = useState<boolean>(hasInitialOthers);
  const [othersPurpose, setOthersPurpose] = useState(
    hasInitialOthers ? existingSlip!.othersPurpose : 'N/A'
  );
  const [regionalConfig] = useRegionalConfig();

  // Resolve the cluster for the task's region (or current user's office) so staff can select any driver/vehicle within their Cluster
  const activeCluster = useMemo(() => {
    return (
      getClusterForRegion(task.region) ||
      (currentUser?.office ? getClusterForRegion(currentUser.office) : undefined)
    );
  }, [task.region, currentUser?.office]);

  const clusterRegions = useMemo(() => {
    return activeCluster ? activeCluster.regions : [];
  }, [activeCluster]);

  // Filter active drivers registered within the task's Cluster (or matching the task's region / user's office)
  const regionDrivers = useMemo(() => {
    return regionalConfig.drivers
      .filter((d) => {
        if (d.status !== 'Active') return false;
        if (doesRegionMatch(task.region, d.region)) return true;
        if (currentUser?.office && doesRegionMatch(currentUser.office, d.region)) return true;
        if (clusterRegions.some((cr) => doesRegionMatch(cr, d.region))) return true;
        return false;
      })
      .sort((a, b) => {
        const regDiff = getRegionSortIndex(a.region) - getRegionSortIndex(b.region);
        if (regDiff !== 0) return regDiff;
        return a.name.localeCompare(b.name);
      });
  }, [regionalConfig.drivers, task.region, currentUser?.office, clusterRegions]);

  // Filter active vehicles registered within the task's Cluster (or matching the task's region / user's office)
  const regionVehicles = useMemo(() => {
    return regionalConfig.vehicles
      .filter((v) => {
        if (v.status !== 'Active') return false;
        if (doesRegionMatch(task.region, v.region)) return true;
        if (currentUser?.office && doesRegionMatch(currentUser.office, v.region)) return true;
        if (clusterRegions.some((cr) => doesRegionMatch(cr, v.region))) return true;
        return false;
      })
      .sort((a, b) => {
        const regDiff = getRegionSortIndex(a.region) - getRegionSortIndex(b.region);
        if (regDiff !== 0) return regDiff;
        return `${a.model} ${a.plateNumber}`.localeCompare(`${b.model} ${b.plateNumber}`);
      });
  }, [regionalConfig.vehicles, task.region, currentUser?.office, clusterRegions]);

  const defaultDriverOption = useMemo(() => {
    if (existingSlip?.driver) return existingSlip.driver;
    const exactRegionDriver = regionDrivers.find((d) => doesRegionMatch(task.region, d.region));
    if (exactRegionDriver) return exactRegionDriver.name;
    if (regionDrivers.length > 0) return regionDrivers[0].name;
    return 'N/A (COMMUTE)';
  }, [existingSlip?.driver, regionDrivers, task.region]);

  const defaultVehicleOption = useMemo(() => {
    if (existingSlip?.vehiclePlateNumber) return existingSlip.vehiclePlateNumber;
    const exactRegionVehicle = regionVehicles.find((v) => doesRegionMatch(task.region, v.region));
    if (exactRegionVehicle) return formatVehicleDispatchLabel(exactRegionVehicle);
    if (regionVehicles.length > 0) return formatVehicleDispatchLabel(regionVehicles[0]);
    return 'N/A (COMMUTE)';
  }, [existingSlip?.vehiclePlateNumber, regionVehicles, task.region]);

  const [timeOfArrival, setTimeOfArrival] = useState(existingSlip?.timeOfArrival || '');
  const [teamLeader, setTeamLeader] = useState(existingSlip?.teamLeader || task.assignedTo.toUpperCase());
  const [teamMembers, setTeamMembers] = useState(existingSlip?.teamMembers || 'NONE');
  const [driver, setDriver] = useState(defaultDriverOption);
  const [vehiclePlateNumber, setVehiclePlateNumber] = useState(defaultVehicleOption);

  // Normalize legacy status strings to the new official status labels
  const normalizePendingStatus = (rawStatus?: DispatchStatus): DispatchStatus => {
    if (rawStatus === 'Pending REU Approval') return 'Pending REU Approval';
    if (
      rawStatus === 'Pending ODDG FROO Approval' ||
      rawStatus === 'Pending ODDG Approval'
    ) {
      return 'Pending ODDG FROO Approval';
    }
    if (
      rawStatus === 'Pending RFO Approval' ||
      rawStatus === 'Pending Regional Supervisor Approval'
    ) {
      return 'Pending RFO Approval';
    }
    return 'Pending RFO Approval';
  };

  // Status computation based on user role and hierarchy
  const determineInitialStatus = (): DispatchStatus => {
    if (existingSlip?.status) {
      return normalizePendingStatus(existingSlip.status);
    }
    if (!currentUser) return 'Pending RFO Approval';
    if (
      currentUser.role === 'CLUSTER_DIRECTOR' ||
      currentUser.role === 'REGIONAL_SUPERVISOR' ||
      currentUser.role === 'ADMIN' ||
      currentUser.role === 'SUPERADMIN'
    ) {
      return 'Pending ODDG FROO Approval';
    }
    return 'Pending RFO Approval';
  };

  // Auto-resolve Recommended By and Approved By names & positions from registered staff accounts
  const getSignatoryDefaultsForStatus = (targetStatus: DispatchStatus) => {
    const activeAccounts = staffRegistry.filter((u) => u.status !== 'deactivated');
    const signaturesList = regionalConfig.signatures || [];
    const cluster = getClusterForRegion(task.region) || activeCluster;

    // Resolve Cluster Director covering task.region
    const resolveClusterDirector = () => {
      const cdUser = activeAccounts.find((u) => {
        const isCd =
          u.position.trim().toLowerCase() === 'cluster director' ||
          u.role === 'CLUSTER_DIRECTOR';
        if (!isCd) return false;
        if (cluster && resolveUserClusterCode(u) === cluster.code) return true;
        if (doesRegionMatch(u.office, task.region)) return true;
        if (cluster && cluster.regions.some((r) => doesRegionMatch(u.office, r))) return true;
        return false;
      });
      if (cdUser) {
        return {
          name: formatStaffOfficialName(cdUser),
          title: cluster
            ? `${cdUser.position}, ${cluster.name}`
            : `${cdUser.position}, ${cdUser.office}`,
        };
      }

      const cdSig = signaturesList.find(
        (s) =>
          s.position.trim().toLowerCase() === 'cluster director' &&
          ((cluster &&
            (s.office.toLowerCase().includes(cluster.name.toLowerCase()) ||
              cluster.regions.some((r) => doesRegionMatch(s.office, r)))) ||
            doesRegionMatch(s.office, task.region))
      );
      if (cdSig) {
        return {
          name: cdSig.officerName,
          title: cluster ? `Cluster Director, ${cluster.name}` : `${cdSig.position}, ${cdSig.office}`,
        };
      }

      return {
        name: '',
        title: cluster ? `Cluster Director, ${cluster.name}` : 'Cluster Director',
      };
    };

    if (
      targetStatus === 'Pending ODDG FROO Approval' ||
      targetStatus === 'Pending ODDG Approval'
    ) {
      const eaUser = activeAccounts.find(
        (u) => u.position.trim().toLowerCase() === 'oddg froo ea'
      );
      const eaSig = signaturesList.find(
        (s) => s.position.trim().toLowerCase() === 'oddg froo ea'
      );

      const ddgUser = activeAccounts.find(
        (u) =>
          u.position.trim().toLowerCase() === 'deputy director general (ddg-froo)' ||
          u.position.trim().toLowerCase().includes('ddg-froo')
      );
      const ddgSig = signaturesList.find(
        (s) =>
          s.position.trim().toLowerCase() === 'deputy director general (ddg-froo)' ||
          s.position.trim().toLowerCase().includes('ddg-froo')
      );

      return {
        recommendedByName: eaUser
          ? formatStaffOfficialName(eaUser)
          : eaSig
          ? eaSig.officerName
          : 'JON JOSEPH H. MEDRANO',
        recommendedByTitle: eaUser
          ? `${eaUser.position}, ${eaUser.office || 'ODDG-FROO'}`
          : eaSig
          ? `${eaSig.position}, ${eaSig.office || 'ODDG-FROO'}`
          : 'Executive Assistant III, ODDG-FROO',
        approvedByName: ddgUser
          ? formatStaffOfficialName(ddgUser)
          : ddgSig
          ? ddgSig.officerName
          : 'ATTY. FRANKLIN ANTHONY M. TABAQUIN, IV',
        approvedByTitle: ddgUser
          ? `${ddgUser.position}, ${ddgUser.office || 'ODDG-FROO'}`
          : 'Deputy Director General - Field Regulatory Operations Office',
      };
    }

    if (targetStatus === 'Pending REU Approval') {
      const reuUser =
        activeAccounts.find(
          (u) =>
            u.position.trim().toLowerCase() === 'reu - area supervisor' &&
            doesRegionMatch(u.office, task.region)
        ) ||
        activeAccounts.find(
          (u) =>
            u.position.trim().toLowerCase() === 'reu - area supervisor' &&
            cluster &&
            cluster.regions.some((r) => doesRegionMatch(u.office, r))
        );

      const reuSig = signaturesList.find(
        (s) =>
          s.position.trim().toLowerCase() === 'reu - area supervisor' &&
          (doesRegionMatch(s.office, task.region) ||
            (cluster && cluster.regions.some((r) => doesRegionMatch(s.office, r))))
      );

      const cdInfo = resolveClusterDirector();

      return {
        recommendedByName: reuUser
          ? formatStaffOfficialName(reuUser)
          : reuSig
          ? reuSig.officerName
          : '',
        recommendedByTitle: reuUser
          ? `${reuUser.position}, ${reuUser.office || task.region}`
          : reuSig
          ? `${reuSig.position}, ${reuSig.office || task.region}`
          : `REU - Area Supervisor, ${task.region}`,
        approvedByName: cdInfo.name,
        approvedByTitle: cdInfo.title,
      };
    }

    // Default: Pending RFO Approval (Recommended by Regional Supervisor of task.region, Approved by Cluster Director covering task.region)
    const rsUser = activeAccounts.find(
      (u) =>
        (u.position.trim().toLowerCase() === 'regional supervisor' ||
          (u.role === 'REGIONAL_SUPERVISOR' &&
            u.position.trim().toLowerCase() !== 'reu - area supervisor')) &&
        doesRegionMatch(u.office, task.region)
    );

    const rsSig = signaturesList.find(
      (s) =>
        s.position.trim().toLowerCase() === 'regional supervisor' &&
        doesRegionMatch(s.office, task.region)
    );

    const cdInfo = resolveClusterDirector();

    return {
      recommendedByName: rsUser
        ? formatStaffOfficialName(rsUser)
        : rsSig
        ? rsSig.officerName
        : '',
      recommendedByTitle: rsUser
        ? `${rsUser.position}, ${rsUser.office || task.region}`
        : rsSig
        ? `${rsSig.position}, ${rsSig.office || task.region}`
        : `Regional Supervisor, ${task.region}`,
      approvedByName: cdInfo.name,
      approvedByTitle: cdInfo.title,
    };
  };

  const initialStatus = determineInitialStatus();
  const initialSignatories = getSignatoryDefaultsForStatus(initialStatus);

  const [status, setStatus] = useState<DispatchStatus>(initialStatus);
  const [recommendedByName, setRecommendedByName] = useState(
    existingSlip?.recommendedBy?.name || initialSignatories.recommendedByName
  );
  const [recommendedByTitle, setRecommendedByTitle] = useState(
    existingSlip?.recommendedBy?.title || initialSignatories.recommendedByTitle
  );
  const [approvedByName, setApprovedByName] = useState(
    existingSlip?.approvedBy?.name || initialSignatories.approvedByName
  );
  const [approvedByTitle, setApprovedByTitle] = useState(
    existingSlip?.approvedBy?.title || initialSignatories.approvedByTitle
  );

  const handleStatusChange = (nextStatus: DispatchStatus) => {
    setStatus(nextStatus);
    const defaults = getSignatoryDefaultsForStatus(nextStatus);
    setRecommendedByName(defaults.recommendedByName);
    setRecommendedByTitle(defaults.recommendedByTitle);
    setApprovedByName(defaults.approvedByName);
    setApprovedByTitle(defaults.approvedByTitle);
  };

  const handleRegenerateCtrlNo = () => {
    const fresh = generateDispatchControlNumber(task.region, consolidatedDispatchDate, taskRegistry);
    setCtrlNo(fresh.ctrlNo);
    setCtrlMeta(fresh);
  };

  useEffect(() => {
    if (existingSlip) {
      setCtrlNo(existingSlip.ctrlNo);
      setEstablishments(existingSlip.establishments);
      setLocations(existingSlip.locations);
      const count = Math.max(existingSlip.establishments?.length || 1, 1);
      setTargetDateRanges(
        Array.from({ length: count }, (_, idx) =>
          parseTargetDateToRange(
            existingSlip.targetDates?.[idx] || existingSlip.dispatchDate,
            defaultTaskIsoDate
          )
        )
      );
      setPurposes(existingSlip.purposes);
      const hasCustomOthers = Boolean(
        existingSlip.othersPurpose &&
          existingSlip.othersPurpose.trim() !== '' &&
          existingSlip.othersPurpose.trim().toUpperCase() !== 'N/A'
      );
      setIsOthersChecked(hasCustomOthers);
      setOthersPurpose(hasCustomOthers ? existingSlip.othersPurpose : 'N/A');
      setTimeOfArrival(existingSlip.timeOfArrival || '');
      setTeamLeader(existingSlip.teamLeader);
      setTeamMembers(existingSlip.teamMembers || 'NONE');
      setDriver(existingSlip.driver || '');
      setVehiclePlateNumber(existingSlip.vehiclePlateNumber || '');
      const resolvedStatus = normalizePendingStatus(existingSlip.status);
      const fallbackSignatories = getSignatoryDefaultsForStatus(resolvedStatus);
      setStatus(resolvedStatus);
      setRecommendedByName(existingSlip.recommendedBy.name || fallbackSignatories.recommendedByName);
      setRecommendedByTitle(existingSlip.recommendedBy.title || fallbackSignatories.recommendedByTitle);
      setApprovedByName(existingSlip.approvedBy.name || fallbackSignatories.approvedByName);
      setApprovedByTitle(existingSlip.approvedBy.title || fallbackSignatories.approvedByTitle);
    } else if (isOpen) {
      const defStatus = determineInitialStatus();
      const defSignatories = getSignatoryDefaultsForStatus(defStatus);
      setStatus(defStatus);
      setRecommendedByName(defSignatories.recommendedByName);
      setRecommendedByTitle(defSignatories.recommendedByTitle);
      setApprovedByName(defSignatories.approvedByName);
      setApprovedByTitle(defSignatories.approvedByTitle);
    }
  }, [existingSlip, isOpen, staffRegistry]);

  if (!isOpen) return null;

  const handleAddEstablishment = () => {
    const lastRange = targetDateRanges[targetDateRanges.length - 1] || {
      startDate: defaultTaskIsoDate,
      endDate: '',
    };
    setEstablishments([...establishments, '']);
    setLocations([...locations, '']);
    setTargetDateRanges([...targetDateRanges, { startDate: lastRange.startDate, endDate: '' }]);
  };

  const handleRemoveEstablishment = (index: number) => {
    if (establishments.length <= 1) return;
    setEstablishments(establishments.filter((_, i) => i !== index));
    setLocations(locations.filter((_, i) => i !== index));
    setTargetDateRanges(targetDateRanges.filter((_, i) => i !== index));
  };

  const handleEstablishmentChange = (index: number, val: string) => {
    const updated = [...establishments];
    updated[index] = val;
    setEstablishments(updated);
  };

  const handleLocationChange = (index: number, val: string) => {
    const updated = [...locations];
    updated[index] = val;
    setLocations(updated);
  };

  const handleTargetStartDateChange = (index: number, startDate: string) => {
    const updated = [...targetDateRanges];
    const current = updated[index] || { startDate: defaultTaskIsoDate, endDate: '' };
    const nextEndDate = current.endDate && current.endDate < startDate ? '' : current.endDate;
    updated[index] = { startDate, endDate: nextEndDate };
    setTargetDateRanges(updated);
  };

  const handleTargetEndDateChange = (index: number, endDate: string) => {
    const updated = [...targetDateRanges];
    const current = updated[index] || { startDate: defaultTaskIsoDate, endDate: '' };
    updated[index] = { ...current, endDate };
    setTargetDateRanges(updated);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const cleanedEst = establishments.map((est) => est.trim()).filter(Boolean);
    const cleanedLoc = locations.map((loc) => loc.trim()).filter(Boolean);
    const formattedTargetDates = targetDateRanges.map((range) =>
      formatSingleTargetDateRange(range) || consolidatedDispatchDate
    );

    const resolvedOthersPurpose =
      isOthersChecked && othersPurpose.trim() && othersPurpose.trim().toUpperCase() !== 'N/A'
        ? othersPurpose.trim()
        : 'N/A';

    const slip: DispatchSlip = {
      id: existingSlip?.id || `disp-${Date.now()}`,
      taskId: task.id,
      ctrlNo: ctrlNo.trim(),
      dispatchDate: consolidatedDispatchDate,
      establishments: cleanedEst.length > 0 ? cleanedEst : ['FOOD AND DRUG ESTABLISHMENT'],
      locations: cleanedLoc.length > 0 ? cleanedLoc : [task.region],
      targetDates: formattedTargetDates,
      purposes,
      othersPurpose: resolvedOthersPurpose,
      timeOfArrival: timeOfArrival.trim(),
      teamLeader: teamLeader.trim(),
      teamMembers: teamMembers.trim(),
      driver: driver.trim(),
      vehiclePlateNumber: vehiclePlateNumber.trim(),
      recommendedBy: {
        name: recommendedByName.trim(),
        title: recommendedByTitle.trim(),
        signatureDataUrl: existingSlip?.recommendedBy?.signatureDataUrl,
        signedBy: existingSlip?.recommendedBy?.signedBy,
        signedAt: existingSlip?.recommendedBy?.signedAt,
      },
      approvedBy: {
        name: approvedByName.trim(),
        title: approvedByTitle.trim(),
        signatureDataUrl: existingSlip?.approvedBy?.signatureDataUrl,
        signedBy:
          existingSlip?.approvedBy?.signedBy ||
          (status === 'Approved' ? (currentUser ? currentUser.email : 'ODDG-FROO') : undefined),
        signedAt: existingSlip?.approvedBy?.signedAt,
      },
      status,
      createdAt: existingSlip?.createdAt || new Date().toISOString().split('T')[0],
      createdBy: currentUser ? `${currentUser.firstName} ${currentUser.lastName}` : undefined,
      createdByUserEmail: currentUser?.email,
      createdByUserRole: currentUser?.role,
    };

    onSaveDispatch(slip);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[95dvh] sm:max-h-[92vh]">
        {/* Header */}
        <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-slate-200 bg-[#056839] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <span className="text-[10.5px] sm:text-[11px] font-bold text-emerald-200 uppercase tracking-wider block">
              FDA Official Order
            </span>
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-300 shrink-0" />
              <span className="truncate">{existingSlip ? 'Edit Dispatch Slip' : 'Create Dispatch Slip'}</span>
            </h3>
            <p className="text-[11px] sm:text-xs text-emerald-100 mt-0.5 truncate">
              Task: {task.taskTitle} ({task.region})
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-emerald-100 hover:text-white p-2 sm:p-1 rounded-md hover:bg-white/10 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 overflow-y-auto space-y-5 text-xs text-slate-700 pb-safe">
          {/* Header Info Banner */}
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#056839] shrink-0 mt-0.5" />
            <div className="text-[11.5px] text-emerald-950 leading-snug">
              Official FROO Dispatch Slip format. Control numbers are auto-generated based on the dispatch region, calendar year, and sequential mission count.
              <span className="block mt-1 font-semibold text-emerald-800">
                • Pending RFO / REU Approval auto-populates the Regional or REU Supervisor (Recommended by) and Cluster Director (Approved by).
                <br />• Pending ODDG FROO Approval auto-populates ODDG FROO EA (Recommended by) and DDG-FROO (Approved by).
              </span>
            </div>
          </div>

          {/* Row 1: Auto-Generated Control Number & Combined Schedule Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  CTRL No. (Auto-Generated)
                </label>
                <button
                  type="button"
                  onClick={handleRegenerateCtrlNo}
                  className="text-[11px] text-[#056839] hover:underline flex items-center gap-1 font-medium"
                  title="Recalculate next sequential number"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Refresh No.</span>
                </button>
              </div>
              <div className="relative">
                <input
                  type="text"
                  required
                  value={ctrlNo}
                  onChange={(e) => setCtrlNo(e.target.value.toUpperCase())}
                  className="w-full font-mono tabular-nums font-bold text-xs bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-[#056839] focus:outline-none focus:border-[#056839] focus:bg-white"
                />
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block">
                Sequence: Region prefix {ctrlMeta.prefix} · Year {ctrlMeta.year} · Mission #{ctrlMeta.sequenceNumber}
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Combined Dispatch Schedule (Auto-Formatted)
              </label>
              <div className="relative">
                <input
                  type="text"
                  readOnly
                  value={consolidatedDispatchDate}
                  className="w-full text-xs font-semibold tabular-nums bg-emerald-50/60 border border-emerald-200 rounded-lg px-3 py-2 text-emerald-950 focus:outline-none"
                />
                <Calendar className="w-4 h-4 text-[#056839] absolute right-3 top-2.5 pointer-events-none" />
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block">
                Automatically combined from the Targeted Date(s) below
              </span>
            </div>
          </div>

          {/* Establishments, Locations & Per-Target Dates List */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-slate-800">
                Target Establishments, Locations & Targeted Dates
              </label>
              <button
                type="button"
                onClick={handleAddEstablishment}
                className="text-xs text-[#056839] font-medium hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Another Target</span>
              </button>
            </div>

            <div className="space-y-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
              {establishments.map((est, index) => {
                const currentRange = targetDateRanges[index] || {
                  startDate: defaultTaskIsoDate,
                  endDate: '',
                };
                const formattedTargetPreview = formatSingleTargetDateRange(currentRange);

                return (
                  <div key={index} className="bg-white p-3.5 rounded-lg border border-slate-200 space-y-2.5 relative">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold text-[#056839]">
                          Target #{index + 1}
                        </span>
                        {formattedTargetPreview && (
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            · {formattedTargetPreview}
                          </span>
                        )}
                      </div>
                      {establishments.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveEstablishment(index)}
                          className="text-slate-400 hover:text-rose-600 transition"
                          title="Remove Target"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Establishment Name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={est}
                        onChange={(e) => handleEstablishmentChange(index, e.target.value)}
                        placeholder="Establishment / Facility Name (e.g. CAREPHAR PHARMA)"
                        className="w-full text-xs font-semibold uppercase border border-slate-300 rounded px-2.5 py-1.5 focus:outline-none focus:border-[#056839]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Specific Complete Address / Location <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={locations[index] || ''}
                        onChange={(e) => handleLocationChange(index, e.target.value)}
                        placeholder="Specific Complete Address / Location"
                        className="w-full text-xs border border-slate-300 rounded px-2.5 py-1.5 focus:outline-none focus:border-[#056839]"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Targeted Date (Start Date) <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="date"
                          required
                          value={currentRange.startDate}
                          onChange={(e) => handleTargetStartDateChange(index, e.target.value)}
                          className="w-full text-xs tabular-nums border border-slate-300 rounded px-2.5 py-1.5 focus:outline-none focus:border-[#056839]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          End Date <span className="text-slate-400 font-normal">(Optional if multi-day)</span>
                        </label>
                        <input
                          type="date"
                          min={currentRange.startDate}
                          value={currentRange.endDate}
                          onChange={(e) => handleTargetEndDateChange(index, e.target.value)}
                          className="w-full text-xs tabular-nums border border-slate-300 rounded px-2.5 py-1.5 focus:outline-none focus:border-[#056839]"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Purposes */}
          <div>
            <label className="block text-xs font-semibold text-slate-800 mb-1.5">
              Purpose of Dispatch (Check applicable)
            </label>
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <label className="flex items-center gap-2 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={purposes.inspection}
                    onChange={(e) => setPurposes({ ...purposes, inspection: e.target.checked })}
                    className="rounded text-[#056839] focus:ring-[#056839]"
                  />
                  <span>Inspection</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={purposes.postMarketSurveillance}
                    onChange={(e) => setPurposes({ ...purposes, postMarketSurveillance: e.target.checked })}
                    className="rounded text-[#056839] focus:ring-[#056839]"
                  />
                  <span>Post Market Surveillance</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={purposes.investigation}
                    onChange={(e) => setPurposes({ ...purposes, investigation: e.target.checked })}
                    className="rounded text-[#056839] focus:ring-[#056839]"
                  />
                  <span>Investigation</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={purposes.witnessForDestruction}
                    onChange={(e) => setPurposes({ ...purposes, witnessForDestruction: e.target.checked })}
                    className="rounded text-[#056839] focus:ring-[#056839]"
                  />
                  <span>Witness for Destruction</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={purposes.attendanceToMeeting}
                    onChange={(e) => setPurposes({ ...purposes, attendanceToMeeting: e.target.checked })}
                    className="rounded text-[#056839] focus:ring-[#056839]"
                  />
                  <span>Attendance to Meeting</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={isOthersChecked}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setIsOthersChecked(checked);
                      if (!checked) {
                        setOthersPurpose('N/A');
                      } else if (othersPurpose === 'N/A') {
                        setOthersPurpose('');
                      }
                    }}
                    className="rounded text-[#056839] focus:ring-[#056839]"
                  />
                  <span>Others</span>
                </label>
              </div>

              {isOthersChecked && (
                <div className="pt-2 border-t border-slate-200/80 animate-in fade-in duration-150">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Specify Other Purpose of Dispatch <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required={isOthersChecked}
                    value={othersPurpose === 'N/A' ? '' : othersPurpose}
                    onChange={(e) => setOthersPurpose(e.target.value)}
                    placeholder="Type the specific purpose of dispatch..."
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#056839]"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Time & Team Personnel */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Authorized Team Leader (FDRO)
              </label>
              <input
                type="text"
                required
                value={teamLeader}
                onChange={(e) => setTeamLeader(e.target.value.toUpperCase())}
                placeholder="e.g. ANTHONETTE J. MELGO"
                className="w-full text-xs font-semibold border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#056839]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Team Member/s
              </label>
              <input
                type="text"
                value={teamMembers}
                onChange={(e) => setTeamMembers(e.target.value)}
                placeholder="e.g. NONE or Staff names separated by comma"
                className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#056839]"
              />
            </div>
          </div>

          {/* Driver & Vehicle Selection Dropdowns (From Regional Configuration) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Driver Name
                </label>
                <span className="text-[10.5px] text-slate-400">
                  {activeCluster ? `${activeCluster.code} Cluster` : task.region} Roster ({regionDrivers.length})
                </span>
              </div>
              <select
                value={driver}
                onChange={(e) => setDriver(e.target.value)}
                className="w-full text-xs font-semibold bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:border-[#056839] cursor-pointer"
              >
                {existingSlip?.driver &&
                  existingSlip.driver !== 'N/A (COMMUTE)' &&
                  !regionDrivers.some((d) => d.name === existingSlip.driver) && (
                    <option value={existingSlip.driver}>
                      {existingSlip.driver} (Saved on Dispatch)
                    </option>
                  )}
                {regionDrivers.map((d) => (
                  <option key={d.id} value={d.name}>
                    {d.name} ({d.region})
                  </option>
                ))}
                <option value="N/A (COMMUTE)">N/A (COMMUTE / NO OFFICIAL DRIVER)</option>
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Vehicle &amp; Plate Number
                </label>
                <span className="text-[10.5px] text-slate-400">
                  {activeCluster ? `${activeCluster.code} Cluster` : task.region} Vehicles ({regionVehicles.length})
                </span>
              </div>
              <select
                value={vehiclePlateNumber}
                onChange={(e) => setVehiclePlateNumber(e.target.value)}
                className="w-full text-xs font-semibold font-mono bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:border-[#056839] cursor-pointer tabular-nums"
              >
                {existingSlip?.vehiclePlateNumber &&
                  existingSlip.vehiclePlateNumber !== 'N/A (COMMUTE)' &&
                  !regionVehicles.some(
                    (v) => formatVehicleDispatchLabel(v) === existingSlip.vehiclePlateNumber
                  ) && (
                    <option value={existingSlip.vehiclePlateNumber}>
                      {existingSlip.vehiclePlateNumber} (Saved on Dispatch)
                    </option>
                  )}
                {regionVehicles.map((v) => {
                  const formattedLabel = formatVehicleDispatchLabel(v);
                  return (
                    <option key={v.id} value={formattedLabel}>
                      {v.model} — {v.plateNumber} ({v.region})
                    </option>
                  );
                })}
                <option value="N/A (COMMUTE)">N/A (COMMUTE / NO OFFICIAL VEHICLE)</option>
              </select>
            </div>
          </div>

          {/* Approval Routing Hierarchy */}
          <div className="border-t border-slate-200 pt-4">
            <label className="block text-xs font-semibold text-slate-800 mb-2">
              Dispatch Routing &amp; Approval Status
            </label>
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Current Status
                </label>
                <select
                  value={status}
                  onChange={(e) => handleStatusChange(e.target.value as DispatchStatus)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-[#056839] font-semibold text-slate-800"
                >
                  <option value="Pending RFO Approval">Pending RFO Approval</option>
                  <option value="Pending REU Approval">Pending REU Approval</option>
                  <option value="Pending ODDG FROO Approval">Pending ODDG FROO Approval</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-[11px] font-semibold text-slate-600 block">
                    Recommended By (Auto-Resolved from Account):
                  </span>
                  <input
                    type="text"
                    value={recommendedByName}
                    onChange={(e) => setRecommendedByName(e.target.value.toUpperCase())}
                    placeholder={
                      status === 'Pending REU Approval'
                        ? `REU - Area Supervisor (${task.region})`
                        : status === 'Pending RFO Approval'
                        ? `Regional Supervisor (${task.region})`
                        : 'JON JOSEPH H. MEDRANO'
                    }
                    className="w-full text-[11px] font-semibold uppercase border border-slate-300 rounded px-2 py-1 mt-0.5 bg-white"
                  />
                  <input
                    type="text"
                    value={recommendedByTitle}
                    onChange={(e) => setRecommendedByTitle(e.target.value)}
                    placeholder="Signatory Position & Office"
                    className="w-full text-[10px] text-slate-600 border border-slate-200 rounded px-2 py-1 mt-1 bg-white"
                  />
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-600 block">
                    Approved By (Auto-Resolved from Account):
                  </span>
                  <input
                    type="text"
                    value={approvedByName}
                    onChange={(e) => setApprovedByName(e.target.value.toUpperCase())}
                    placeholder={
                      status === 'Pending ODDG FROO Approval'
                        ? 'ATTY. FRANKLIN ANTHONY M. TABAQUIN, IV'
                        : `Cluster Director (${activeCluster?.name || task.region})`
                    }
                    className="w-full text-[11px] font-semibold uppercase border border-slate-300 rounded px-2 py-1 mt-0.5 bg-white"
                  />
                  <input
                    type="text"
                    value={approvedByTitle}
                    onChange={(e) => setApprovedByTitle(e.target.value)}
                    placeholder="Approver Position & Office"
                    className="w-full text-[10px] text-slate-600 border border-slate-200 rounded px-2 py-1 mt-1 bg-white"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded-lg shadow-sm transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <CheckCircle className="w-4 h-4" />
              <span>{existingSlip ? 'Save Changes' : 'Generate Dispatch Slip'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
