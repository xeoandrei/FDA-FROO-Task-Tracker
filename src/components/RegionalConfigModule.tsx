import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Building2,
  UserCheck,
  Car,
  Plus,
  Edit2,
  Trash2,
  Check,
  X,
  AlertCircle,
  Search,
  Sliders,
  PenTool,
  Upload,
  Sparkles,
} from 'lucide-react';
import { UserAccount } from '../types/auth';
import { FROO_OFFICES } from '../data/offices';
import { useSystemConfig } from '../utils/systemConfigStorage';
import {
  useRegionalConfig,
  saveStoredRegionalConfig,
  RegionalConfigData,
  RegionalDriverItem,
  RegionalVehicleItem,
  RegionalSignatureItem,
  ELIGIBLE_SIGNATURE_POSITIONS,
  formatVehicleDispatchLabel,
  getRegionSortIndex,
  normalizeCanonicalPositionTitle,
} from '../utils/regionalConfigStorage';
import { doesRegionMatch, resolveUserClusterCode } from '../utils/taskAuthorization';
import { getClusterForRegion } from '../data/clusters';
import { logSystemAction, getStoredUsers } from '../utils/authStorage';
import { api } from '../api/client';

interface RegionalConfigModuleProps {
  currentUser: UserAccount;
  allowedRegions: string[];
  allStaffUsers?: UserAccount[];
  onShowToast: (msg: string) => void;
}

type RegionalConfigTabKey = 'DRIVERS' | 'VEHICLES' | 'SIGNATURES';

function formatOfficialAccountName(user: Pick<UserAccount, 'firstName' | 'middleInitial' | 'lastName'>): string {
  const first = (user.firstName || '').trim();
  const mi = (user.middleInitial || '').trim();
  const last = (user.lastName || '').trim();
  const miFormatted = mi ? (mi.endsWith('.') ? ` ${mi}` : ` ${mi}.`) : '';
  return `${first}${miFormatted} ${last}`.replace(/\s+/g, ' ').trim().toUpperCase();
}

/**
 * Converts a PNG image data URL to have a clean transparent background by removing white/near-white pixels.
 */
async function processPngTransparency(
  rawDataUrl: string,
  removeWhiteBackground: boolean
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxWidth = 650;
        const maxHeight = 240;
        let width = img.width || 400;
        let height = img.height || 150;

        if (width > maxWidth || height > maxHeight) {
          const ratio = Math.min(maxWidth / width, maxHeight / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }

        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        if (removeWhiteBackground) {
          const imageData = ctx.getImageData(0, 0, width, height);
          const data = imageData.data;

          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            const a = data[i + 3];

            if (a === 0) continue;

            // Near-white background threshold
            const brightness = (r + g + b) / 3;
            const maxChannelDiff = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));

            if (r > 238 && g > 238 && b > 238) {
              data[i + 3] = 0;
            } else if (brightness > 218 && maxChannelDiff < 22) {
              // Feather light anti-aliased edges around ink strokes
              const factor = Math.max(0, (240 - brightness) / 22);
              data[i + 3] = Math.round(a * factor);
            }
          }

          ctx.putImageData(imageData, 0, 0);
        }

        resolve(canvas.toDataURL('image/png'));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Could not decode PNG image file.'));
    img.src = rawDataUrl;
  });
}

