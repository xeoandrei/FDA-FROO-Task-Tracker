import { Router } from 'express';
import { pool } from '../db';
import { hashPassword, comparePassword, generateToken, authenticateToken, AuthenticatedRequest } from '../auth';
import { sendAccountRegistrationEmails } from '../services/emailService';
import { getLiveSystemConfig } from './referenceRoutes';

const router = Router();

// Allowed demo usernames (strictly from seed accounts)
const ALLOWED_DEMO_USERS = new Set([
  'amldelgado',
  'atty.franklin',
  'atty.ton',
  'ton.froo',
  'director.gomel',
  'director.slc',
  'sup.ncr',
  'sup.r4a',
  'juan.fdro',
  'maria.fdro',
  'anthonette.fdro',
  'carlos.lo',
  'gemma.io',
]);

// Helper to normalize and resolve office code and cluster code against database
async function resolveOfficeAndCluster(officeInput: string): Promise<{ officeCode: string; clusterCode: string | null } | null> {
  const trimmed = (officeInput || '').trim();
  if (!trimmed) return null;

  // 1. Direct match on office_code or office_name
  const [rows]: [any[], any] = await pool.query(
    `SELECT office_code, cluster_code FROM offices WHERE office_code = ? OR office_name = ? LIMIT 1`,
    [trimmed, trimmed]
  );
  if (rows.length > 0) {
    return { officeCode: rows[0].office_code, clusterCode: rows[0].cluster_code || null };
  }

  // 2. Handle common variations
  if (trimmed.toUpperCase() === 'NCR' || trimmed.toLowerCase() === 'region-ncr') {
    const [ncrRows]: [any[], any] = await pool.query(
      `SELECT office_code, cluster_code FROM offices WHERE office_code = 'Region NCR' LIMIT 1`
    );
    if (ncrRows.length > 0) {
      return { officeCode: ncrRows[0].office_code, clusterCode: ncrRows[0].cluster_code || null };
    }
  }

  if (trimmed.toUpperCase() === 'CAR' || trimmed.toLowerCase() === 'region car') {
    const [carRows]: [any[], any] = await pool.query(
      `SELECT office_code, cluster_code FROM offices WHERE office_code = 'CAR' LIMIT 1`
    );
    if (carRows.length > 0) {
      return { officeCode: carRows[0].office_code, clusterCode: carRows[0].cluster_code || null };
    }
  }

  // 3. Prefix match if user passed e.g. "Region 4A"
  const [likeRows]: [any[], any] = await pool.query(
    `SELECT office_code, cluster_code FROM offices WHERE office_name LIKE ? LIMIT 1`,
    [`%${trimmed}%`]
  );
  if (likeRows.length > 0) {
    return { officeCode: likeRows[0].office_code, clusterCode: likeRows[0].cluster_code || null };
  }

  // 4. Check if office was dynamically added by Superadmin in System Configuration
  const liveConfig = await getLiveSystemConfig();
  const matchedDynamicOffice = Array.isArray(liveConfig?.offices)
    ? liveConfig.offices.find(
        (o: any) =>
          String(o?.code || '').toLowerCase() === trimmed.toLowerCase() ||
          String(o?.name || '').toLowerCase() === trimmed.toLowerCase() ||
          String(o?.shortLabel || '').toLowerCase() === trimmed.toLowerCase()
      )
    : null;

  if (matchedDynamicOffice) {
    const officeCode = String(matchedDynamicOffice.code).trim();
    const officeName = String(matchedDynamicOffice.name || officeCode).trim();
    const officeType = officeCode.toUpperCase().includes('ODDG') ? 'CENTRAL' : 'REGIONAL';
    await pool
      .query(
        `INSERT IGNORE INTO offices (office_code, office_name, office_type, is_active) VALUES (?, ?, ?, 1)`,
        [officeCode, officeName, officeType]
      )
      .catch(() => {});
    return { officeCode, clusterCode: null };
  }

  return null;
}

