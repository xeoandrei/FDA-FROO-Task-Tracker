import React, { useState, useMemo, useEffect } from 'react';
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
  formatVehicleDispatchLabel,
  getRegionSortIndex,
} from '../utils/regionalConfigStorage';
import { doesRegionMatch } from '../utils/taskAuthorization';
import { logSystemAction } from '../utils/authStorage';
import { api } from '../api/client';

interface RegionalConfigModuleProps {
  currentUser: UserAccount;
  allowedRegions: string[];
  onShowToast: (msg: string) => void;
}

type RegionalConfigTabKey = 'DRIVERS' | 'VEHICLES';

export const RegionalConfigModule: React.FC<RegionalConfigModuleProps> = ({
  currentUser,
  allowedRegions,
  onShowToast,
}) => {
  const [systemConfig] = useSystemConfig();
  const [regionalConfig, setRegionalConfig] = useRegionalConfig();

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

  if (!isAuthorizedRole) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-8 text-center max-w-lg mx-auto my-12">
        <AlertCircle className="w-8 h-8 text-rose-600 mx-auto mb-2" />
        <h3 className="text-base font-bold text-slate-900">Supervisor or Admin Access Required</h3>
        <p className="text-xs text-slate-500 mt-1">
          Only Regional Supervisors, Cluster Directors, and ODDG-FROO Administrators can view or modify Regional Configurations.
        </p>
      </div>
    );
  }

  const isRegionAuthorized = (regionCode: string): boolean => {
    if (isGlobalAdmin) return true;
    return authorizedOffices.some(
      (o) => doesRegionMatch(o.code, regionCode) || doesRegionMatch(o.name, regionCode)
    );
  };

  const matchesActiveScope = (itemRegion: string): boolean => {
    if (!isRegionAuthorized(itemRegion)) return false;
    if (selectedRegionScope === 'ALL_AUTHORIZED') return true;
    return doesRegionMatch(itemRegion, selectedRegionScope);
  };

  // Filtered Drivers & Vehicles in the user's jurisdiction and active filter, sorted by canonical region order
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

  // Total counts in authorized jurisdiction
  const totalAuthorizedDriversCount = useMemo(
    () => regionalConfig.drivers.filter((d) => isRegionAuthorized(d.region)).length,
    [regionalConfig.drivers, authorizedOffices]
  );

  const totalAuthorizedVehiclesCount = useMemo(
    () => regionalConfig.vehicles.filter((v) => isRegionAuthorized(v.region)).length,
    [regionalConfig.vehicles, authorizedOffices]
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
            <span>Reflects immediately in Dispatch Slip Driver &amp; Vehicle dropdowns</span>
          </div>

          <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            <Sliders className="w-5 h-5 text-[#056839]" />
            <span>Regional Configuration</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 max-w-3xl leading-relaxed">
            Register and maintain official Regional Field Office drivers, service vehicles (Model and Plate Number), and regional operational resources used when generating official travel dispatch orders.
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
                : 'Search model, plate number, or region...'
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
                Registered drivers appear in the Driver selection dropdown when creating a Dispatch Slip for their assigned Regional Field Office.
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
    </div>
  );
};
