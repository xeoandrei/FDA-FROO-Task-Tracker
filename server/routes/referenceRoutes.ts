import { Router } from 'express';
import { pool, getIsDatabaseAlive } from '../db';
import { authenticateToken, requireRoles, AuthenticatedRequest } from '../auth';
import { CATEGORIES, ORIGINS, OUTCOMES, FROO_OFFICES } from '../../src/data/offices';

const router = Router();

function getRoleSortWeight(role: string): number {
  switch (role) {
    case 'STANDARD':
    case 'RANK_AND_FILE':
      return 1;
    case 'REGIONAL_SUPERVISOR':
      return 2;
    case 'CLUSTER_DIRECTOR':
      return 3;
    case 'ADMIN':
      return 4;
    case 'SUPERADMIN':
      return 5;
    default:
      return 99;
  }
}

function normalizeServerPositions(positions: any[]): any[] {
  const mapped = (Array.isArray(positions) ? positions : DEFAULT_STAFF_POSITIONS)
    .map((p: any) => {
      const rawTitle = String(p?.title || '').trim();
      const lowerTitle = rawTitle.toLowerCase();
      const canonicalTitle =
        lowerTitle === 'oddg froo ea' || lowerTitle === 'oddg-froo ea'
          ? 'ODDG-FROO EA'
          : lowerTitle === 'deputy director general (ddg-froo)' ||
            lowerTitle === 'deputy director general, froo' ||
            lowerTitle === 'ddg-froo'
          ? 'Deputy Director General, FROO'
          : rawTitle;
      return {
        title: canonicalTitle,
        defaultRole: p?.defaultRole || 'STANDARD',
        selfRegisterAllowed:
          typeof p?.selfRegisterAllowed === 'boolean'
            ? p.selfRegisterAllowed
            : p?.defaultRole === 'STANDARD' || p?.defaultRole === 'REGIONAL_SUPERVISOR',
      };
    })
    .filter((p: any) => Boolean(p.title) && p.title.toLowerCase() !== 'it developer');

  const seenTitles = new Set<string>();
  const cleaned: any[] = [];
  for (const pos of mapped) {
    const key = pos.title.toLowerCase();
    if (!seenTitles.has(key)) {
      seenTitles.add(key);
      cleaned.push(pos);
    }
  }

  if (!cleaned.some((p) => p.title.toLowerCase() === 'reu - area supervisor')) {
    cleaned.push({
      title: 'REU - Area Supervisor',
      defaultRole: 'REGIONAL_SUPERVISOR',
      selfRegisterAllowed: true,
    });
  }
  if (!cleaned.some((p) => p.title.toLowerCase() === 'oddg-froo ea')) {
    cleaned.push({
      title: 'ODDG-FROO EA',
      defaultRole: 'ADMIN',
      selfRegisterAllowed: false,
    });
  }

  return cleaned.sort((a, b) => getRoleSortWeight(a.defaultRole) - getRoleSortWeight(b.defaultRole));
}

const DEFAULT_STAFF_POSITIONS = [
  {
    title: 'Food-Drug Regulation Officer (FDRO)',
    defaultRole: 'STANDARD',
    selfRegisterAllowed: true,
  },
  {
    title: 'Licensing Officer',
    defaultRole: 'STANDARD',
    selfRegisterAllowed: true,
  },
  {
    title: 'Information Officer',
    defaultRole: 'STANDARD',
    selfRegisterAllowed: true,
  },
  {
    title: 'Administrative',
    defaultRole: 'STANDARD',
    selfRegisterAllowed: true,
  },
  {
    title: 'Regional Supervisor',
    defaultRole: 'REGIONAL_SUPERVISOR',
    selfRegisterAllowed: true,
  },
  {
    title: 'REU - Area Supervisor',
    defaultRole: 'REGIONAL_SUPERVISOR',
    selfRegisterAllowed: true,
  },
  {
    title: 'Cluster Director',
    defaultRole: 'CLUSTER_DIRECTOR',
    selfRegisterAllowed: false,
  },
  {
    title: 'ODDG-FROO EA',
    defaultRole: 'ADMIN',
    selfRegisterAllowed: false,
  },
  {
    title: 'ODDG-FROO Staff',
    defaultRole: 'ADMIN',
    selfRegisterAllowed: false,
  },
  {
    title: 'Deputy Director General, FROO',
    defaultRole: 'ADMIN',
    selfRegisterAllowed: false,
  },
];