// POST /api/auth/register - Public staff account registration (persists to MySQL)
router.post('/register', async (req, res) => {
  try {
    const { username, email, password, firstName, middleInitial, lastName, position, office } = req.body;

    // Validate required fields
    if (!username || !email || !password || !firstName || !lastName || !position || !office) {
      return res.status(400).json({
        error: 'Please complete all required fields: username, email, password, first name, last name, position, and regional office.',
      });
    }

    const trimmedEmail = email.trim().toLowerCase();
    const trimmedUsername = username.trim().toLowerCase();

    // Enforce official FDA email domain
    if (!/^[a-zA-Z0-9._%+-]+@fda\.gov\.ph$/.test(trimmedEmail)) {
      return res.status(400).json({
        error: 'Only official FDA email addresses ending with @fda.gov.ph are permitted for staff registration.',
      });
    }

    // Enforce password minimum length
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    // Check live dynamic positions configured by Superadmin
    const liveConfig = await getLiveSystemConfig();
    const matchedPos = Array.isArray(liveConfig?.positions)
      ? liveConfig.positions.find(
          (p: any) => String(p?.title || '').trim().toLowerCase() === position.trim().toLowerCase()
        )
      : null;

    // Role-based privilege protection:
    // Reject self-assignment to SUPERADMIN, ADMIN, or CLUSTER_DIRECTOR via public registration
    const isOddgOffice = office.trim().toUpperCase() === 'ODDG-FROO' || office.toLowerCase().includes('oddg-froo');
    const isExecutivePosition =
      position.includes('Deputy Director General') ||
      position.includes('ODDG-FROO Staff') ||
      position === 'Cluster Director' ||
      (matchedPos &&
        (matchedPos.selfRegisterAllowed === false ||
          matchedPos.defaultRole === 'ADMIN' ||
          matchedPos.defaultRole === 'CLUSTER_DIRECTOR' ||
          matchedPos.defaultRole === 'SUPERADMIN'));

    if (isOddgOffice || isExecutivePosition || trimmedEmail === 'amldelgado@fda.gov.ph') {
      return res.status(403).json({
        error: 'Privileged accounts (ODDG-FROO Executive, Superadmin, and Cluster Director) cannot be self-created via public registration. Please contact an ODDG-FROO Administrator.',
      });
    }

    // Validate and resolve office & cluster against MySQL offices table
    const resolvedOffice = await resolveOfficeAndCluster(office);
    if (!resolvedOffice) {
      return res.status(400).json({
        error: `Selected regional office "${office}" is not recognized in the database registry.`,
      });
    }

    // Server-enforced RBAC role from Superadmin position mapping (Regional Supervisors get REGIONAL_SUPERVISOR; field staff get STANDARD)
    let assignedRole = 'STANDARD';
    if (
      position === 'Regional Supervisor' ||
      matchedPos?.defaultRole === 'REGIONAL_SUPERVISOR'
    ) {
      assignedRole = 'REGIONAL_SUPERVISOR';
    }

    // Check for duplicate email in MySQL
    const [existingEmail]: [any[], any] = await pool.query(
      'SELECT id FROM users WHERE LOWER(email) = ?',
      [trimmedEmail]
    );
    if (existingEmail.length > 0) {
      return res.status(409).json({ error: 'An account with this official FDA email already exists.' });
    }

    // Check for duplicate username in MySQL
    const [existingUsername]: [any[], any] = await pool.query(
      'SELECT id FROM users WHERE LOWER(username) = ?',
      [trimmedUsername]
    );
    if (existingUsername.length > 0) {
      return res.status(409).json({ error: 'This username is already taken. Please choose another.' });
    }

    // Generate secure bcrypt hash (never store plaintext)
    const passwordHash = await hashPassword(password);
    const id = `usr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const formattedMI = middleInitial?.trim()
      ? middleInitial.trim().endsWith('.')
        ? middleInitial.trim().toUpperCase()
        : `${middleInitial.trim().toUpperCase()}.`
      : null;

    // Persist to MySQL users table with is_active = 0 (Pending Approval)
    await pool.query(
      `INSERT INTO users (id, username, email, password_hash, first_name, middle_initial, last_name, position, role_code, office_code, cluster_code, is_active, last_activity)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      [
        id,
        trimmedUsername,
        trimmedEmail,
        passwordHash,
        firstName.trim(),
        formattedMI,
        lastName.trim(),
        position.trim(),
        assignedRole,
        resolvedOffice.officeCode,
        resolvedOffice.clusterCode,
        'Awaiting Administrator Approval',
      ]
    );

    // Audit log in system_audit_logs
    try {
      await pool.query(
        `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          'USER_REGISTERED',
          id,
          trimmedEmail,
          assignedRole,
          `Staff registered account: ${firstName.trim()} ${lastName.trim()} (${position.trim()}) under ${resolvedOffice.officeCode}. Awaiting administrator approval.`,
          id,
          `${firstName.trim()} ${lastName.trim()}`,
        ]
      );
    } catch (auditErr) {
      console.warn('Audit log write warning:', auditErr);
    }

    // Format safe response (password_hash is NEVER returned)
    const safeUser = {
      id,
      username: trimmedUsername,
      email: trimmedEmail,
      firstName: firstName.trim(),
      middleInitial: formattedMI || '',
      lastName: lastName.trim(),
      position: position.trim(),
      office: resolvedOffice.officeCode,
      cluster: resolvedOffice.clusterCode,
      role: assignedRole,
      status: 'pending' as const,
      createdAt: new Date().toISOString(),
      lastActivity: 'Awaiting Administrator Approval',
    };

    // Trigger non-blocking registration confirmation email to applicant + alert to oddgfroo@fda.gov.ph
    sendAccountRegistrationEmails({
      firstName: safeUser.firstName,
      lastName: safeUser.lastName,
      username: safeUser.username,
      email: safeUser.email,
      position: safeUser.position,
      office: safeUser.office,
    }).catch((err) => console.warn('Registration email notice:', err));

    res.status(201).json({
      message: `Staff account for ${safeUser.firstName} ${safeUser.lastName} submitted successfully! Your account is pending review and approval by the Superadmin or an ODDG-FROO Administrator in the User & Access panel before you can sign in.`,
      user: safeUser,
    });
  } catch (error: any) {
    console.error('Registration error:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'A user with this email or username already exists' });
    }
    res.status(500).json({ error: 'Internal server error while creating user in database' });
  }
});

// POST /api/auth/demo-login - Controlled Instant Demo Login through backend
router.post('/demo-login', async (req, res) => {
  try {
    if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DEMO_LOGIN !== 'true') {
      return res.status(403).json({ error: 'Instant demo login is disabled in production environments.' });
    }

    const { username } = req.body;
    if (!username) {
      return res.status(400).json({ error: 'Demo username is required' });
    }

    const trimmed = username.trim().toLowerCase();
    if (!ALLOWED_DEMO_USERS.has(trimmed)) {
      return res.status(403).json({ error: `User "${username}" is not an authorized demo persona.` });
    }

    const [rows]: [any[], any] = await pool.query(
      `SELECT u.id, u.username, u.email, u.first_name, u.middle_initial, u.last_name,
              u.position, u.role_code, u.office_code, u.cluster_code, u.is_active, u.last_login_at, u.last_activity
       FROM users u
       WHERE LOWER(u.username) = ? LIMIT 1`,
      [trimmed]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: `Demo user "${username}" not found in database. Please run initial seed.` });
    }

    const userRow = rows[0];
    if (!userRow.is_active) {
      return res.status(403).json({ error: 'This demo account is currently deactivated.' });
    }

    const sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    // Update last login and bind single active session in MySQL
    await pool.query(
      'UPDATE users SET last_login_at = NOW(), last_activity = ?, active_session_id = ?, session_updated_at = NOW() WHERE id = ?',
      ['Active in demo session', sessionId, userRow.id]
    );

    const tokenPayload = {
      id: userRow.id,
      email: userRow.email,
      role: userRow.role_code,
      office: userRow.office_code,
      firstName: userRow.first_name,
      lastName: userRow.last_name,
      sessionId,
    };

    const token = generateToken(tokenPayload);

    const user = {
      id: userRow.id,
      username: userRow.username,
      email: userRow.email,
      firstName: userRow.first_name,
      middleInitial: userRow.middle_initial || '',
      lastName: userRow.last_name,
      position: userRow.position,
      office: userRow.office_code,
      cluster: userRow.cluster_code,
      role: userRow.role_code,
      status: 'active' as const,
      createdAt: userRow.created_at,
      lastLogin: new Date().toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      lastActivity: 'Active in demo session',
    };

    try {
      await pool.query(
        `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description)
         VALUES (?, ?, ?, ?, ?)`,
        ['USER_LOGIN', user.id, user.email, user.role, `Demo login authenticated for ${user.firstName} ${user.lastName} (${user.role}).`]
      );
    } catch (auditErr) {
      console.warn('Audit log write warning:', auditErr);
    }

    res.json({ token, sessionId, user });
  } catch (error) {
    console.error('Demo login error:', error);
    res.status(500).json({ error: 'Failed to authenticate demo session' });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const trimmedEmail = email.trim().toLowerCase();

    const [rows]: [any[], any] = await pool.query(
      `SELECT u.id, u.username, u.email, u.password_hash, u.first_name, u.middle_initial, u.last_name,
              u.position, u.role_code, u.office_code, u.cluster_code, u.is_active, u.last_login_at, u.last_activity,
              u.active_session_id, u.session_updated_at,
              o.office_name, r.role_name
       FROM users u
       LEFT JOIN offices o ON u.office_code = o.office_code
       LEFT JOIN roles r ON u.role_code = r.role_code
       WHERE LOWER(u.email) = ? OR LOWER(u.username) = ?`,
      [trimmedEmail, trimmedEmail]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email/username or password' });
    }

    const userRow = rows[0];

    if (!userRow.is_active) {
      if (userRow.last_activity && userRow.last_activity.toLowerCase().includes('awaiting')) {
        return res.status(403).json({
          error: 'Your account registration is currently pending approval by the Superadmin or an ODDG-FROO Administrator in the User & Access panel. Please wait for approval before signing in.',
        });
      }
      return res.status(403).json({ error: 'Your account has been deactivated. Please contact an administrator.' });
    }

    const passwordMatch = await comparePassword(password, userRow.password_hash);
    if (!passwordMatch) {
      return res.status(401).json({ error: 'Invalid email/username or password' });
    }

    const previousSessionId = userRow.active_session_id ? String(userRow.active_session_id).trim() : '';
    const hadPreviousActiveSession =
      Boolean(previousSessionId) &&
      previousSessionId !== 'SIGNED_OUT' &&
      previousSessionId !== 'FORCED_LOGOUT';

    const sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    // Update last login timestamp and overwrite active_session_id (kicks any previous device/browser session)
    await pool.query(
      'UPDATE users SET last_login_at = NOW(), last_activity = ?, active_session_id = ?, session_updated_at = NOW() WHERE id = ?',
      ['Active in session', sessionId, userRow.id]
    );

    const isSuper = userRow.id === 'usr-superadmin' || (userRow.email && userRow.email.toLowerCase() === 'amldelgado@fda.gov.ph');
    const resolvedFirstName = isSuper ? 'Andrei Manuel' : userRow.first_name;
    const resolvedMiddleInitial = isSuper ? 'L.' : (userRow.middle_initial || '');
    const resolvedLastName = isSuper ? 'Delgado' : userRow.last_name;
    const rawLoginPos = String(userRow.position || '').trim();
    const lowerLoginPos = rawLoginPos.toLowerCase();
    const resolvedPosition = isSuper
      ? 'IT Developer'
      : lowerLoginPos === 'oddg froo ea'
      ? 'ODDG-FROO EA'
      : lowerLoginPos === 'deputy director general (ddg-froo)' || lowerLoginPos === 'ddg-froo'
      ? 'Deputy Director General, FROO'
      : rawLoginPos;

    // Build payload and token
    const tokenPayload = {
      id: userRow.id,
      email: userRow.email,
      role: userRow.role_code,
      office: userRow.office_code,
      firstName: resolvedFirstName,
      lastName: resolvedLastName,
      sessionId,
    };

    const token = generateToken(tokenPayload);

    // Format response aligned with UserAccount
    const user = {
      id: userRow.id,
      username: userRow.username || userRow.email.split('@')[0],
      email: userRow.email,
      firstName: resolvedFirstName,
      middleInitial: resolvedMiddleInitial,
      lastName: resolvedLastName,
      position: resolvedPosition,
      office: userRow.office_code,
      cluster: userRow.cluster_code,
      role: userRow.role_code,
      status: userRow.is_active ? 'active' : 'deactivated',
      createdAt: userRow.created_at,
      lastLogin: new Date().toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      lastActivity: 'Active in session',
    };

    // Log to system_audit_logs
    try {
      if (hadPreviousActiveSession) {
        await pool.query(
          `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description)
           VALUES (?, ?, ?, ?, ?)`,
          [
            'SESSION_REPLACED',
            user.id,
            user.email,
            user.role,
            `Concurrent login limit enforced for ${user.firstName} ${user.lastName}: previous active session on another browser/device was terminated.`,
          ]
        );
      }
      await pool.query(
        `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description)
         VALUES (?, ?, ?, ?, ?)`,
        ['USER_LOGIN', user.id, user.email, user.role, `User ${user.firstName} ${user.lastName} signed into the system.`]
      );
    } catch (auditErr) {
      console.warn('Audit log write warning:', auditErr);
    }

    res.json({ token, sessionId, user, displacedPreviousSession: hadPreviousActiveSession });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal server authentication error' });
  }
});

// POST /api/auth/change-password - Change logged-in user's account password
router.post('/change-password', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Both current password and new password are required.' });
    }

    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
    }

    const [rows]: [any[], any] = await pool.query(
      'SELECT id, email, password_hash, first_name, last_name, role_code FROM users WHERE id = ?',
      [userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    const userRow = rows[0];
    const isMatch = await comparePassword(currentPassword, userRow.password_hash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const newPasswordHash = await hashPassword(newPassword);
    await pool.query(
      'UPDATE users SET password_hash = ?, last_activity = ? WHERE id = ?',
      [newPasswordHash, 'Updated account password', userId]
    );

    try {
      await pool.query(
        `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          'USER_UPDATED',
          userRow.id,
          userRow.email,
          userRow.role_code,
          `User ${userRow.first_name} ${userRow.last_name} changed their account password.`,
          userRow.id,
          `${userRow.first_name} ${userRow.last_name}`,
        ]
      );
    } catch (auditErr) {
      console.warn('Audit log write warning:', auditErr);
    }

    res.json({
      success: true,
      message: 'Your account password has been updated successfully.',
    });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

