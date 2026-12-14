import { Router } from 'express';
import { pool } from '../db';
import { authenticateToken, requireRoles, hashPassword, AuthenticatedRequest } from '../auth';
import { sendAccountApprovedEmail } from '../services/emailService';

const router = Router();

// GET /api/users - returns staff users
router.get('/', authenticateToken, async (_req, res) => {
  try {
    const [rows]: [any[], any] = await pool.query(
      `SELECT id, username, email, first_name, middle_initial, last_name, position,
              role_code, office_code, cluster_code, is_active, last_login_at, last_activity,
              active_session_id, session_updated_at, created_at
       FROM users
       ORDER BY last_name ASC, first_name ASC`
    );

    const users = rows.map((r) => {
      const isSuper = r.id === 'usr-superadmin' || (r.email && r.email.toLowerCase() === 'amldelgado@fda.gov.ph');
      const activeSess = r.active_session_id ? String(r.active_session_id).trim() : '';
      const hasActiveSession =
        Boolean(activeSess) &&
        activeSess !== 'SIGNED_OUT' &&
        activeSess !== 'FORCED_LOGOUT';

      const rawPos = String(r.position || '').trim();
      const lowerPos = rawPos.toLowerCase();
      const canonicalPosition = isSuper
        ? 'IT Developer'
        : lowerPos === 'oddg froo ea'
        ? 'ODDG-FROO EA'
        : lowerPos === 'deputy director general (ddg-froo)' || lowerPos === 'ddg-froo'
        ? 'Deputy Director General, FROO'
        : rawPos;

      return {
        id: r.id,
        username: r.username || r.email.split('@')[0],
        email: r.email,
        firstName: isSuper ? 'Andrei Manuel' : r.first_name,
        middleInitial: isSuper ? 'L.' : (r.middle_initial || ''),
        lastName: isSuper ? 'Delgado' : r.last_name,
        position: canonicalPosition,
        office: r.office_code,
        cluster: r.cluster_code,
        role: r.role_code,
        status: r.is_active ? 'active' : (r.last_activity && r.last_activity.toLowerCase().includes('awaiting') ? 'pending' : 'deactivated'),
        createdAt: r.created_at,
        lastLogin: r.last_login_at,
        lastActivity: r.last_activity,
        hasActiveSession,
      };
    });

    res.json(users);
  } catch (error) {
    console.error('Fetch users error:', error);
    res.status(500).json({ error: 'Failed to retrieve user directory' });
  }
});

