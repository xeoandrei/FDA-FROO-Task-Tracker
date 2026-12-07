import { useState, useEffect } from 'react';
import { doesRegionMatch } from './taskAuthorization';

export const CANONICAL_REGION_ORDER: string[] = [
  'Region 1',
  'Region 2',
  'Region 3',
  'Region CAR',
  'Region 4A',
  'Region 4B',
  'Region NCR',
  'Region 5',
  'Region 6',
  'Region 7',
  'Region 8',
  'Region 10',
  'Region 11',
  'Region 13',
  'Region 9',
  'Region 12 / BARMM',
  'ODDG-FROO',
  'FDA Centers',
  'LSSC',
  'CSL',
  'PPO',
];

export function getRegionSortIndex(region: string): number {
  const idx = CANONICAL_REGION_ORDER.findIndex((canonical) =>
    doesRegionMatch(region, canonical)
  );
  return idx === -1 ? 999 : idx;
}

export interface RegionalDriverItem {
  id: string;
  name: string;
  region: string;
  designation?: string;
  status: 'Active' | 'Inactive';
  updatedAt?: string;
  updatedBy?: string;
}

export interface RegionalVehicleItem {
  id: string;
  model: string;
  plateNumber: string;
  region: string;
  status: 'Active' | 'Under Maintenance';
  updatedAt?: string;
  updatedBy?: string;
}

export interface RegionalSignatureItem {
  id: string;
  userId?: string;
  userEmail?: string;
  officerName: string;
  position: string;
  office: string;
  signatureDataUrl: string;
  updatedAt?: string;
  updatedBy?: string;
}

export const ELIGIBLE_SIGNATURE_POSITIONS: string[] = [
  'Regional Supervisor',
  'REU - Area Supervisor',
  'Cluster Director',
  'ODDG-FROO EA',
  'Deputy Director General (DDG-FROO)',
];

export interface RegionalConfigData {
  drivers: RegionalDriverItem[];
  vehicles: RegionalVehicleItem[];
  signatures: RegionalSignatureItem[];
  updatedAt?: string;
  updatedBy?: string;
}

const REGIONAL_CONFIG_STORAGE_KEY = 'froo_regional_config_v1';

export const DEFAULT_REGIONAL_DRIVERS: RegionalDriverItem[] = [
  {
    id: 'drv-default-2',
    name: 'ROBERTO M. DELA CRUZ',
    region: 'Region 1',
    designation: 'Driver II',
    status: 'Active',
  },
  {
    id: 'drv-default-3',
    name: 'ERNESTO L. BAUTISTA',
    region: 'Region 2',
    designation: 'Driver II',
    status: 'Active',
  },
  {
    id: 'drv-default-4',
    name: 'ARMANDO P. SANTOS',
    region: 'Region 3',
    designation: 'Driver II',
    status: 'Active',
  },
  {
    id: 'drv-default-5',
    name: 'DANILO G. GARCIA',
    region: 'Region CAR',
    designation: 'Driver II',
    status: 'Active',
  },
  {
    id: 'drv-default-6',
    name: 'RICARDO T. MENDOZA',
    region: 'Region 4A',
    designation: 'Driver II',
    status: 'Active',
  },
  {
    id: 'drv-default-1',
    name: 'HANNIBAL C. ECOBEN',
    region: 'Region NCR',
    designation: 'Administrative Aide / Driver II',
    status: 'Active',
  },
  {
    id: 'drv-default-7',
    name: 'FERDINAND R. REYES',
    region: 'Region 7',
    designation: 'Driver II',
    status: 'Active',
  },
  {
    id: 'drv-default-8',
    name: 'EDGARDO V. RAMOS',
    region: 'Region 11',
    designation: 'Driver II',
    status: 'Active',
  },
  {
    id: 'drv-default-9',
    name: 'NELSON A. AQUINO',
    region: 'ODDG-FROO',
    designation: 'Executive Driver',
    status: 'Active',
  },
];