// GET /api/auth/me
router.get('/me', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const [rows]: [any[], any] = await pool.query(
      `SELECT id, username, email, first_name, middle_initial, last_name, position,
              role_code, office_code, cluster_code, is_active, last_login_at, last_activity, created_at
       FROM users WHERE id = ?`,
      [userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'User record not found' });
    }

    const row = rows[0];
    const isSuper = row.id === 'usr-superadmin' || (row.email && row.email.toLowerCase() === 'amldelgado@fda.gov.ph');
    const rawMePos = String(row.position || '').trim();
    const lowerMePos = rawMePos.toLowerCase();
    const resolvedMePosition = isSuper
      ? 'IT Developer'
      : lowerMePos === 'oddg froo ea'
      ? 'ODDG-FROO EA'
      : lowerMePos === 'deputy director general (ddg-froo)' || lowerMePos === 'ddg-froo'
      ? 'Deputy Director General, FROO'
      : rawMePos;
    const user = {
      id: row.id,
      username: row.username || row.email.split('@')[0],
      email: row.email,
      firstName: isSuper ? 'Andrei Manuel' : row.first_name,
      middleInitial: isSuper ? 'L.' : (row.middle_initial || ''),
      lastName: isSuper ? 'Delgado' : row.last_name,
      position: resolvedMePosition,
      office: row.office_code,
      cluster: row.cluster_code,
      role: row.role_code,
      status: row.is_active ? 'active' : 'deactivated',
      createdAt: row.created_at,
      lastLogin: row.last_login_at,
      lastActivity: row.last_activity,
    };

    res.json({ user });
  } catch (error) {
    console.error('Auth verification error:', error);
    res.status(500).json({ error: 'Failed to verify session' });
  }
});