export const RegionalConfigModule: React.FC<RegionalConfigModuleProps> = ({
  currentUser,
  allowedRegions,
  allStaffUsers,
  onShowToast,
}) => {
  const [systemConfig] = useSystemConfig();
  const [regionalConfig, setRegionalConfig] = useRegionalConfig();

  const staffUsers = useMemo(
    () => (allStaffUsers && allStaffUsers.length > 0 ? allStaffUsers : getStoredUsers()),
    [allStaffUsers]
  );

  const [activeTab, setActiveTab] = useState<RegionalConfigTabKey>('DRIVERS');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const isAuthorizedRole =
    currentUser.role === 'SUPERADMIN' ||
    currentUser.role === 'ADMIN' ||
    currentUser.role === 'CLUSTER_DIRECTOR' ||
    currentUser.role === 'REGIONAL_SUPERVISOR';

  const isGlobalAdmin = currentUser.role === 'SUPERADMIN' || currentUser.role === 'ADMIN';
  const isClusterDirector = currentUser.role === 'CLUSTER_DIRECTOR';
  const isRegionalSupervisor = currentUser.role === 'REGIONAL_SUPERVISOR';

  const normalizedCurrentPos = normalizeCanonicalPositionTitle(currentUser.position).toLowerCase();
  const isSelfSignatoryPosition = ELIGIBLE_SIGNATURE_POSITIONS.some(
    (ep) => ep.toLowerCase() === normalizedCurrentPos
  );
  const isTopSignatoryAdmin =
    currentUser.role === 'SUPERADMIN' ||
    normalizedCurrentPos === 'deputy director general, froo' ||
    normalizedCurrentPos === 'oddg-froo ea';
  const isEligibleSignatoryUser = isTopSignatoryAdmin || isSelfSignatoryPosition;

  const allOffices = systemConfig.offices?.length ? systemConfig.offices : FROO_OFFICES;

  // Compute the list of Regional / FROO offices the logged-in user is authorized to manage, sorted in canonical region order
  const authorizedOffices = useMemo(() => {
    const filtered = isGlobalAdmin
      ? [...allOffices]
      : allowedRegions && allowedRegions.length > 0
      ? allOffices.filter((o) =>
          allowedRegions.some((ar) => doesRegionMatch(o.code, ar) || doesRegionMatch(o.name, ar))
        )
      : allOffices.filter(
          (o) =>
            doesRegionMatch(o.code, currentUser.office) || doesRegionMatch(o.name, currentUser.office)
        );
    return filtered.sort(
      (a, b) => getRegionSortIndex(a.code || a.name) - getRegionSortIndex(b.code || b.name)
    );
  }, [allOffices, isGlobalAdmin, allowedRegions, currentUser.office]);

  const defaultAssignedRegion = useMemo(() => {
    if (isRegionalSupervisor) {
      return authorizedOffices[0]?.code || currentUser.office;
    }
    return authorizedOffices[0]?.code || 'Region NCR';
  }, [isRegionalSupervisor, authorizedOffices, currentUser.office]);

  // Selected Region Filter for viewing ('ALL_AUTHORIZED' or a specific region code)
  const [selectedRegionScope, setSelectedRegionScope] = useState<string>(() =>
    isRegionalSupervisor ? defaultAssignedRegion : 'ALL_AUTHORIZED'
  );

  // Add Driver Form States
  const [newDriverName, setNewDriverName] = useState('');
  const [newDriverDesignation, setNewDriverDesignation] = useState('Driver II');
  const [newDriverRegion, setNewDriverRegion] = useState<string>(defaultAssignedRegion);

  // Add Vehicle Form States
  const [newVehicleModel, setNewVehicleModel] = useState('');
  const [newVehiclePlate, setNewVehiclePlate] = useState('');
  const [newVehicleRegion, setNewVehicleRegion] = useState<string>(defaultAssignedRegion);

  // Inline Edit States
  const [editingDriver, setEditingDriver] = useState<RegionalDriverItem | null>(null);
  const [editingVehicle, setEditingVehicle] = useState<RegionalVehicleItem | null>(null);

  // E-Signature Form States (Only pre-fill own identity if logged-in user holds a signatory position)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const currentOfficerFullName = useMemo(() => formatOfficialAccountName(currentUser), [currentUser]);
  const [selectedSignatoryAccountId, setSelectedSignatoryAccountId] = useState<string>(() =>
    isSelfSignatoryPosition ? currentUser.id : 'CUSTOM_ENTRY'
  );
  const [sigOfficerName, setSigOfficerName] = useState<string>(() =>
    isSelfSignatoryPosition ? currentOfficerFullName : ''
  );
  const [sigPosition, setSigPosition] = useState<string>(() =>
    isSelfSignatoryPosition
      ? normalizeCanonicalPositionTitle(currentUser.position)
      : isClusterDirector
      ? 'Cluster Director'
      : isRegionalSupervisor
      ? 'Regional Supervisor'
      : 'Deputy Director General, FROO'
  );
  const [sigOffice, setSigOffice] = useState<string>(() =>
    isSelfSignatoryPosition ? currentUser.office || defaultAssignedRegion : 'ODDG-FROO'
  );
  const [sigUserEmail, setSigUserEmail] = useState<string>(() =>
    isSelfSignatoryPosition ? currentUser.email : ''
  );
  const [sigRawDataUrl, setSigRawDataUrl] = useState<string>('');
  const [sigProcessedDataUrl, setSigProcessedDataUrl] = useState<string>('');
  const [autoRemoveWhiteBg, setAutoRemoveWhiteBg] = useState<boolean>(true);
  const [sigFileName, setSigFileName] = useState<string>('');

  // Eligible Signatory Accounts from User Registry (strictly signatory positions; excludes ODDG-FROO Staff)
  const eligibleSignatoryAccounts = useMemo(() => {
    return staffUsers
      .filter((u) => {
        if (u.status === 'deactivated') return false;
        const pos = normalizeCanonicalPositionTitle(u.position).toLowerCase();
        if (pos === 'oddg-froo staff') return false;
        return ELIGIBLE_SIGNATURE_POSITIONS.some((ep) => ep.toLowerCase() === pos);
      })
      .sort((a, b) => {
        const regDiff = getRegionSortIndex(a.office) - getRegionSortIndex(b.office);
        if (regDiff !== 0) return regDiff;
        return formatOfficialAccountName(a).localeCompare(formatOfficialAccountName(b));
      });
  }, [staffUsers]);

  // Re-process signature PNG whenever raw image or autoRemoveWhiteBg changes
  useEffect(() => {
    if (!sigRawDataUrl) {
      setSigProcessedDataUrl('');
      return;
    }
    let cancelled = false;
    processPngTransparency(sigRawDataUrl, autoRemoveWhiteBg)
      .then((processed) => {
        if (!cancelled) setSigProcessedDataUrl(processed);
      })
      .catch(() => {
        if (!cancelled) setSigProcessedDataUrl(sigRawDataUrl);
      });
    return () => {
      cancelled = true;
    };
  }, [sigRawDataUrl, autoRemoveWhiteBg]);

  // Sync default region when user or scope changes
  useEffect(() => {
    if (isRegionalSupervisor) {
      setSelectedRegionScope(defaultAssignedRegion);
      setNewDriverRegion(defaultAssignedRegion);
      setNewVehicleRegion(defaultAssignedRegion);
    } else if (
      selectedRegionScope !== 'ALL_AUTHORIZED' &&
      authorizedOffices.some((o) => o.code === selectedRegionScope)
    ) {
      setNewDriverRegion(selectedRegionScope);
      setNewVehicleRegion(selectedRegionScope);
    } else if (
      !authorizedOffices.some((o) => o.code === newDriverRegion) &&
      authorizedOffices.length > 0
    ) {
      setNewDriverRegion(authorizedOffices[0].code);
      setNewVehicleRegion(authorizedOffices[0].code);
    }
  }, [isRegionalSupervisor, defaultAssignedRegion, selectedRegionScope, authorizedOffices, newDriverRegion]);

  // Pre-load the user's existing signature if they already uploaded one
  useEffect(() => {
    if (!isTopSignatoryAdmin && isEligibleSignatoryUser) {
      const ownExisting = (regionalConfig.signatures || []).find(
        (s) =>
          (s.userId && s.userId === currentUser.id) ||
          (s.userEmail && s.userEmail.toLowerCase() === currentUser.email.toLowerCase()) ||
          s.officerName.toLowerCase() === currentOfficerFullName.toLowerCase()
      );
      if (ownExisting && !sigRawDataUrl) {
        setSigOfficerName(ownExisting.officerName);
        setSigPosition(ownExisting.position);
        setSigOffice(ownExisting.office);
        setSigProcessedDataUrl(ownExisting.signatureDataUrl);
      }
    }
  }, [regionalConfig.signatures, isTopSignatoryAdmin, isEligibleSignatoryUser, currentUser, currentOfficerFullName, sigRawDataUrl]);

  if (!isAuthorizedRole) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-8 text-center max-w-lg mx-auto my-12">
        <AlertCircle className="w-8 h-8 text-rose-600 mx-auto mb-2" />
        <h3 className="text-base font-bold text-slate-900">Supervisor or Admin Access Required</h3>
        <p className="text-xs text-slate-500 mt-1">
          Only Regional Supervisors, REU Area Supervisors, Cluster Directors, and ODDG-FROO Administrators can view or modify Regional Configurations.
        </p>
      </div>
    );
  }

  const isRegionAuthorized = (regionCode: string): boolean => {
    if (isGlobalAdmin) return true;
    if (isClusterDirector) {
      const directorCluster = resolveUserClusterCode(currentUser);
      const itemCluster = getClusterForRegion(regionCode)?.code;
      if (directorCluster && itemCluster && directorCluster === itemCluster) return true;
      if (regionCode.toLowerCase().includes('cluster')) return true;
    }
    return authorizedOffices.some(
      (o) => doesRegionMatch(o.code, regionCode) || doesRegionMatch(o.name, regionCode)
    );
  };

  const matchesActiveScope = (itemRegion: string): boolean => {
    if (!isRegionAuthorized(itemRegion)) return false;
    if (selectedRegionScope === 'ALL_AUTHORIZED') return true;
    return doesRegionMatch(itemRegion, selectedRegionScope);
  };

  const canManageSignatureItem = (item: RegionalSignatureItem): boolean => {
    if (!isEligibleSignatoryUser) return false;
    if (isTopSignatoryAdmin) return true;
    return (
      (Boolean(item.userId) && item.userId === currentUser.id) ||
      (Boolean(item.userEmail) && item.userEmail!.toLowerCase() === currentUser.email.toLowerCase()) ||
      item.officerName.toLowerCase() === currentOfficerFullName.toLowerCase()
    );
  };

  // Filtered Drivers, Vehicles & Signatures in the user's jurisdiction and active filter, sorted by canonical region order
  const visibleDrivers = useMemo(() => {
    return regionalConfig.drivers
      .filter((d) => {
        if (!matchesActiveScope(d.region)) return false;
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase().trim();
        return (
          d.name.toLowerCase().includes(q) ||
          d.region.toLowerCase().includes(q) ||
          (d.designation || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const regDiff = getRegionSortIndex(a.region) - getRegionSortIndex(b.region);
        if (regDiff !== 0) return regDiff;
        return a.name.localeCompare(b.name);
      });
  }, [regionalConfig.drivers, selectedRegionScope, searchQuery, authorizedOffices]);

  const visibleVehicles = useMemo(() => {
    return regionalConfig.vehicles
      .filter((v) => {
        if (!matchesActiveScope(v.region)) return false;
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase().trim();
        return (
          v.model.toLowerCase().includes(q) ||
          v.plateNumber.toLowerCase().includes(q) ||
          v.region.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const regDiff = getRegionSortIndex(a.region) - getRegionSortIndex(b.region);
        if (regDiff !== 0) return regDiff;
        return `${a.model} ${a.plateNumber}`.localeCompare(`${b.model} ${b.plateNumber}`);
      });
  }, [regionalConfig.vehicles, selectedRegionScope, searchQuery, authorizedOffices]);

  const visibleSignatures = useMemo(() => {
    return (regionalConfig.signatures || [])
      .filter((s) => {
        const isOwn = canManageSignatureItem(s);
        if (!isOwn && !matchesActiveScope(s.office)) return false;
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase().trim();
        return (
          s.officerName.toLowerCase().includes(q) ||
          s.position.toLowerCase().includes(q) ||
          s.office.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const regDiff = getRegionSortIndex(a.office) - getRegionSortIndex(b.office);
        if (regDiff !== 0) return regDiff;
        return a.officerName.localeCompare(b.officerName);
      });
  }, [regionalConfig.signatures, selectedRegionScope, searchQuery, authorizedOffices]);

  // Total counts in authorized jurisdiction
  const totalAuthorizedDriversCount = useMemo(
    () => regionalConfig.drivers.filter((d) => isRegionAuthorized(d.region)).length,
    [regionalConfig.drivers, authorizedOffices]
  );

  const totalAuthorizedVehiclesCount = useMemo(
    () => regionalConfig.vehicles.filter((v) => isRegionAuthorized(v.region)).length,
    [regionalConfig.vehicles, authorizedOffices]
  );

  const totalAuthorizedSignaturesCount = useMemo(
    () =>
      (regionalConfig.signatures || []).filter(
        (s) => canManageSignatureItem(s) || isRegionAuthorized(s.office)
      ).length,
    [regionalConfig.signatures, authorizedOffices]
  );

  const persistRegionalUpdate = async (
    nextConfig: RegionalConfigData,
    auditMessage: string
  ) => {
    setErrorBanner(null);
    setIsSaving(true);

    const normalized = saveStoredRegionalConfig(nextConfig);
    setRegionalConfig(normalized);

    try {
      const remoteUpdated = await api.updateRegionalConfig(normalized);
      if (remoteUpdated) {
        const synced = saveStoredRegionalConfig(remoteUpdated);
        setRegionalConfig(synced);
      }
    } catch (err: any) {
      console.warn('Regional config API save fallback:', err?.message);
    } finally {
      setIsSaving(false);
    }

    logSystemAction('REGIONAL_CONFIG_UPDATED', currentUser, auditMessage);
    onShowToast(auditMessage);
  };

  // ==================== 1. DRIVERS CRUD HANDLERS ====================
  const handleAddDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newDriverName.trim().toUpperCase();
    const cleanDesignation = newDriverDesignation.trim() || 'Driver II';
    const targetRegion = isRegionalSupervisor ? defaultAssignedRegion : newDriverRegion;

    if (!cleanName) {
      setErrorBanner('Please enter the full name of the driver.');
      return;
    }

    if (!isRegionAuthorized(targetRegion)) {
      setErrorBanner(`You are not authorized to register a driver for ${targetRegion}.`);
      return;
    }

    const isDuplicate = regionalConfig.drivers.some(
      (d) =>
        d.name.toLowerCase() === cleanName.toLowerCase() &&
        doesRegionMatch(d.region, targetRegion)
    );
    if (isDuplicate) {
      setErrorBanner(`Driver "${cleanName}" is already registered under ${targetRegion}.`);
      return;
    }

    const newItem: RegionalDriverItem = {
      id: `drv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      region: targetRegion,
      designation: cleanDesignation,
      status: 'Active',
      updatedAt: new Date().toISOString(),
      updatedBy: `${currentUser.firstName} ${currentUser.lastName}`,
    };

    setNewDriverName('');
    await persistRegionalUpdate(
      {
        ...regionalConfig,
        drivers: [newItem, ...regionalConfig.drivers],
      },
      `Registered driver "${cleanName}" for ${targetRegion}.`
    );
  };

  const handleSaveEditedDriver = async () => {
    if (!editingDriver) return;
    const cleanName = editingDriver.name.trim().toUpperCase();
    const cleanDesignation = (editingDriver.designation || '').trim() || 'Driver II';
    const targetRegion = isRegionalSupervisor ? defaultAssignedRegion : editingDriver.region;

    if (!cleanName) {
      setErrorBanner('Driver name cannot be empty.');
      return;
    }

    if (!isRegionAuthorized(targetRegion)) {
      setErrorBanner(`You are not authorized to assign drivers to ${targetRegion}.`);
      return;
    }

    const isDuplicate = regionalConfig.drivers.some(
      (d) =>
        d.id !== editingDriver.id &&
        d.name.toLowerCase() === cleanName.toLowerCase() &&
        doesRegionMatch(d.region, targetRegion)
    );
    if (isDuplicate) {
      setErrorBanner(`Another driver named "${cleanName}" already exists in ${targetRegion}.`);
      return;
    }

    const nextDrivers = regionalConfig.drivers.map((d) =>
      d.id === editingDriver.id
        ? {
            ...editingDriver,
            name: cleanName,
            designation: cleanDesignation,
            region: targetRegion,
            updatedAt: new Date().toISOString(),
            updatedBy: `${currentUser.firstName} ${currentUser.lastName}`,
          }
        : d
    );

    setEditingDriver(null);
    await persistRegionalUpdate(
      { ...regionalConfig, drivers: nextDrivers },
      `Updated driver profile "${cleanName}" (${targetRegion}).`
    );
  };

  const handleToggleDriverStatus = async (driver: RegionalDriverItem) => {
    const nextStatus: 'Active' | 'Inactive' = driver.status === 'Active' ? 'Inactive' : 'Active';
    const nextDrivers = regionalConfig.drivers.map((d) =>
      d.id === driver.id
        ? {
            ...d,
            status: nextStatus,
            updatedAt: new Date().toISOString(),
            updatedBy: `${currentUser.firstName} ${currentUser.lastName}`,
          }
        : d
    );
    await persistRegionalUpdate(
      { ...regionalConfig, drivers: nextDrivers },
      `Driver "${driver.name}" (${driver.region}) marked as ${nextStatus}.`
    );
  };

  const handleDeleteDriver = async (driver: RegionalDriverItem) => {
    if (!isRegionAuthorized(driver.region)) return;
    const nextDrivers = regionalConfig.drivers.filter((d) => d.id !== driver.id);
    await persistRegionalUpdate(
      { ...regionalConfig, drivers: nextDrivers },
      `Removed driver "${driver.name}" from ${driver.region}.`
    );
  };

  // ==================== 2. VEHICLES CRUD HANDLERS ====================
  const handleAddVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanModel = newVehicleModel.trim().toUpperCase();
    const cleanPlate = newVehiclePlate.trim().toUpperCase();
    const targetRegion = isRegionalSupervisor ? defaultAssignedRegion : newVehicleRegion;

    if (!cleanModel || !cleanPlate) {
      setErrorBanner('Both Vehicle Model and Plate Number are required.');
      return;
    }

    if (!isRegionAuthorized(targetRegion)) {
      setErrorBanner(`You are not authorized to register a vehicle for ${targetRegion}.`);
      return;
    }

    const isDuplicate = regionalConfig.vehicles.some(
      (v) => v.plateNumber.toLowerCase() === cleanPlate.toLowerCase()
    );
    if (isDuplicate) {
      setErrorBanner(`A vehicle with Plate Number "${cleanPlate}" is already registered.`);
      return;
    }

    const newItem: RegionalVehicleItem = {
      id: `veh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      model: cleanModel,
      plateNumber: cleanPlate,
      region: targetRegion,
      status: 'Active',
      updatedAt: new Date().toISOString(),
      updatedBy: `${currentUser.firstName} ${currentUser.lastName}`,
    };

    setNewVehicleModel('');
    setNewVehiclePlate('');
    await persistRegionalUpdate(
      {
        ...regionalConfig,
        vehicles: [newItem, ...regionalConfig.vehicles],
      },
      `Registered vehicle "${cleanModel} (${cleanPlate})" for ${targetRegion}.`
    );
  };

  const handleSaveEditedVehicle = async () => {
    if (!editingVehicle) return;
    const cleanModel = editingVehicle.model.trim().toUpperCase();
    const cleanPlate = editingVehicle.plateNumber.trim().toUpperCase();
    const targetRegion = isRegionalSupervisor ? defaultAssignedRegion : editingVehicle.region;

    if (!cleanModel || !cleanPlate) {
      setErrorBanner('Both Vehicle Model and Plate Number are required.');
      return;
    }

    if (!isRegionAuthorized(targetRegion)) {
      setErrorBanner(`You are not authorized to assign vehicles to ${targetRegion}.`);
      return;
    }

    const isDuplicate = regionalConfig.vehicles.some(
      (v) =>
        v.id !== editingVehicle.id &&
        v.plateNumber.toLowerCase() === cleanPlate.toLowerCase()
    );
    if (isDuplicate) {
      setErrorBanner(`Another vehicle with Plate Number "${cleanPlate}" already exists.`);
      return;
    }

    const nextVehicles = regionalConfig.vehicles.map((v) =>
      v.id === editingVehicle.id
        ? {
            ...editingVehicle,
            model: cleanModel,
            plateNumber: cleanPlate,
            region: targetRegion,
            updatedAt: new Date().toISOString(),
            updatedBy: `${currentUser.firstName} ${currentUser.lastName}`,
          }
        : v
    );

    setEditingVehicle(null);
    await persistRegionalUpdate(
      { ...regionalConfig, vehicles: nextVehicles },
      `Updated vehicle "${cleanModel} (${cleanPlate})" in ${targetRegion}.`
    );
  };

  const handleToggleVehicleStatus = async (vehicle: RegionalVehicleItem) => {
    const nextStatus: 'Active' | 'Under Maintenance' =
      vehicle.status === 'Active' ? 'Under Maintenance' : 'Active';
    const nextVehicles = regionalConfig.vehicles.map((v) =>
      v.id === vehicle.id
        ? {
            ...v,
            status: nextStatus,
            updatedAt: new Date().toISOString(),
            updatedBy: `${currentUser.firstName} ${currentUser.lastName}`,
          }
        : v
    );
    await persistRegionalUpdate(
      { ...regionalConfig, vehicles: nextVehicles },
      `Vehicle "${vehicle.model} ${vehicle.plateNumber}" (${vehicle.region}) marked as ${nextStatus}.`
    );
  };

  const handleDeleteVehicle = async (vehicle: RegionalVehicleItem) => {
    if (!isRegionAuthorized(vehicle.region)) return;
    const nextVehicles = regionalConfig.vehicles.filter((v) => v.id !== vehicle.id);
    await persistRegionalUpdate(
      { ...regionalConfig, vehicles: nextVehicles },
      `Removed vehicle "${vehicle.model} (${vehicle.plateNumber})" from ${vehicle.region}.`
    );
  };

  // ==================== 3. E-SIGNATURES HANDLERS ====================
  const handleSelectSignatoryAccount = (accountId: string) => {
    setSelectedSignatoryAccountId(accountId);
    if (accountId === 'CUSTOM_ENTRY') {
      setSigOfficerName('');
      setSigUserEmail('');
      setSigRawDataUrl('');
      setSigProcessedDataUrl('');
      return;
    }
    const foundUser = staffUsers.find((u) => u.id === accountId);
    if (foundUser) {
      const formattedName = formatOfficialAccountName(foundUser);
      setSigOfficerName(formattedName);
      setSigPosition(normalizeCanonicalPositionTitle(foundUser.position));
      setSigOffice(foundUser.office);
      setSigUserEmail(foundUser.email);

      // Load existing signature if present
      const existingSig = (regionalConfig.signatures || []).find(
        (s) =>
          (s.userId && s.userId === foundUser.id) ||
          (s.userEmail && s.userEmail.toLowerCase() === foundUser.email.toLowerCase()) ||
          s.officerName.toLowerCase() === formattedName.toLowerCase()
      );
      if (existingSig) {
        setSigRawDataUrl(existingSig.signatureDataUrl);
        setSigProcessedDataUrl(existingSig.signatureDataUrl);
      } else {
        setSigRawDataUrl('');
        setSigProcessedDataUrl('');
      }
    }
  };

  const handlePngFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorBanner(null);
    const file = e.target.files?.[0];
    if (!file) return;

    const isPng =
      file.type === 'image/png' || file.name.toLowerCase().trim().endsWith('.png');
    if (!isPng) {
      setErrorBanner('Only .png signature files with no background are accepted.');
      e.target.value = '';
      return;
    }

    if (file.size > 4 * 1024 * 1024) {
      setErrorBanner('Signature PNG file is too large (maximum 4 MB).');
      e.target.value = '';
      return;
    }

    setSigFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSigRawDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveSignature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEligibleSignatoryUser) {
      setErrorBanner('Only DDG-FROO, ODDG-FROO EA, Cluster Directors, Regional Supervisors, and REU - Area Supervisors are authorized to upload signatory e-signatures.');
      return;
    }
    const targetName = (isTopSignatoryAdmin ? sigOfficerName : currentOfficerFullName).trim().toUpperCase();
    const targetPosition = (isTopSignatoryAdmin ? sigPosition : currentUser.position).trim();
    const targetOffice = (isTopSignatoryAdmin ? sigOffice : currentUser.office).trim();
    const targetUserId = isTopSignatoryAdmin
      ? selectedSignatoryAccountId !== 'CUSTOM_ENTRY'
        ? selectedSignatoryAccountId
        : undefined
      : currentUser.id;
    const targetUserEmail = isTopSignatoryAdmin
      ? selectedSignatoryAccountId !== 'CUSTOM_ENTRY'
        ? sigUserEmail
        : undefined
      : currentUser.email;

    if (!targetName) {
      setErrorBanner('Signatory Officer Full Name is required.');
      return;
    }

    if (!sigProcessedDataUrl) {
      setErrorBanner('Please upload a transparent .png signature file first.');
      return;
    }

    const existingList = regionalConfig.signatures || [];
    const existingIndex = existingList.findIndex(
      (s) =>
        (targetUserId && s.userId === targetUserId) ||
        (targetUserEmail && s.userEmail?.toLowerCase() === targetUserEmail.toLowerCase()) ||
        s.officerName.toLowerCase() === targetName.toLowerCase()
    );

    if (existingIndex !== -1 && !canManageSignatureItem(existingList[existingIndex])) {
      setErrorBanner('You can only upload or update your own official signature.');
      return;
    }

    const newSigItem: RegionalSignatureItem = {
      id:
        existingIndex !== -1
          ? existingList[existingIndex].id
          : `sig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      userId: targetUserId,
      userEmail: targetUserEmail,
      officerName: targetName,
      position: targetPosition,
      office: targetOffice,
      signatureDataUrl: sigProcessedDataUrl,
      updatedAt: new Date().toISOString(),
      updatedBy: `${currentUser.firstName} ${currentUser.lastName}`,
    };

    const nextSignatures =
      existingIndex !== -1
        ? existingList.map((s, idx) => (idx === existingIndex ? newSigItem : s))
        : [newSigItem, ...existingList];

    setSigFileName('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    await persistRegionalUpdate(
      {
        ...regionalConfig,
        signatures: nextSignatures,
      },
      `Saved official PNG e-signature for ${targetName} (${targetPosition} - ${targetOffice}).`
    );
  };

  const handleLoadSignatureForEdit = (sig: RegionalSignatureItem) => {
    if (!canManageSignatureItem(sig)) return;
    if (isTopSignatoryAdmin) {
      const matchedUser = staffUsers.find(
        (u) =>
          (sig.userId && u.id === sig.userId) ||
          (sig.userEmail && u.email.toLowerCase() === sig.userEmail.toLowerCase()) ||
          formatOfficialAccountName(u).toLowerCase() === sig.officerName.toLowerCase()
      );
      setSelectedSignatoryAccountId(matchedUser ? matchedUser.id : 'CUSTOM_ENTRY');
      setSigOfficerName(sig.officerName);
      setSigPosition(sig.position);
      setSigOffice(sig.office);
      setSigUserEmail(sig.userEmail || matchedUser?.email || '');
    }
    setSigRawDataUrl(sig.signatureDataUrl);
    setSigProcessedDataUrl(sig.signatureDataUrl);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteSignature = async (sig: RegionalSignatureItem) => {
    if (!canManageSignatureItem(sig)) return;
    const nextSignatures = (regionalConfig.signatures || []).filter((s) => s.id !== sig.id);
    await persistRegionalUpdate(
      {
        ...regionalConfig,
        signatures: nextSignatures,
      },
      `Removed e-signature for ${sig.officerName} (${sig.position}).`
    );
  };

  return (
    <div className="space-y-5 font-sans">
      {/* Top Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 shadow-2xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs text-slate-500 flex-wrap">
            <span className="font-semibold text-[#056839]">
              {isRegionalSupervisor
                ? `${defaultAssignedRegion} Supervisor Control`
                : isClusterDirector
                ? 'Cluster Director Regional Control'
                : 'ODDG-FROO Administrative Control'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Reflects immediately in Dispatch Slip Creation &amp; Two-Stage Signing</span>
          </div>

          <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            <Sliders className="w-5 h-5 text-[#056839]" />
            <span>Regional Configuration</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 max-w-3xl leading-relaxed">
            Register and maintain official Regional Field Office drivers, service vehicles (Model and Plate Number), and transparent PNG e-signatures for Dispatch Slip recommendation and approval.
          </p>
        </div>

        {/* Jurisdiction Office Scope Selector */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0 bg-slate-50 p-3 rounded-xl border border-slate-200">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Building2 className="w-4 h-4 text-[#056839] shrink-0" />
            <span>Managing Region:</span>
          </div>
          {isRegionalSupervisor ? (
            <span className="text-xs font-bold text-[#056839] px-2.5 py-1 bg-emerald-50 border border-emerald-200 rounded-lg">
              {defaultAssignedRegion}
            </span>
          ) : (
            <select
              value={selectedRegionScope}
              onChange={(e) => setSelectedRegionScope(e.target.value)}
              className="text-xs font-semibold bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-800 focus:outline-none focus:border-[#056839] cursor-pointer"
            >
              <option value="ALL_AUTHORIZED">
                {isClusterDirector
                  ? `All Cluster RFOs (${authorizedOffices.length})`
                  : `All Regions / Offices (${authorizedOffices.length})`}
              </option>
              {authorizedOffices.map((off) => (
                <option key={off.id} value={off.code}>
                  {off.shortLabel}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Extensible Module Navigation Tabs */}
      <div className="bg-white rounded-xl border border-slate-200 p-2 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setActiveTab('DRIVERS');
              setErrorBanner(null);
            }}
            className={`px-4 py-2.5 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'DRIVERS'
                ? 'bg-[#056839] text-white shadow-2xs'
                : 'bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            <UserCheck className="w-4 h-4" />
            <span>Assigned Drivers</span>
            <span
              className={`ml-1 font-mono text-[11px] tabular-nums ${
                activeTab === 'DRIVERS' ? 'text-emerald-100' : 'text-slate-400'
              }`}
            >
              ({totalAuthorizedDriversCount})
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('VEHICLES');
              setErrorBanner(null);
            }}
            className={`px-4 py-2.5 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'VEHICLES'
                ? 'bg-[#056839] text-white shadow-2xs'
                : 'bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Car className="w-4 h-4" />
            <span>Vehicles</span>
            <span
              className={`ml-1 font-mono text-[11px] tabular-nums ${
                activeTab === 'VEHICLES' ? 'text-emerald-100' : 'text-slate-400'
              }`}
            >
              ({totalAuthorizedVehiclesCount})
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('SIGNATURES');
              setErrorBanner(null);
            }}
            className={`px-4 py-2.5 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'SIGNATURES'
                ? 'bg-[#056839] text-white shadow-2xs'
                : 'bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            <PenTool className="w-4 h-4" />
            <span>E-Signatures</span>
            <span
              className={`ml-1 font-mono text-[11px] tabular-nums ${
                activeTab === 'SIGNATURES' ? 'text-emerald-100' : 'text-slate-400'
              }`}
            >
              ({totalAuthorizedSignaturesCount})
            </span>
          </button>
        </div>

        {/* Search Input across active tab */}
        <div className="relative flex-1 min-w-[210px] max-w-xs ml-auto">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              activeTab === 'DRIVERS'
                ? 'Search driver name or region...'
                : activeTab === 'VEHICLES'
                ? 'Search model, plate number, or region...'
                : 'Search signatory name, position, or office...'
            }
            className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#056839]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Validation Error Banner */}
      {errorBanner && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="font-medium">{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-700 hover:underline font-semibold text-[11px] cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ==================== TAB 1: ASSIGNED DRIVERS ROSTER ==================== */}
      {activeTab === 'DRIVERS' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          {/* Registration Form Header */}
          <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/70">
            <div className="mb-3">
              <h3 className="text-sm font-bold text-slate-900">Register Official Regional Driver</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Registered drivers appear in the Driver selection dropdown when creating a Dispatch Slip for their assigned Regional Field Office or Cluster.
              </p>
            </div>

            <form onSubmit={handleAddDriver} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Driver Full Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={newDriverName}
                  onChange={(e) => setNewDriverName(e.target.value.toUpperCase())}
                  placeholder="e.g. HANNIBAL C. ECOBEN"
                  className="w-full text-xs font-semibold uppercase bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#056839]"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Designation / Position
                </label>
                <input
                  type="text"
                  value={newDriverDesignation}
                  onChange={(e) => setNewDriverDesignation(e.target.value)}
                  placeholder="e.g. Driver II / Admin Aide"
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#056839]"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Assigned Region / Office <span className="text-rose-500">*</span>
                </label>
                {isRegionalSupervisor ? (
                  <input
                    type="text"
                    disabled
                    value={defaultAssignedRegion}
                    className="w-full text-xs font-semibold bg-slate-100 border border-slate-300 rounded-lg px-3 py-2 text-slate-700 cursor-not-allowed"
                  />
                ) : (
                  <select
                    value={newDriverRegion}
                    onChange={(e) => setNewDriverRegion(e.target.value)}
                    className="w-full text-xs font-medium bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:border-[#056839]"
                  >
                    {authorizedOffices.map((off) => (
                      <option key={off.id} value={off.code}>
                        {off.shortLabel}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="w-full px-3.5 py-2 text-xs font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded-lg shadow-2xs transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Register Driver</span>
                </button>
              </div>
            </form>
          </div>

          {/* Drivers Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/50 text-slate-600 font-semibold">
                  <th className="py-3 px-4 sm:px-5">Driver Name</th>
                  <th className="py-3 px-3">Assigned Region / Office</th>
                  <th className="py-3 px-3">Designation</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 sm:px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleDrivers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-400">
                      No registered drivers found for this region filter. Use the form above to register a driver.
                    </td>
                  </tr>
                ) : (
                  visibleDrivers.map((driver) => {
                    const isEditing = editingDriver?.id === driver.id;

                    return (
                      <tr key={driver.id} className="hover:bg-slate-50/80 transition">
                        {/* Driver Name */}
                        <td className="py-3 px-4 sm:px-5 font-semibold text-slate-900">
                          {isEditing && editingDriver ? (
                            <input
                              type="text"
                              value={editingDriver.name}
                              onChange={(e) =>
                                setEditingDriver({
                                  ...editingDriver,
                                  name: e.target.value.toUpperCase(),
                                })
                              }
                              className="w-full text-xs font-semibold uppercase border border-emerald-500 rounded px-2.5 py-1 focus:outline-none"
                            />
                          ) : (
                            <span>{driver.name}</span>
                          )}
                        </td>

                        {/* Assigned Region */}
                        <td className="py-3 px-3 text-slate-700 font-medium">
                          {isEditing && editingDriver && !isRegionalSupervisor ? (
                            <select
                              value={editingDriver.region}
                              onChange={(e) =>
                                setEditingDriver({ ...editingDriver, region: e.target.value })
                              }
                              className="text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                            >
                              {authorizedOffices.map((off) => (
                                <option key={off.id} value={off.code}>
                                  {off.shortLabel}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-slate-700">
                              <Building2 className="w-3.5 h-3.5 text-[#056839]" />
                              <span>{driver.region}</span>
                            </span>
                          )}
                        </td>

                        {/* Designation */}
                        <td className="py-3 px-3 text-slate-600">
                          {isEditing && editingDriver ? (
                            <input
                              type="text"
                              value={editingDriver.designation || ''}
                              onChange={(e) =>
                                setEditingDriver({
                                  ...editingDriver,
                                  designation: e.target.value,
                                })
                              }
                              className="w-full text-xs border border-slate-300 rounded px-2.5 py-1"
                            />
                          ) : (
                            <span>{driver.designation || 'Driver II'}</span>
                          )}
                        </td>

                        {/* Status */}
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => handleToggleDriverStatus(driver)}
                            title="Click to toggle Active / Inactive status"
                            className={`text-xs font-semibold cursor-pointer hover:underline ${
                              driver.status === 'Active' ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {driver.status}
                          </button>
                        </td>

                        {/* Actions */}
                        <td className="py-3 px-4 sm:px-5 text-right whitespace-nowrap">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={handleSaveEditedDriver}
                                className="px-2.5 py-1 rounded bg-[#056839] text-white font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                                <span>Save</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingDriver(null)}
                                className="px-2 py-1 rounded bg-slate-100 text-slate-600 font-semibold text-[11px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingDriver({ ...driver })}
                                className="p-1.5 text-slate-500 hover:text-[#056839] hover:bg-emerald-50 rounded-lg transition cursor-pointer"
                                title="Edit driver details"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteDriver(driver)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                                title="Remove driver"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: REGIONAL VEHICLES ==================== */}
      {activeTab === 'VEHICLES' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          {/* Vehicle Registration Form Header */}
          <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/70">
            <div className="mb-3">
              <h3 className="text-sm font-bold text-slate-900">Register Official Regional Service Vehicle</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Provide both the <strong>Vehicle Model</strong> and <strong>Plate Number</strong>. These will appear formatted as <code>MODEL PLATE</code> (e.g., <code>AVANZA SAB 9141</code>) in the Dispatch Slip dropdown.
              </p>
            </div>

            <form onSubmit={handleAddVehicle} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Vehicle Model <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={newVehicleModel}
                  onChange={(e) => setNewVehicleModel(e.target.value.toUpperCase())}
                  placeholder="e.g. TOYOTA AVANZA or MITSUBISHI L300"
                  className="w-full text-xs font-semibold uppercase bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#056839]"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Plate Number <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={newVehiclePlate}
                  onChange={(e) => setNewVehiclePlate(e.target.value.toUpperCase())}
                  placeholder="e.g. SAB 9141"
                  className="w-full text-xs font-mono font-bold uppercase bg-white border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#056839] tabular-nums"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Assigned Region / Office <span className="text-rose-500">*</span>
                </label>
                {isRegionalSupervisor ? (
                  <input
                    type="text"
                    disabled
                    value={defaultAssignedRegion}
                    className="w-full text-xs font-semibold bg-slate-100 border border-slate-300 rounded-lg px-3 py-2 text-slate-700 cursor-not-allowed"
                  />
                ) : (
                  <select
                    value={newVehicleRegion}
                    onChange={(e) => setNewVehicleRegion(e.target.value)}
                    className="w-full text-xs font-medium bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:border-[#056839]"
                  >
                    {authorizedOffices.map((off) => (
                      <option key={off.id} value={off.code}>
                        {off.shortLabel}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="w-full px-3.5 py-2 text-xs font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded-lg shadow-2xs transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Register Vehicle</span>
                </button>
              </div>
            </form>
          </div>

          {/* Vehicles Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/50 text-slate-600 font-semibold">
                  <th className="py-3 px-4 sm:px-5">Vehicle Model</th>
                  <th className="py-3 px-3">Plate Number</th>
                  <th className="py-3 px-3">Dispatch Slip Format</th>
                  <th className="py-3 px-3">Assigned Region / Office</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 sm:px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleVehicles.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No registered service vehicles found for this region filter. Use the form above to register a vehicle.
                    </td>
                  </tr>
                ) : (
                  visibleVehicles.map((vehicle) => {
                    const isEditing = editingVehicle?.id === vehicle.id;

                    return (
                      <tr key={vehicle.id} className="hover:bg-slate-50/80 transition">
                        {/* Vehicle Model */}
                        <td className="py-3 px-4 sm:px-5 font-semibold text-slate-900">
                          {isEditing && editingVehicle ? (
                            <input
                              type="text"
                              value={editingVehicle.model}
                              onChange={(e) =>
                                setEditingVehicle({
                                  ...editingVehicle,
                                  model: e.target.value.toUpperCase(),
                                })
                              }
                              className="w-full text-xs font-semibold uppercase border border-emerald-500 rounded px-2.5 py-1 focus:outline-none"
                            />
                          ) : (
                            <span>{vehicle.model}</span>
                          )}
                        </td>

                        {/* Plate Number */}
                        <td className="py-3 px-3 font-mono font-bold text-slate-800 tabular-nums">
                          {isEditing && editingVehicle ? (
                            <input
                              type="text"
                              value={editingVehicle.plateNumber}
                              onChange={(e) =>
                                setEditingVehicle({
                                  ...editingVehicle,
                                  plateNumber: e.target.value.toUpperCase(),
                                })
                              }
                              className="w-full text-xs font-mono font-bold uppercase border border-emerald-500 rounded px-2.5 py-1 focus:outline-none tabular-nums"
                            />
                          ) : (
                            <span>{vehicle.plateNumber}</span>
                          )}
                        </td>

                        {/* Dispatch Slip Label Preview */}
                        <td className="py-3 px-3 font-mono text-emerald-800 font-semibold tabular-nums">
                          {formatVehicleDispatchLabel(
                            isEditing && editingVehicle ? editingVehicle : vehicle
                          )}
                        </td>

                        {/* Assigned Region */}
                        <td className="py-3 px-3 text-slate-700 font-medium">
                          {isEditing && editingVehicle && !isRegionalSupervisor ? (
                            <select
                              value={editingVehicle.region}
                              onChange={(e) =>
                                setEditingVehicle({ ...editingVehicle, region: e.target.value })
                              }
                              className="text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                            >
                              {authorizedOffices.map((off) => (
                                <option key={off.id} value={off.code}>
                                  {off.shortLabel}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-slate-700">
                              <Building2 className="w-3.5 h-3.5 text-[#056839]" />
                              <span>{vehicle.region}</span>
                            </span>
                          )}
                        </td>

                        {/* Status */}
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => handleToggleVehicleStatus(vehicle)}
                            title="Click to toggle Active / Under Maintenance status"
                            className={`text-xs font-semibold cursor-pointer hover:underline ${
                              vehicle.status === 'Active' ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {vehicle.status}
                          </button>
                        </td>

                        {/* Actions */}
                        <td className="py-3 px-4 sm:px-5 text-right whitespace-nowrap">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={handleSaveEditedVehicle}
                                className="px-2.5 py-1 rounded bg-[#056839] text-white font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                                <span>Save</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingVehicle(null)}
                                className="px-2 py-1 rounded bg-slate-100 text-slate-600 font-semibold text-[11px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingVehicle({ ...vehicle })}
                                className="p-1.5 text-slate-500 hover:text-[#056839] hover:bg-emerald-50 rounded-lg transition cursor-pointer"
                                title="Edit vehicle details"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteVehicle(vehicle)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                                title="Remove vehicle"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: OFFICIAL E-SIGNATURES (.PNG NO BACKGROUND) ==================== */}
      {activeTab === 'SIGNATURES' && (
        <div className="space-y-5">
          {/* Upload & Live Signatory Block Preview Card */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            {isEligibleSignatoryUser ? (
              <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/70">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <PenTool className="w-4 h-4 text-[#056839]" />
                      <span>
                        {isTopSignatoryAdmin
                          ? 'Upload & Manage Official Signatory E-Signatures (.PNG)'
                          : 'Upload Your Official Dispatch E-Signature (.PNG)'}
                      </span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Eligible Signatory Positions: <strong>Deputy Director General, FROO</strong>, <strong>ODDG-FROO EA</strong>, <strong>Cluster Directors</strong>, <strong>Regional Supervisors</strong>, and <strong>REU - Area Supervisors</strong>. Must be a <code>.png</code> image with transparent background.
                    </p>
                  </div>
                </div>

                <form onSubmit={handleSaveSignature} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* Left Column: Signatory Details & PNG File Upload */}
                  <div className="lg:col-span-7 space-y-3.5">
                    {isTopSignatoryAdmin && (
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Select Signatory Staff Account (or enter manually)
                        </label>
                        <select
                          value={selectedSignatoryAccountId}
                          onChange={(e) => handleSelectSignatoryAccount(e.target.value)}
                          className="w-full text-xs font-semibold bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:border-[#056839]"
                        >
                          <option value="CUSTOM_ENTRY">-- Select Signatory Account or Enter Manually --</option>
                          {eligibleSignatoryAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {formatOfficialAccountName(acc)} — {normalizeCanonicalPositionTitle(acc.position)} ({acc.office})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Signatory Full Name <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          disabled={!isTopSignatoryAdmin}
                          value={isTopSignatoryAdmin ? sigOfficerName : currentOfficerFullName}
                          onChange={(e) => setSigOfficerName(e.target.value.toUpperCase())}
                          placeholder="e.g. JUAN P. DELA CRUZ"
                          className={`w-full text-xs font-bold uppercase border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:border-[#056839] ${
                            !isTopSignatoryAdmin ? 'bg-slate-100 text-slate-700 cursor-not-allowed' : 'bg-white text-slate-900'
                          }`}
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Official Position <span className="text-rose-500">*</span>
                        </label>
                        {isTopSignatoryAdmin ? (
                          <select
                            value={sigPosition}
                            onChange={(e) => setSigPosition(e.target.value)}
                            className="w-full text-xs font-medium bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:border-[#056839]"
                          >
                            {ELIGIBLE_SIGNATURE_POSITIONS.map((pos) => (
                              <option key={pos} value={pos}>
                                {pos}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            disabled
                            value={currentUser.position}
                            className="w-full text-xs font-semibold bg-slate-100 border border-slate-300 rounded-lg px-3 py-2 text-slate-700 cursor-not-allowed"
                          />
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Office / Region / Cluster <span className="text-rose-500">*</span>
                        </label>
                        {isTopSignatoryAdmin ? (
                          <select
                            value={sigOffice}
                            onChange={(e) => setSigOffice(e.target.value)}
                            className="w-full text-xs font-medium bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:border-[#056839]"
                          >
                            {allOffices.map((off) => (
                              <option key={off.id} value={off.code}>
                                {off.shortLabel}
                              </option>
                            ))}
                            <option value="North Luzon Cluster">North Luzon Cluster</option>
                            <option value="South Luzon Cluster">South Luzon Cluster</option>
                            <option value="Visayas Cluster">Visayas Cluster</option>
                            <option value="Mindanao East Cluster">Mindanao East Cluster</option>
                            <option value="Mindanao West Cluster">Mindanao West Cluster</option>
                          </select>
                        ) : (
                          <input
                            type="text"
                            disabled
                            value={currentUser.office}
                            className="w-full text-xs font-semibold bg-slate-100 border border-slate-300 rounded-lg px-3 py-2 text-slate-700 cursor-not-allowed"
                          />
                        )}
                      </div>
                    </div>

                    {/* PNG Upload Dropzone & Transparent Background Toggle */}
                    <div className="p-3.5 rounded-xl bg-white border border-slate-300 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div>
                          <label className="block text-xs font-bold text-slate-800">
                            Signature Image File (.PNG, Transparent Background) <span className="text-rose-500">*</span>
                          </label>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {sigFileName
                              ? `Selected: ${sigFileName}`
                              : 'Select a .png file of the handwritten signature.'}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/png,.png"
                            onChange={handlePngFileChange}
                            className="hidden"
                            id="signature-png-upload-input"
                          />
                          <label
                            htmlFor="signature-png-upload-input"
                            className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Choose .PNG File</span>
                          </label>
                        </div>
                      </div>

                      <label className="flex items-center gap-2 pt-2 border-t border-slate-100 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={autoRemoveWhiteBg}
                          onChange={(e) => setAutoRemoveWhiteBg(e.target.checked)}
                          className="rounded border-slate-300 text-[#056839] focus:ring-[#056839]"
                        />
                        <Sparkles className="w-3.5 h-3.5 text-[#056839]" />
                        <span className="text-xs font-semibold text-slate-700">
                          Automatically strip white / light background (ensures clean transparent PNG overlay)
                        </span>
                      </label>
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      {sigProcessedDataUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setSigRawDataUrl('');
                            setSigProcessedDataUrl('');
                            setSigFileName('');
                            if (fileInputRef.current) fileInputRef.current.value = '';
                          }}
                          className="px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg transition cursor-pointer"
                        >
                          Clear Image
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={isSaving || !sigProcessedDataUrl}
                        className="px-4 py-2 text-xs font-bold text-white bg-[#056839] hover:bg-[#04522d] rounded-lg shadow-2xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-4 h-4" />
                        <span>Save Official E-Signature</span>
                      </button>
                    </div>
                  </div>

                  {/* Right Column: Live Document Signatory Placement Preview */}
                  <div className="lg:col-span-5">
                    <div className="rounded-xl border border-slate-300 bg-white p-4 shadow-2xs">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-3">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Dispatch Slip Signatory Preview
                        </span>
                        <span className="text-[11px] font-semibold text-[#056839]">
                          Transparent Overlay
                        </span>
                      </div>

                      <div className="rounded-lg border border-dashed border-slate-300 bg-[#fcfcfc] px-4 py-5 text-center flex flex-col items-center justify-end min-h-[145px]">
                        {sigProcessedDataUrl ? (
                          <img
                            src={sigProcessedDataUrl}
                            alt="Signatory E-Signature Preview"
                            className="h-14 max-w-[230px] object-contain -mb-3.5 relative z-10 pointer-events-none select-none"
                          />
                        ) : (
                          <div className="h-12 flex items-center justify-center text-[11px] text-slate-400 italic mb-1">
                            [Transparent .PNG Signature Overlaps Here]
                          </div>
                        )}
                        <div className="font-bold uppercase tracking-wide text-xs text-slate-900 relative z-0">
                          {(isTopSignatoryAdmin ? sigOfficerName : currentOfficerFullName) || 'SIGNATORY FULL NAME'}
                        </div>
                        <div className="text-[11px] text-slate-700 leading-snug mt-0.5">
                          {(() => {
                            const previewPos = normalizeCanonicalPositionTitle(
                              isTopSignatoryAdmin ? sigPosition : currentUser.position
                            );
                            const previewOff = isTopSignatoryAdmin ? sigOffice : currentUser.office;
                            if (previewPos === 'Deputy Director General, FROO') {
                              return previewPos;
                            }
                            return `${previewPos}, ${previewOff}`;
                          })()}
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-2.5 leading-relaxed">
                        When clicking <strong>Recommending Approval</strong> or <strong>Approved by</strong> on a Dispatch Slip, this signature will be stamped directly above the printed name.
                      </p>
                    </div>
                  </div>
                </form>
              </div>
            ) : (
              <div className="p-4 sm:p-5 border-b border-slate-200 bg-amber-50/70 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-950">
                  <span className="font-bold">Signatory Authority Required:</span> Your current position (<strong>{normalizeCanonicalPositionTitle(currentUser.position)}</strong>) does not have dispatch signatory capacity. Only <strong>Deputy Director General, FROO</strong>, <strong>ODDG-FROO EA</strong>, <strong>Cluster Directors</strong>, <strong>Regional Supervisors</strong>, and <strong>REU - Area Supervisors</strong> can upload or manage dispatch e-signatures.
                </div>
              </div>
            )}

            {/* Registered E-Signatures Directory Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/50 text-slate-600 font-semibold">
                    <th className="py-3 px-4 sm:px-5">Signatory Officer</th>
                    <th className="py-3 px-3">Position</th>
                    <th className="py-3 px-3">Office / Region / Cluster</th>
                    <th className="py-3 px-3">Transparent Signature Preview</th>
                    <th className="py-3 px-4 sm:px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleSignatures.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-slate-400">
                        No e-signatures uploaded yet for this region filter. Upload a transparent .png signature above.
                      </td>
                    </tr>
                  ) : (
                    visibleSignatures.map((sig) => {
                      const canEditThis = canManageSignatureItem(sig);
                      return (
                        <tr key={sig.id} className="hover:bg-slate-50/80 transition">
                          <td className="py-3 px-4 sm:px-5 font-bold text-slate-900">
                            <div>{sig.officerName}</div>
                            {sig.userEmail && (
                              <div className="text-[11px] font-normal text-slate-400">
                                {sig.userEmail}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 font-semibold text-slate-700">
                            {sig.position}
                          </td>
                          <td className="py-3 px-3 text-slate-700">
                            <span className="inline-flex items-center gap-1.5">
                              <Building2 className="w-3.5 h-3.5 text-[#056839]" />
                              <span>{sig.office}</span>
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="inline-flex flex-col items-center justify-center px-3 py-1.5 rounded-lg border border-slate-200 bg-white min-w-[160px]">
                              <img
                                src={sig.signatureDataUrl}
                                alt={`${sig.officerName} signature`}
                                className="h-9 max-w-[150px] object-contain -mb-2 relative z-10 pointer-events-none select-none"
                              />
                              <span className="text-[9px] font-bold uppercase text-slate-700 tracking-tight">
                                {sig.officerName}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-4 sm:px-5 text-right whitespace-nowrap">
                            {canEditThis ? (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleLoadSignatureForEdit(sig)}
                                  className="p-1.5 text-slate-500 hover:text-[#056839] hover:bg-emerald-50 rounded-lg transition cursor-pointer"
                                  title="Replace or edit signature"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSignature(sig)}
                                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                                  title="Remove signature"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">Read-only</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