export const DEFAULT_REGIONAL_VEHICLES: RegionalVehicleItem[] = [
  {
    id: 'veh-default-2',
    model: 'TOYOTA INNOVA',
    plateNumber: 'SAA 4821',
    region: 'Region 1',
    status: 'Active',
  },
  {
    id: 'veh-default-3',
    model: 'TOYOTA HILUX',
    plateNumber: 'SAB 2310',
    region: 'Region 2',
    status: 'Active',
  },
  {
    id: 'veh-default-4',
    model: 'MITSUBISHI L300',
    plateNumber: 'SAC 1190',
    region: 'Region 3',
    status: 'Active',
  },
  {
    id: 'veh-default-5',
    model: 'ISUZU D-MAX',
    plateNumber: 'SAD 7742',
    region: 'Region CAR',
    status: 'Active',
  },
  {
    id: 'veh-default-6',
    model: 'TOYOTA HIACE',
    plateNumber: 'SAE 5501',
    region: 'Region 4A',
    status: 'Active',
  },
  {
    id: 'veh-default-1',
    model: 'AVANZA',
    plateNumber: 'SAB 9141',
    region: 'Region NCR',
    status: 'Active',
  },
  {
    id: 'veh-default-7',
    model: 'TOYOTA AVANZA',
    plateNumber: 'SAF 3088',
    region: 'Region 7',
    status: 'Active',
  },
  {
    id: 'veh-default-8',
    model: 'NISSAN URVAN',
    plateNumber: 'SAG 6412',
    region: 'Region 11',
    status: 'Active',
  },
  {
    id: 'veh-default-9',
    model: 'TOYOTA INNOVA',
    plateNumber: 'SBA 1004',
    region: 'ODDG-FROO',
    status: 'Active',
  },
];

/**
 * Formats a registered vehicle item into the official Dispatch Slip string:
 * e.g. model="AVANZA", plateNumber="SAB 9141" -> "AVANZA SAB 9141"
 */
export function formatVehicleDispatchLabel(vehicle: Pick<RegionalVehicleItem, 'model' | 'plateNumber'>): string {
  const model = (vehicle.model || '').trim().toUpperCase();
  const plate = (vehicle.plateNumber || '').trim().toUpperCase();
  if (model && plate) return `${model} ${plate}`;
  return model || plate || 'N/A (COMMUTE)';
}

/**
 * Helper to look up a signatory's transparent PNG signature by userEmail, userId, officerName, or position+office
 */