// GET /api/auth/session-check - Lightweight heartbeat & single-device concurrency check
router.get('/session-check', authenticateToken, async (req: AuthenticatedRequest, res) => {
  res.json({
    valid: true,
    sessionId: req.user?.sessionId || null,
    serverTime: new Date().toISOString(),
  });
});

// POST /api/auth/logout - Explicitly end current session or record 30-minute idle timeout
router.post('/logout', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user;
    const reason = req.body?.reason === 'IDLE_TIMEOUT' ? 'IDLE_TIMEOUT' : 'MANUAL';

    if (user?.id) {
      const activityText =
        reason === 'IDLE_TIMEOUT'
          ? 'Session timed out (30m inactivity)'
          : 'Signed out of system';
      await pool.query(
        `UPDATE users SET active_session_id = 'SIGNED_OUT', last_activity = ? WHERE id = ?`,
        [activityText, user.id]
      );

      try {
        await pool.query(
          `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description)
           VALUES (?, ?, ?, ?, ?)`,
          [
            reason === 'IDLE_TIMEOUT' ? 'SESSION_TIMEOUT' : 'USER_LOGOUT',
            user.id,
            user.email,
            user.role,
            reason === 'IDLE_TIMEOUT'
              ? `Session for ${user.firstName} ${user.lastName} automatically timed out after 30 minutes of inactivity.`
              : `User ${user.firstName} ${user.lastName} signed out of the system.`,
          ]
        );
      } catch (auditErr) {
        console.warn('Audit log write warning on logout:', auditErr);
      }
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Failed to complete sign out' });
  }
});

export default router;