let memorySystemConfig: any = {
  categories: [...CATEGORIES],
  origins: [...ORIGINS],
  outcomes: [...OUTCOMES],
  positions: [...DEFAULT_STAFF_POSITIONS],
  offices: [...FROO_OFFICES],
  updatedAt: new Date().toISOString(),
  updatedBy: 'System Default',
};

async function ensureSystemConfigTable(): Promise<void> {
  if (!getIsDatabaseAlive()) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS system_configurations (
      config_key VARCHAR(64) NOT NULL,
      config_json LONGTEXT NOT NULL,
      updated_by VARCHAR(150) NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (config_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

export async function getLiveSystemConfig(): Promise<any> {
  try {
    if (getIsDatabaseAlive()) {
      await ensureSystemConfigTable();
      const [rows]: [any[], any] = await pool.query(
        'SELECT config_json, updated_by, updated_at FROM system_configurations WHERE config_key = ? LIMIT 1',
        ['GLOBAL_CONFIG']
      );

      if (rows.length > 0 && rows[0].config_json) {
        const parsed = JSON.parse(rows[0].config_json);
        memorySystemConfig = {
          ...memorySystemConfig,
          ...parsed,
          positions: normalizeServerPositions(parsed.positions),
          updatedBy: rows[0].updated_by || parsed.updatedBy || 'Superadmin',
          updatedAt: rows[0].updated_at || parsed.updatedAt || new Date().toISOString(),
        };
        return memorySystemConfig;
      }
    }
  } catch (err) {
    console.warn('getLiveSystemConfig fallback notice:', err);
  }
  memorySystemConfig.positions = normalizeServerPositions(memorySystemConfig.positions);
  return memorySystemConfig;
}

// GET /api/references/config - returns global dynamic dropdown configurations for all users
router.get('/config', async (_req, res) => {
  const cfg = await getLiveSystemConfig();
  res.json(cfg);
});

// PUT /api/references/config - updates global dynamic dropdown configurations (SUPERADMIN & ADMIN)
router.put(
  '/config',
  authenticateToken,
  requireRoles('SUPERADMIN', 'ADMIN'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const { categories, origins, outcomes, positions, offices } = req.body || {};
      const actorName = req.user
        ? `${req.user.firstName} ${req.user.lastName} (${req.user.email})`
        : 'Superadmin';

      const nextConfig = {
        categories:
          Array.isArray(categories) && categories.length > 0
            ? categories.map((c: any) => String(c).trim()).filter(Boolean)
            : memorySystemConfig.categories,
        origins:
          Array.isArray(origins) && origins.length > 0
            ? origins.map((o: any) => String(o).trim()).filter(Boolean)
            : memorySystemConfig.origins,
        outcomes:
          Array.isArray(outcomes) && outcomes.length > 0
            ? outcomes.map((o: any) => String(o).trim()).filter(Boolean)
            : memorySystemConfig.outcomes,
        positions: normalizeServerPositions(
          Array.isArray(positions) && positions.length > 0
            ? positions
            : memorySystemConfig.positions
        ),
        offices:
          Array.isArray(offices) && offices.length > 0
            ? offices
                .map((o: any) => ({
                  id: String(
                    o?.id ||
                      `office-${String(o?.code || '')
                        .toLowerCase()
                        .replace(/[^a-z0-9]/g, '-')}`
                  ),
                  code: String(o?.code || o?.shortLabel || '').trim(),
                  name: String(o?.name || o?.code || '').trim(),
                  shortLabel: String(o?.shortLabel || o?.code || '').trim(),
                  coverage: String(o?.coverage || '').trim(),
                  defaultPersonnel: Array.isArray(o?.defaultPersonnel) ? o.defaultPersonnel : [],
                }))
                .filter((o: any) => Boolean(o.code))
            : memorySystemConfig.offices,
        updatedAt: new Date().toISOString(),
        updatedBy: actorName,
      };

      memorySystemConfig = nextConfig;

      if (getIsDatabaseAlive()) {
        await ensureSystemConfigTable();
        await pool.query(
          `INSERT INTO system_configurations (config_key, config_json, updated_by)
           VALUES ('GLOBAL_CONFIG', ?, ?)
           ON DUPLICATE KEY UPDATE config_json = VALUES(config_json), updated_by = VALUES(updated_by)`,
          [JSON.stringify(nextConfig), actorName]
        );

        // Also ensure any new custom offices exist in the MySQL offices table so foreign keys never fail
        for (const off of nextConfig.offices) {
          const officeType = off.code.toUpperCase().includes('ODDG') ? 'CENTRAL' : 'REGIONAL';
          await pool
            .query(
              `INSERT IGNORE INTO offices (office_code, office_name, office_type, is_active)
               VALUES (?, ?, ?, 1)`,
              [off.code, off.name, officeType]
            )
            .catch(() => {});
        }

        if (req.user) {
          await pool
            .query(
              `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [
                'SYSTEM_CONFIG_UPDATED',
                req.user.id,
                req.user.email,
                req.user.role,
                `Superadmin updated live System Configurations (${nextConfig.categories.length} categories, ${nextConfig.origins.length} origins, ${nextConfig.positions.length} positions, ${nextConfig.outcomes.length} outcomes, ${nextConfig.offices.length} offices).`,
                'GLOBAL_CONFIG',
                'System Configuration',
              ]
            )
            .catch(() => {});
        }
      }

      res.json(nextConfig);
    } catch (error: any) {
      console.error('Update system config error:', error);
      res.status(500).json({ error: error?.message || 'Failed to save system configuration' });
    }
  }
);

// GET /api/references/clusters
router.get('/clusters', async (_req, res) => {
  try {
    const [rows]: [any[], any] = await pool.query('SELECT * FROM clusters ORDER BY cluster_code ASC');
    res.json(rows);
  } catch (error) {
    console.error('Fetch clusters error:', error);
    res.status(500).json({ error: 'Failed to retrieve clusters' });
  }
});

// GET /api/references/offices
router.get('/offices', async (_req, res) => {
  try {
    const [rows]: [any[], any] = await pool.query('SELECT * FROM offices WHERE is_active = 1 ORDER BY office_name ASC');
    res.json(rows);
  } catch (error) {
    console.error('Fetch offices error:', error);
    res.status(500).json({ error: 'Failed to retrieve offices' });
  }
});

// GET /api/references/roles
router.get('/roles', async (_req, res) => {
  try {
    const [rows]: [any[], any] = await pool.query('SELECT * FROM roles ORDER BY hierarchy_level ASC');
    res.json(rows);
  } catch (error) {
    console.error('Fetch roles error:', error);
    res.status(500).json({ error: 'Failed to retrieve roles' });
  }
});

// ==================== REGIONAL CONFIGURATION (DRIVERS, VEHICLES & E-SIGNATURES) ====================
const DEFAULT_SERVER_DRIVERS = [
  {
    id: 'drv-default-1',
    name: 'HANNIBAL C. ECOBEN',
    region: 'Region NCR',
    designation: 'Administrative Aide / Driver II',
    status: 'Active',
  },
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

const DEFAULT_SERVER_VEHICLES = [
  {
    id: 'veh-default-1',
    model: 'AVANZA',
    plateNumber: 'SAB 9141',
    region: 'Region NCR',
    status: 'Active',
  },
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

let memoryRegionalConfig: any = {
  drivers: [...DEFAULT_SERVER_DRIVERS],
  vehicles: [...DEFAULT_SERVER_VEHICLES],
  signatures: [],
  updatedAt: new Date().toISOString(),
  updatedBy: 'System Default',
};

export async function getLiveRegionalConfig(): Promise<any> {
  try {
    if (getIsDatabaseAlive()) {
      await ensureSystemConfigTable();
      const [rows]: [any[], any] = await pool.query(
        'SELECT config_json, updated_by, updated_at FROM system_configurations WHERE config_key = ? LIMIT 1',
        ['REGIONAL_CONFIG']
      );

      if (rows.length > 0 && rows[0].config_json) {
        const parsed = JSON.parse(rows[0].config_json);
        memoryRegionalConfig = {
          drivers: Array.isArray(parsed.drivers) ? parsed.drivers : memoryRegionalConfig.drivers,
          vehicles: Array.isArray(parsed.vehicles) ? parsed.vehicles : memoryRegionalConfig.vehicles,
          signatures: Array.isArray(parsed.signatures) ? parsed.signatures : memoryRegionalConfig.signatures || [],
          updatedBy: rows[0].updated_by || parsed.updatedBy || 'Regional Administrator',
          updatedAt: rows[0].updated_at || parsed.updatedAt || new Date().toISOString(),
        };
        return memoryRegionalConfig;
      }
    }
  } catch (err) {
    console.warn('getLiveRegionalConfig fallback notice:', err);
  }
  return memoryRegionalConfig;
}

// GET /api/references/regional-config - returns drivers, vehicles, and signatures roster for dispatch creation
router.get('/regional-config', async (_req, res) => {
  const cfg = await getLiveRegionalConfig();
  res.json(cfg);
});

// PUT /api/references/regional-config - updates drivers, vehicles, and signatures roster (SUPERADMIN, ADMIN, CLUSTER_DIRECTOR, REGIONAL_SUPERVISOR)
router.put(
  '/regional-config',
  authenticateToken,
  requireRoles('SUPERADMIN', 'ADMIN', 'CLUSTER_DIRECTOR', 'REGIONAL_SUPERVISOR'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const { drivers, vehicles, signatures } = req.body || {};
      const actorName = req.user
        ? `${req.user.firstName} ${req.user.lastName} (${req.user.office || req.user.role})`
        : 'Authorized Supervisor';

      const currentCfg = await getLiveRegionalConfig();

      const nextDrivers = Array.isArray(drivers)
        ? drivers
            .map((d: any, idx: number) => ({
              id: String(d?.id || `drv-${idx}-${Date.now()}`),
              name: String(d?.name || '')
                .trim()
                .toUpperCase(),
              region: String(d?.region || req.user?.office || 'Region NCR').trim(),
              designation: d?.designation ? String(d.designation).trim() : 'Driver',
              status: d?.status === 'Inactive' ? 'Inactive' : 'Active',
              updatedAt: d?.updatedAt || new Date().toISOString(),
              updatedBy: d?.updatedBy || actorName,
            }))
            .filter((d: any) => Boolean(d.name) && Boolean(d.region))
        : currentCfg.drivers;

      const nextVehicles = Array.isArray(vehicles)
        ? vehicles
            .map((v: any, idx: number) => ({
              id: String(v?.id || `veh-${idx}-${Date.now()}`),
              model: String(v?.model || '')
                .trim()
                .toUpperCase(),
              plateNumber: String(v?.plateNumber || '')
                .trim()
                .toUpperCase(),
              region: String(v?.region || req.user?.office || 'Region NCR').trim(),
              status: v?.status === 'Under Maintenance' ? 'Under Maintenance' : 'Active',
              updatedAt: v?.updatedAt || new Date().toISOString(),
              updatedBy: v?.updatedBy || actorName,
            }))
            .filter((v: any) => Boolean(v.model) && Boolean(v.plateNumber) && Boolean(v.region))
        : currentCfg.vehicles;

      const nextSignatures = Array.isArray(signatures)
        ? signatures
            .map((s: any, idx: number) => ({
              id: String(s?.id || `sig-${idx}-${Date.now()}`),
              userId: s?.userId ? String(s.userId).trim() : undefined,
              userEmail: s?.userEmail ? String(s.userEmail).trim().toLowerCase() : undefined,
              officerName: String(s?.officerName || '')
                .trim()
                .toUpperCase(),
              position: String(s?.position || 'Regional Supervisor').trim(),
              office: String(s?.office || req.user?.office || 'Region NCR').trim(),
              signatureDataUrl: String(s?.signatureDataUrl || '').trim(),
              updatedAt: s?.updatedAt || new Date().toISOString(),
              updatedBy: s?.updatedBy || actorName,
            }))
            .filter((s: any) => Boolean(s.officerName) && Boolean(s.signatureDataUrl))
        : currentCfg.signatures || [];

      const nextConfig = {
        drivers: nextDrivers,
        vehicles: nextVehicles,
        signatures: nextSignatures,
        updatedAt: new Date().toISOString(),
        updatedBy: actorName,
      };

      memoryRegionalConfig = nextConfig;

      if (getIsDatabaseAlive()) {
        await ensureSystemConfigTable();
        await pool.query(
          `INSERT INTO system_configurations (config_key, config_json, updated_by)
           VALUES ('REGIONAL_CONFIG', ?, ?)
           ON DUPLICATE KEY UPDATE config_json = VALUES(config_json), updated_by = VALUES(updated_by)`,
          [JSON.stringify(nextConfig), actorName]
        );

        if (req.user) {
          await pool
            .query(
              `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [
                'REGIONAL_CONFIG_UPDATED',
                req.user.id,
                req.user.email,
                req.user.role,
                `${actorName} updated Regional Configuration (${nextConfig.drivers.length} drivers, ${nextConfig.vehicles.length} vehicles, ${nextConfig.signatures.length} e-signatures).`,
                'REGIONAL_CONFIG',
                'Regional Configuration',
              ]
            )
            .catch(() => {});
        }
      }

      res.json(nextConfig);
    } catch (error: any) {
      console.error('Update regional config error:', error);
      res.status(500).json({ error: error?.message || 'Failed to save regional configuration' });
    }
  }
);

export default router;