// POST /api/users - creates new staff account (SUPERADMIN and ADMIN only)
router.post('/', authenticateToken, requireRoles('SUPERADMIN', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
  try {
    const { username, email, password, firstName, middleInitial, lastName, position, office, cluster, role } = req.body;

    if (!email || !password || !firstName || !lastName || !office || !role) {
      return res.status(400).json({ error: 'Missing required user account fields' });
    }

    if (!email.trim().toLowerCase().endsWith('@fda.gov.ph')) {
      return res.status(400).json({ error: 'Email must end with @fda.gov.ph' });
    }

    const id = `usr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const passwordHash = await hashPassword(password);
    const uname = username || email.split('@')[0];

    // Resolve office and cluster from DB (and self-heal missing cluster/office records)
    let resolvedOfficeCode = String(office).trim();
    let resolvedClusterCode = cluster ? String(cluster).trim() : null;

    if (resolvedClusterCode) {
      await pool.query(
        `INSERT IGNORE INTO clusters (cluster_code, cluster_name, description) VALUES (?, ?, ?)`,
        [resolvedClusterCode, resolvedOfficeCode, `FROO Cluster (${resolvedClusterCode})`]
      );
    }

    const [officeRows]: [any[], any] = await pool.query(
      `SELECT office_code, cluster_code FROM offices WHERE office_code = ? OR office_name = ? LIMIT 1`,
      [resolvedOfficeCode, resolvedOfficeCode]
    );

    if (officeRows.length > 0) {
      resolvedOfficeCode = officeRows[0].office_code;
      if (!resolvedClusterCode) {
        resolvedClusterCode = officeRows[0].cluster_code || null;
      }
    } else if (resolvedOfficeCode.toUpperCase() === 'NCR') {
      resolvedOfficeCode = 'Region NCR';
      resolvedClusterCode = 'SLC';
    } else {
      // Ensure the office exists in the offices table so fk_users_office never fails
      const officeType = resolvedOfficeCode.toUpperCase().includes('ODDG') ? 'CENTRAL' : 'REGIONAL';
      await pool.query(
        `INSERT IGNORE INTO offices (office_code, office_name, cluster_code, office_type) VALUES (?, ?, ?, ?)`,
        [resolvedOfficeCode, resolvedOfficeCode, resolvedClusterCode, officeType]
      );
    }

    await pool.query(
      `INSERT INTO users (id, username, email, password_hash, first_name, middle_initial, last_name, position, role_code, office_code, cluster_code, is_active, last_activity)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        id,
        uname,
        email.trim().toLowerCase(),
        passwordHash,
        firstName.trim(),
        middleInitial?.trim() || null,
        lastName.trim(),
        position || 'Food-Drug Regulation Officer (FDRO)',
        role,
        resolvedOfficeCode,
        resolvedClusterCode,
        'Account created by administrator',
      ]
    );

    // Write system audit log
    if (req.user) {
      await pool.query(
        `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          'USER_REGISTERED',
          req.user.id,
          req.user.email,
          req.user.role,
          `Admin registered new staff account: ${firstName} ${lastName} (${email}) with role ${role}.`,
          id,
          `${firstName} ${lastName}`,
        ]
      );
    }

    // Fire non-blocking welcome email to the newly created staff account
    sendAccountApprovedEmail({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      username: uname,
      email: email.trim().toLowerCase(),
      position: position || 'Food-Drug Regulation Officer (FDRO)',
      office: resolvedOfficeCode,
      approvedByName: req.user ? `${req.user.firstName} ${req.user.lastName}` : 'ODDG-FROO Administrator',
      temporaryPassword: password,
    }).catch((err) => console.warn('Welcome email notice:', err));

    res.status(201).json({
      id,
      username: uname,
      email: email.trim().toLowerCase(),
      firstName: firstName.trim(),
      middleInitial: middleInitial?.trim() || '',
      lastName: lastName.trim(),
      position: position || 'Food-Drug Regulation Officer (FDRO)',
      office,
      cluster,
      role,
      status: 'active',
      createdAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('Create user error:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'A user with this email or username already exists' });
    }
    res.status(500).json({ error: 'Failed to create user account' });
  }
});

// PATCH /api/users/:id/status - updates active/deactivated status
router.patch('/:id/status', authenticateToken, requireRoles('SUPERADMIN', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (status !== 'active' && status !== 'deactivated') {
      return res.status(400).json({ error: 'Invalid status. Must be "active" or "deactivated"' });
    }

    const isActive = status === 'active' ? 1 : 0;
    await pool.query('UPDATE users SET is_active = ? WHERE id = ?', [isActive, id]);

    if (req.user) {
      await pool.query(
        `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          'USER_STATUS_CHANGED',
          req.user.id,
          req.user.email,
          req.user.role,
          `User account ${id} status updated to ${status}.`,
          id,
        ]
      );
    }

    res.json({ success: true, id, status });
  } catch (error) {
    console.error('Update status error:', error);
    res.status(500).json({ error: 'Failed to update user status' });
  }
});

// POST /api/users/:id/approve - approves and activates a pending staff account
router.post('/:id/approve', authenticateToken, requireRoles('SUPERADMIN', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;

    // Fetch user details for audit logging
    const [uRows]: [any[], any] = await pool.query('SELECT * FROM users WHERE id = ?', [id]);
    if (uRows.length === 0) {
      return res.status(404).json({ error: 'User account not found' });
    }
    const targetUser = uRows[0];

    await pool.query('UPDATE users SET is_active = 1, last_activity = ? WHERE id = ?', [
      'Approved by Administrator',
      id,
    ]);

    if (req.user) {
      await pool.query(
        `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          'USER_APPROVED',
          req.user.id,
          req.user.email,
          req.user.role,
          `Administrator ${req.user.firstName} ${req.user.lastName} approved staff account: ${targetUser.first_name} ${targetUser.last_name} (${targetUser.email}, ${targetUser.position}).`,
          id,
          `${targetUser.first_name} ${targetUser.last_name}`,
        ]
      );
    }

    // Fire non-blocking approval email to the activated staff member
    sendAccountApprovedEmail({
      firstName: targetUser.first_name,
      lastName: targetUser.last_name,
      username: targetUser.username || targetUser.email.split('@')[0],
      email: targetUser.email,
      position: targetUser.position || 'Food-Drug Regulation Officer (FDRO)',
      office: targetUser.office_code,
      approvedByName: req.user ? `${req.user.firstName} ${req.user.lastName}` : 'ODDG-FROO Administrator',
    }).catch((err) => console.warn('Approval email notice:', err));

    res.json({
      success: true,
      id,
      status: 'active',
      message: `Staff account for ${targetUser.first_name} ${targetUser.last_name} has been approved and activated.`,
    });
  } catch (error) {
    console.error('Approve user error:', error);
    res.status(500).json({ error: 'Failed to approve user account' });
  }
});

// DELETE /api/users/:id - permanently deletes a staff account
router.delete('/:id', authenticateToken, requireRoles('SUPERADMIN', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;

    const [uRows]: [any[], any] = await pool.query('SELECT * FROM users WHERE id = ?', [id]);
    if (uRows.length === 0) {
      return res.json({ success: true, id, message: 'User deleted successfully' });
    }
    const targetUser = uRows[0];

    if (targetUser.email.toLowerCase() === 'amldelgado@fda.gov.ph') {
      return res.status(403).json({ error: 'The primary Superadmin root account cannot be deleted.' });
    }

    // Safely detach any foreign key references on tasks, activity logs, and dispatch slips before deleting user
    await pool.query('UPDATE tasks SET assigned_to_user_id = NULL WHERE assigned_to_user_id = ?', [id]);
    await pool.query('UPDATE tasks SET received_by_user_id = NULL WHERE received_by_user_id = ?', [id]);
    await pool.query('UPDATE tasks SET completed_by_user_id = NULL WHERE completed_by_user_id = ?', [id]);
    await pool.query('UPDATE tasks SET created_by_user_id = NULL WHERE created_by_user_id = ?', [id]);
    await pool.query('UPDATE task_activity_logs SET actor_user_id = NULL WHERE actor_user_id = ?', [id]);
    await pool.query('UPDATE dispatch_slips SET created_by_user_id = NULL WHERE created_by_user_id = ?', [id]);
    await pool.query('UPDATE dispatch_slips SET approved_by_user_id = NULL WHERE approved_by_user_id = ?', [id]);

    await pool.query('DELETE FROM users WHERE id = ?', [id]);

    if (req.user) {
      try {
        await pool.query(
          `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            'USER_DELETED',
            req.user.id,
            req.user.email,
            req.user.role,
            `Administrator ${req.user.firstName} ${req.user.lastName} deleted staff account: ${targetUser.first_name} ${targetUser.last_name} (${targetUser.email}).`,
            id,
            `${targetUser.first_name} ${targetUser.last_name}`,
          ]
        );
      } catch (auditErr) {
        console.warn('Audit log write warning on user delete:', auditErr);
      }
    }

    res.json({ success: true, id, message: 'User deleted successfully' });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ error: 'Failed to delete user account' });
  }
});