export function findSignatureForOfficer(
  signatures: RegionalSignatureItem[] | undefined,
  criteria: {
    userId?: string;
    userEmail?: string;
    officerName?: string;
    position?: string;
    office?: string;
  }
): RegionalSignatureItem | undefined {
  if (!Array.isArray(signatures) || signatures.length === 0) return undefined;

  if (criteria.userId) {
    const byId = signatures.find((s) => s.userId && s.userId === criteria.userId);
    if (byId) return byId;
  }

  if (criteria.userEmail) {
    const normEmail = criteria.userEmail.trim().toLowerCase();
    const byEmail = signatures.find(
      (s) => s.userEmail && s.userEmail.trim().toLowerCase() === normEmail
    );
    if (byEmail) return byEmail;
  }

  if (criteria.officerName) {
    const normTarget = criteria.officerName
      .replace(/[^A-Za-z0-9\s]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
    if (normTarget) {
      const byExactName = signatures.find((s) => {
        const normSigName = (s.officerName || '')
          .replace(/[^A-Za-z0-9\s]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .toUpperCase();
        return (
          normSigName === normTarget ||
          normTarget.includes(normSigName) ||
          normSigName.includes(normTarget)
        );
      });
      if (byExactName) return byExactName;
    }
  }

  if (criteria.position && criteria.office) {
    const normPos = criteria.position.trim().toLowerCase();
    const byPosAndOffice = signatures.find(
      (s) =>
        s.position.trim().toLowerCase() === normPos &&
        (doesRegionMatch(s.office, criteria.office!) ||
          s.office.trim().toLowerCase() === criteria.office!.trim().toLowerCase())
    );
    if (byPosAndOffice) return byPosAndOffice;
  }

  return undefined;
}

export function getDefaultRegionalConfig(): RegionalConfigData {
  return {
    drivers: DEFAULT_REGIONAL_DRIVERS.map((d) => ({ ...d })),
    vehicles: DEFAULT_REGIONAL_VEHICLES.map((v) => ({ ...v })),
    signatures: [],
  };
}

export function normalizeRegionalConfig(
  raw: Partial<RegionalConfigData> | null | undefined
): RegionalConfigData {
  const defaults = getDefaultRegionalConfig();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const drivers: RegionalDriverItem[] = (Array.isArray(raw.drivers)
    ? raw.drivers
        .map((d: any, idx: number) => ({
          id: String(d?.id || `drv-${idx}-${Date.now()}`),
          name: String(d?.name || '')
            .trim()
            .toUpperCase(),
          region: String(d?.region || 'Region NCR').trim(),
          designation: d?.designation ? String(d.designation).trim() : 'Driver',
          status: (d?.status === 'Inactive' ? 'Inactive' : 'Active') as 'Active' | 'Inactive',
          updatedAt: d?.updatedAt,
          updatedBy: d?.updatedBy,
        }))
        .filter((d) => Boolean(d.name) && Boolean(d.region))
    : defaults.drivers
  ).sort((a, b) => {
    const regDiff = getRegionSortIndex(a.region) - getRegionSortIndex(b.region);
    if (regDiff !== 0) return regDiff;
    return a.name.localeCompare(b.name);
  });

  const vehicles: RegionalVehicleItem[] = (Array.isArray(raw.vehicles)
    ? raw.vehicles
        .map((v: any, idx: number) => ({
          id: String(v?.id || `veh-${idx}-${Date.now()}`),
          model: String(v?.model || '')
            .trim()
            .toUpperCase(),
          plateNumber: String(v?.plateNumber || '')
            .trim()
            .toUpperCase(),
          region: String(v?.region || 'Region NCR').trim(),
          status: (
            v?.status === 'Under Maintenance' ? 'Under Maintenance' : 'Active'
          ) as 'Active' | 'Under Maintenance',
          updatedAt: v?.updatedAt,
          updatedBy: v?.updatedBy,
        }))
        .filter((v) => Boolean(v.model) && Boolean(v.plateNumber) && Boolean(v.region))
    : defaults.vehicles
  ).sort((a, b) => {
    const regDiff = getRegionSortIndex(a.region) - getRegionSortIndex(b.region);
    if (regDiff !== 0) return regDiff;
    return `${a.model} ${a.plateNumber}`.localeCompare(`${b.model} ${b.plateNumber}`);
  });

  const signatures: RegionalSignatureItem[] = (Array.isArray(raw.signatures)
    ? raw.signatures
        .map((s: any, idx: number) => ({
          id: String(s?.id || `sig-${idx}-${Date.now()}`),
          userId: s?.userId ? String(s.userId).trim() : undefined,
          userEmail: s?.userEmail ? String(s.userEmail).trim().toLowerCase() : undefined,
          officerName: String(s?.officerName || '')
            .trim()
            .toUpperCase(),
          position:
            String(s?.position || '').trim().toLowerCase() === 'oddg froo ea'
              ? 'ODDG-FROO EA'
              : String(s?.position || 'Regional Supervisor').trim(),
          office: String(s?.office || 'Region NCR').trim(),
          signatureDataUrl: String(s?.signatureDataUrl || '').trim(),
          updatedAt: s?.updatedAt,
          updatedBy: s?.updatedBy,
        }))
        .filter((s) => Boolean(s.officerName) && Boolean(s.signatureDataUrl))
    : []
  ).sort((a, b) => {
    const regDiff = getRegionSortIndex(a.office) - getRegionSortIndex(b.office);
    if (regDiff !== 0) return regDiff;
    return a.officerName.localeCompare(b.officerName);
  });

  return {
    drivers,
    vehicles,
    signatures,
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
  };
}

export function getStoredRegionalConfig(): RegionalConfigData {
  try {
    const raw = localStorage.getItem(REGIONAL_CONFIG_STORAGE_KEY);
    if (!raw) return getDefaultRegionalConfig();
    const parsed = JSON.parse(raw);
    return normalizeRegionalConfig(parsed);
  } catch {
    return getDefaultRegionalConfig();
  }
}

export function saveStoredRegionalConfig(config: RegionalConfigData): RegionalConfigData {
  const normalized = normalizeRegionalConfig(config);
  try {
    localStorage.setItem(REGIONAL_CONFIG_STORAGE_KEY, JSON.stringify(normalized));
    window.dispatchEvent(new CustomEvent('froo-regional-config-updated', { detail: normalized }));
  } catch (err) {
    console.warn('Could not save regional config to localStorage:', err);
  }
  return normalized;
}

export function useRegionalConfig(): [
  RegionalConfigData,
  React.Dispatch<React.SetStateAction<RegionalConfigData>>
] {
  const [config, setConfig] = useState<RegionalConfigData>(() => getStoredRegionalConfig());

  useEffect(() => {
    const handleUpdate = (e: Event) => {
      const custom = e as CustomEvent<RegionalConfigData>;
      if (custom.detail) {
        setConfig(normalizeRegionalConfig(custom.detail));
      } else {
        setConfig(getStoredRegionalConfig());
      }
    };

    window.addEventListener('froo-regional-config-updated', handleUpdate);
    return () => {
      window.removeEventListener('froo-regional-config-updated', handleUpdate);
    };
  }, []);

  return [config, setConfig];
}