// POST /api/users/:id/force-logout - Force-terminate a user's active session (SUPERADMIN and ADMIN only)
router.post('/:id/force-logout', authenticateToken, requireRoles('SUPERADMIN', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;

    const [rows]: [any[], any] = await pool.query(
      'SELECT id, email, first_name, last_name FROM users WHERE id = ?',
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'User account not found' });
    }

    const targetUser = rows[0];

    await pool.query(
      `UPDATE users SET active_session_id = 'FORCED_LOGOUT', last_activity = ? WHERE id = ?`,
      ['Session force-terminated by Administrator', id]
    );

    if (req.user) {
      try {
        await pool.query(
          `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            'USER_LOGOUT',
            req.user.id,
            req.user.email,
            req.user.role,
            `Administrator ${req.user.firstName} ${req.user.lastName} force-terminated active session for ${targetUser.first_name} ${targetUser.last_name} (${targetUser.email}).`,
            id,
            `${targetUser.first_name} ${targetUser.last_name}`,
          ]
        );
      } catch (auditErr) {
        console.warn('Audit log write warning on force logout:', auditErr);
      }
    }

    res.json({
      success: true,
      id,
      message: `Active session for ${targetUser.first_name} ${targetUser.last_name} has been terminated.`,
    });
  } catch (error) {
    console.error('Force logout user error:', error);
    res.status(500).json({ error: 'Failed to terminate user session' });
  }
});

// PATCH /api/users/:id/password - Superadmin resets/changes a user's password
router.patch('/:id/password', authenticateToken, requireRoles('SUPERADMIN'), async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const { newPassword } = req.body;

    if (!newPassword || typeof newPassword !== 'string' || newPassword.trim().length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
    }

    const [rows]: [any[], any] = await pool.query(
      'SELECT id, email, first_name, last_name FROM users WHERE id = ?',
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'User account not found' });
    }

    const targetUser = rows[0];
    const passwordHash = await hashPassword(newPassword.trim());

    await pool.query(
      `UPDATE users SET password_hash = ?, active_session_id = 'FORCED_LOGOUT', last_activity = ? WHERE id = ?`,
      [passwordHash, 'Password reset by Superadmin', id]
    );

    if (req.user) {
      try {
        await pool.query(
          `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            'USER_UPDATED',
            req.user.id,
            req.user.email,
            req.user.role,
            `Superadmin ${req.user.firstName} ${req.user.lastName} changed account password for ${targetUser.first_name} ${targetUser.last_name} (${targetUser.email}).`,
            id,
            `${targetUser.first_name} ${targetUser.last_name}`,
          ]
        );
      } catch (auditErr) {
        console.warn('Audit log write warning on superadmin password reset:', auditErr);
      }
    }

    res.json({
      success: true,
      id,
      message: `Password for ${targetUser.first_name} ${targetUser.last_name} (${targetUser.email}) has been updated.`,
    });
  } catch (error) {
    console.error('Superadmin reset password error:', error);
    res.status(500).json({ error: 'Failed to update user password' });
  }
});

export default router;

