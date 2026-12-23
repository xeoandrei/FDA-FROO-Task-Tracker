import { Router } from 'express';
import { pool } from '../db';
import { authenticateToken, AuthenticatedRequest } from '../auth';
import {
  sendTaskAssignedNotification,
  sendTaskReceivedNotification,
  sendTaskReminderNotification,
  sendTaskRoutedBackNotification,
} from '../services/emailService';
import { writeSingleTaskActivityToFis } from '../fisDb';

const router = Router();

const NAME_SUFFIX_PATTERN =
  /^(jr\.?|sr\.?|i{1,3}|iv|v|vi{0,3}|ix|x|[2345](nd|rd|th)|m\.?d\.?|r\.?ph\.?|esq\.?|ph\.?d\.?|j\.?d\.?|cpa|rn|llb|ll\.?b\.?|llm|ll\.?m\.?|dmd|ddm|dvm|mpa|mba|mph|ceso(\s+[ivx]+)?)$/i;

function splitAssigneeNames(rawAssignedTo?: string | null): string[] {
  if (!rawAssignedTo || !rawAssignedTo.trim()) return [];
  const rawParts = rawAssignedTo
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  const result: string[] = [];
  for (const part of rawParts) {
    const clean = part.replace(/^,+|,+$/g, '').trim();
    if (result.length > 0 && NAME_SUFFIX_PATTERN.test(clean)) {
      result[result.length - 1] = `${result[result.length - 1]}, ${part}`;
    } else {
      result.push(part);
    }
  }
  return result;
}

function formatDateColumn(val: any): string {
  if (!val) return '';
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) {
    return val.trim().slice(0, 10);
  }
  const dt = new Date(val);
  if (Number.isNaN(dt.getTime())) return '';
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDueRangeForEmail(dueDate?: string | null, dueEndDate?: string | null): string {
  const start = formatDateColumn(dueDate);
  const end = formatDateColumn(dueEndDate);
  if (!start) return 'Not specified';
  if (end && end > start) {
    return `${start} to ${end}`;
  }
  return start;
}

// Helper to fetch full task details with activities and dispatch slips
async function fetchTaskById(taskId: string): Promise<any | null> {
  const [taskRows]: [any[], any] = await pool.query(
    `SELECT t.*,
            u_assigned.first_name AS assigned_first_name,
            u_assigned.last_name AS assigned_last_name,
            u_assigned.email AS assigned_email,
            u_assigned.position AS assigned_position,
            u_received.first_name AS received_first_name,
            u_received.last_name AS received_last_name,
            u_received.position AS received_position,
            u_received.office_code AS received_office,
            u_completed.first_name AS completed_first_name,
            u_completed.last_name AS completed_last_name,
            u_created.first_name AS created_first_name,
            u_created.last_name AS created_last_name
     FROM tasks t
     LEFT JOIN users u_assigned ON t.assigned_to_user_id = u_assigned.id
     LEFT JOIN users u_received ON t.received_by_user_id = u_received.id
     LEFT JOIN users u_completed ON t.completed_by_user_id = u_completed.id
     LEFT JOIN users u_created ON t.created_by_user_id = u_created.id
     WHERE t.id = ?`,
    [taskId]
  );

  if (taskRows.length === 0) return null;
  const t = taskRows[0];

  // Fetch activity logs
  const [activityRows]: [any[], any] = await pool.query(
    `SELECT id, action, actor_name, actor_office, notes, new_status, created_at
     FROM task_activity_logs
     WHERE task_id = ?
     ORDER BY created_at DESC, id DESC`,
    [taskId]
  );

  // Fetch dispatch slips
  const [dispatchRows]: [any[], any] = await pool.query(
    `SELECT d.*,
            u_appr.first_name AS approver_first_name,
            u_appr.last_name AS approver_last_name,
            u_create.first_name AS creator_first_name,
            u_create.last_name AS creator_last_name,
            u_create.email AS creator_email,
            u_create.role_code AS creator_role
     FROM dispatch_slips d
     LEFT JOIN users u_appr ON d.approved_by_user_id = u_appr.id
     LEFT JOIN users u_create ON d.created_by_user_id = u_create.id
     WHERE d.task_id = ?
     ORDER BY d.created_at DESC`,
    [taskId]
  );

  // Fetch destinations for all dispatch slips of this task
  const dispatchSlips = [];
  for (const ds of dispatchRows) {
    const [destRows]: [any[], any] = await pool.query(
      `SELECT establishment_name, location_address, target_date
       FROM dispatch_slip_destinations
       WHERE dispatch_slip_id = ?
       ORDER BY sequence_no ASC`,
      [ds.id]
    );

    dispatchSlips.push({
      id: ds.id,
      taskId: ds.task_id,
      ctrlNo: ds.ctrl_no,
      dispatchDate: ds.dispatch_date,
      establishments: destRows.map((d: any) => d.establishment_name),
      locations: destRows.map((d: any) => d.location_address),
      targetDates: destRows.map((d: any) => d.target_date || ds.dispatch_date || ''),
      purposes: {
        inspection: Boolean(ds.purpose_inspection),
        postMarketSurveillance: Boolean(ds.purpose_pms),
        attendanceToMeeting: Boolean(ds.purpose_meeting),
        investigation: Boolean(ds.purpose_investigation),
        witnessForDestruction: Boolean(ds.purpose_destruction),
      },
      othersPurpose: ds.others_purpose || 'N/A',
      timeOfArrival: ds.time_of_arrival || '',
      teamLeader: ds.team_leader,
      teamMembers: ds.team_members,
      driver: ds.driver,
      vehiclePlateNumber: ds.vehicle_plate_number,
      recommendedBy: {
        name: ds.recommended_by_name,
        title: ds.recommended_by_title,
        signatureDataUrl: ds.recommended_by_signature || undefined,
        signedBy: ds.recommended_by_signed_by || undefined,
        signedAt: ds.recommended_by_signed_at || undefined,
      },
      approvedBy: {
        name: ds.approved_by_name,
        title: ds.approved_by_title,
        signatureDataUrl: ds.approved_by_signature || undefined,
        signedBy:
          ds.approved_by_signed_by ||
          (ds.approver_first_name ? `${ds.approver_first_name} ${ds.approver_last_name}` : undefined),
        signedAt: ds.approved_at || undefined,
      },
      status: ds.status,
      createdAt: ds.created_at,
      createdBy: ds.creator_first_name ? `${ds.creator_first_name} ${ds.creator_last_name}` : undefined,
      createdByUserEmail: ds.creator_email,
      createdByUserRole: ds.creator_role,
      rejectionReason: ds.rejection_reason || undefined,
    });
  }

  const assignedFullName = t.assigned_to_names
    ? t.assigned_to_names
    : t.assigned_first_name
    ? `${t.assigned_first_name} ${t.assigned_last_name}`
    : 'Unassigned';

  const receivedByText = t.received_first_name
    ? `${t.received_first_name} ${t.received_last_name} (${t.received_position || 'Staff'}, ${t.received_office || t.region})`
    : undefined;

  const completedByText = t.completed_first_name
    ? `${t.completed_first_name} ${t.completed_last_name}`
    : undefined;

  const createdByText = t.created_first_name
    ? `${t.created_first_name} ${t.created_last_name}`
    : 'ODDG-FROO System';

  return {
    id: t.id,
    dtn: t.dtn,
    taskTitle: t.task_title,
    category: t.category,
    origin: t.origin,
    originDetails: t.origin_details || undefined,
    assignedTo: assignedFullName,
    assignedOffice: t.assigned_office_code,
    assignedUserEmail: t.assigned_email,
    region: t.region,
    dueDate: formatDateColumn(t.due_date),
    dueEndDate: t.due_end_date ? formatDateColumn(t.due_end_date) : undefined,
    scheduledDate: t.scheduled_date ? formatDateColumn(t.scheduled_date) : undefined,
    location: t.location,
    description: t.description,
    outcome: t.outcome,
    remarks: t.remarks || undefined,
    status: t.status,
    priority: t.priority,
    createdAt: t.created_at,
    createdBy: createdByText,
    receivedAt: t.received_at ? new Date(t.received_at).toISOString() : undefined,
    receivedBy: receivedByText,
    completedAt: t.completed_at ? new Date(t.completed_at).toISOString() : undefined,
    completedBy: completedByText,
    activityHistory: activityRows.map((a: any) => ({
      id: String(a.id),
      action: a.action,
      actor: a.actor_name,
      actorOffice: a.actor_office || undefined,
      date: new Date(a.created_at).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
      notes: a.notes || undefined,
      newStatus: a.new_status || undefined,
    })),
    dispatchSlips,
  };
}

// GET /api/tasks - list tasks
router.get('/', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const [rows]: [any[], any] = await pool.query('SELECT id FROM tasks ORDER BY created_at DESC');

    const tasks = [];
    for (const r of rows) {
      const task = await fetchTaskById(r.id);
      if (task) {
        tasks.push(task);
      }
    }

    res.json(tasks);
  } catch (error) {
    console.error('Fetch tasks error:', error);
    res.status(500).json({ error: 'Failed to retrieve tasks from database' });
  }
});

// GET /api/tasks/:id
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const task = await fetchTaskById(req.params.id);
    if (!task) {
      return res.status(404).json({ error: 'Task not found' });
    }
    res.json(task);
  } catch (error) {
    console.error('Get task error:', error);
    res.status(500).json({ error: 'Failed to retrieve task details' });
  }
});

// POST /api/tasks - create new task with 14-digit locked DTN
router.post('/', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const connection = await pool.getConnection();
  try {
    const {
      taskTitle,
      category,
      origin,
      originDetails,
      assignedTo,
      assignedToUserId,
      region,
      dueDate,
      dueEndDate,
      scheduledDate,
      location,
      description,
      priority,
      dtn,
      isManualCreate,
      syncToFis,
    } = req.body;

    // Block legacy background localStorage sync from re-creating deleted tasks or overwriting createdBy
    if (!isManualCreate) {
      return res.status(400).json({
        error: 'Automated background task sync is disabled to prevent resurrecting deleted tasks.',
      });
    }

    const cleanDtn = dtn ? String(dtn).trim() : 'N/A';

    // Validate 14-digit DTN or N/A
    if (cleanDtn.toUpperCase() !== 'N/A' && !/^[0-9]{14}$/.test(cleanDtn)) {
      return res.status(400).json({ error: 'DTN (Document Tracking Number) must be 14 digits or N/A.' });
    }

    if (!taskTitle || !category || !origin || !dueDate) {
      return res.status(400).json({ error: 'Task Title, Category, Origin, and Due Date are required.' });
    }

    const normalizedDueEndDate =
      dueEndDate && String(dueEndDate).trim() && String(dueEndDate).trim() !== String(dueDate).trim()
        ? String(dueEndDate).trim()
        : null;

    if (normalizedDueEndDate && normalizedDueEndDate < String(dueDate).trim()) {
      return res.status(400).json({ error: 'End Date cannot be earlier than the Start Date.' });
    }

    const finalDtn = cleanDtn.toUpperCase() === 'N/A' ? 'N/A' : cleanDtn;
    const taskId = `FROO-TSK-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;

    await connection.beginTransaction();

    // Check DTN uniqueness only when not N/A
    if (finalDtn !== 'N/A') {
      const [existingDtn]: [any[], any] = await connection.query('SELECT id FROM tasks WHERE dtn = ?', [finalDtn]);
      if (existingDtn.length > 0) {
        await connection.rollback();
        return res.status(409).json({ error: `A task with DTN ${finalDtn} already exists.` });
      }
    }

    // Resolve primary assigned user id and office from first assignee if multiple are provided
    const assignedNamesString = assignedTo ? String(assignedTo).trim() : '';
    const firstAssigneeName = splitAssigneeNames(assignedNamesString)[0] || '';

    let targetUserId = assignedToUserId || null;
    let assigneeOfficeCode: string | null = null;

    if (targetUserId) {
      const [uCheck]: [any[], any] = await connection.query(
        'SELECT id, office_code FROM users WHERE id = ? LIMIT 1',
        [targetUserId]
      );
      if (uCheck.length === 0) {
        targetUserId = null;
      } else {
        assigneeOfficeCode = uCheck[0].office_code;
      }
    }

    if (!targetUserId && firstAssigneeName) {
      const [uRows]: [any[], any] = await connection.query(
        `SELECT id, office_code FROM users
         WHERE LOWER(CONCAT(first_name, ' ', last_name)) = ? OR LOWER(email) = ? OR id = ?
         LIMIT 1`,
        [firstAssigneeName.toLowerCase(), firstAssigneeName.toLowerCase(), firstAssigneeName]
      );
      if (uRows.length > 0) {
        targetUserId = uRows[0].id;
        assigneeOfficeCode = uRows[0].office_code;
      }
    }

    let actorId = req.user?.id || null;
    if (actorId) {
      const [actorRows]: [any[], any] = await connection.query(
        'SELECT id FROM users WHERE id = ? LIMIT 1',
        [actorId]
      );
      if (actorRows.length === 0) {
        actorId = null;
      }
    }
    if (!actorId && req.user?.email) {
      const [emailRows]: [any[], any] = await connection.query(
        'SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1',
        [req.user.email]
      );
      if (emailRows.length > 0) {
        actorId = emailRows[0].id;
      }
    }

    const actorName = req.user ? `${req.user.firstName} ${req.user.lastName}` : 'ODDG-FROO Administrator';
    const actorOffice = req.user?.office || 'ODDG-FROO';

    // Ensure assigned_office_code is a valid office_code in offices table
    const firstRegionCode = region ? String(region).split(',')[0]?.trim() : '';
    let validOfficeCode = firstRegionCode || assigneeOfficeCode || actorOffice || 'ODDG-FROO';
    const [officeRows]: [any[], any] = await connection.query(
      'SELECT office_code FROM offices WHERE office_code = ? OR office_name = ? LIMIT 1',
      [validOfficeCode, validOfficeCode]
    );
    if (officeRows.length > 0) {
      validOfficeCode = officeRows[0].office_code;
    } else {
      validOfficeCode = 'ODDG-FROO';
    }

    const resolvedRegion = region || validOfficeCode;

    await connection.query(
      `INSERT INTO tasks (
        id, dtn, task_title, category, origin, origin_details,
        assigned_to_user_id, assigned_to_names, assigned_office_code, region, due_date, due_end_date,
        scheduled_date, location, description, outcome, status, priority, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 'Open', ?, ?)`,
      [
        taskId,
        finalDtn,
        taskTitle.trim(),
        category,
        origin,
        originDetails || null,
        targetUserId,
        assignedNamesString || null,
        validOfficeCode,
        resolvedRegion,
        dueDate,
        normalizedDueEndDate,
        scheduledDate || null,
        location || 'In-Office / N/A',
        description || '',
        priority || 'Normal',
        actorId,
      ]
    );

    let initialActivityNotes = `Task assigned to ${assignedNamesString || 'Staff'}. DTN: ${finalDtn}`;

    // Write initial task assignment log to FDA FIS only if explicitly requested and DTN is 14 digits
    if (syncToFis === true && /^[0-9]{14}$/.test(finalDtn)) {
      try {
        const fisRes = await writeSingleTaskActivityToFis({
          dtn: finalDtn,
          rawRemark: `Endorsed / assigned to ${assignedNamesString || resolvedRegion} (${resolvedRegion}) for ${category}: ${taskTitle.trim()}`,
          firstName: req.user?.firstName,
          lastName: req.user?.lastName,
          officeCode: actorOffice,
        });
        if (fisRes.synced) {
          initialActivityNotes += ` • [Logged to FDA FIS Doctrack]`;
        }
      } catch (fisErr) {
        console.warn('Notice: Could not write initial task log to FIS:', fisErr);
      }
    }

    // Initial activity log
    await connection.query(
      `INSERT INTO task_activity_logs (task_id, action, actor_name, actor_office, actor_user_id, notes, new_status)
       VALUES (?, ?, ?, ?, ?, ?, 'Open')`,
      [
        taskId,
        'Task created and registered in FROO Tracker',
        actorName,
        actorOffice,
        actorId,
        initialActivityNotes,
      ]
    );

    // System audit log
    if (req.user) {
      await connection.query(
        `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          'TASK_CREATED',
          actorId,
          req.user.email,
          req.user.role,
          `Operational task "${taskTitle}" (DTN: ${cleanDtn}) created in ${resolvedRegion}.`,
          taskId,
          taskTitle,
        ]
      );
    }

    await connection.commit();

    const createdTask = await fetchTaskById(taskId);

    // Fire non-blocking email notification to assigned staff
    sendTaskAssignedNotification({
      id: taskId,
      dtn: finalDtn,
      taskTitle: taskTitle.trim(),
      category,
      origin,
      assignedTo: assignedNamesString || 'Assigned Staff',
      assignedToUserId: targetUserId,
      region: resolvedRegion,
      dueDate: formatDueRangeForEmail(dueDate, normalizedDueEndDate),
      scheduledDate: scheduledDate || undefined,
      location: location || 'In-Office / N/A',
      description: description || '',
      priority: priority || 'Normal',
      createdBy: actorName,
    }).catch((err) => console.warn('Task assignment email notice:', err));

    res.status(201).json(createdTask);
  } catch (error: any) {
    await connection.rollback();
    console.error('Create task error:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'A task with this DTN already exists.' });
    }
    res.status(500).json({ error: 'Failed to create operational task' });
  } finally {
    connection.release();
  }
});

// Helper to safely resolve a user ID against the MySQL users table to prevent FK constraint errors
async function resolveValidUserId(connection: any, candidateId?: string | null): Promise<string | null> {
  if (!candidateId) return null;
  const [rows]: [any[], any] = await connection.query('SELECT id FROM users WHERE id = ? LIMIT 1', [candidateId]);
  return rows.length > 0 ? rows[0].id : null;
}

// Helper to match comma-separated task regions with user office using strict word boundaries (Region 1 never matches Region 10..13)
function doesTaskRegionMatchOffice(taskRegionRaw: string, userOfficeRaw: string): boolean {
  const extractTokens = (raw: string): string[] => {
    const v = raw.toLowerCase().trim();
    if (!v) return [];
    const tokens = new Set<string>([v]);
    if (v === 'region ncr' || v === 'ncr' || v.includes('field office - ncr')) {
      tokens.add('ncr');
      tokens.add('region ncr');
    }
    if (v === 'region car' || v === 'car' || v.includes('cordillera')) {
      tokens.add('car');
      tokens.add('region car');
    }
    if (v === 'region 12 / barmm' || v === 'region 12' || v === 'barmm' || v.includes('soccksargen')) {
      tokens.add('region 12');
      tokens.add('barmm');
      tokens.add('region 12 / barmm');
    }
    if (v === 'region 13' || v === 'caraga' || v.includes('caraga')) {
      tokens.add('region 13');
      tokens.add('caraga');
      tokens.add('region 13 (caraga)');
    }
    const rfoMatch = v.match(/(?:^|\b)(?:rfo|region)[\s-]*([0-9]+[ab]?|car|ncr)\b/i);
    if (rfoMatch) {
      const regKey = rfoMatch[1].toLowerCase();
      tokens.add(`region ${regKey}`);
      tokens.add(`rfo ${regKey}`);
    }
    return Array.from(tokens);
  };

  const userTokens = extractTokens(userOfficeRaw || '');
  if (userTokens.length === 0) return false;

  const parts = (taskRegionRaw || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  return parts.some((part) => {
    const partTokens = extractTokens(part);
    return partTokens.some((pt) => userTokens.includes(pt));
  });
}

// POST /api/tasks/:id/receive - Receive and Accept Task
router.post('/:id/receive', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const connection = await pool.getConnection();
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user) {
      return res.status(401).json({ error: 'Active session required' });
    }

    await connection.beginTransaction();

    const [rows]: [any[], any] = await connection.query('SELECT * FROM tasks WHERE id = ? FOR UPDATE', [id]);
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Task not found' });
    }

    const task = rows[0];

    // Prevent duplicate receipt
    if (task.received_at || task.status !== 'Open') {
      await connection.rollback();
      return res.status(400).json({
        error: `Task is already received. Duplicate acceptance is prevented. (Current status: ${task.status})`,
      });
    }

    // Role and regional authorization validation
    const userRole = (user.role || '').toUpperCase();
    const userOffice = user.office || '';
    const taskRegion = task.region || '';
    const userFullName = `${user.firstName} ${user.lastName}`.toLowerCase().trim();
    const assignedNames = (task.assigned_to_names || '').toLowerCase();
    const isDirectAssignee =
      task.assigned_to_user_id === user.id ||
      splitAssigneeNames(task.assigned_to_names)
        .map((s: string) => s.toLowerCase())
        .includes(userFullName) ||
      assignedNames.includes(userFullName);

    let authorized = false;
    if (userRole === 'SUPERADMIN' || userRole === 'ADMIN' || userRole === 'CLUSTER_DIRECTOR') {
      authorized = true;
    } else if (userRole === 'REGIONAL_SUPERVISOR') {
      authorized = isDirectAssignee || doesTaskRegionMatchOffice(taskRegion, userOffice);
    } else {
      // STANDARD staff: must be assigned to them (by ID or multi-select name) or in same office
      authorized = isDirectAssignee || doesTaskRegionMatchOffice(taskRegion, userOffice);
    }

    if (!authorized) {
      await connection.rollback();
      return res.status(403).json({
        error: `You are not authorized to receive this task for region ${task.region}.`,
      });
    }

    const actorName = `${user.firstName} ${user.lastName}`;
    const actorOffice = user.office;
    const validActorId = await resolveValidUserId(connection, user.id);
    const { syncToFis = true } = req.body || {};

    // Update task
    await connection.query(
      `UPDATE tasks
       SET status = 'In Progress',
           received_at = NOW(),
           received_by_user_id = ?
       WHERE id = ?`,
      [validActorId, id]
    );

    let receiptNotes = `Official receipt recorded by ${actorName} (${user.role}, ${actorOffice}). Task execution initiated.`;
    if (syncToFis !== false && task.dtn && /^[0-9]{14}$/.test(String(task.dtn).trim())) {
      try {
        const fisRes = await writeSingleTaskActivityToFis({
          dtn: String(task.dtn).trim(),
          rawRemark: `Document / task received and accepted for execution by ${actorName} (${actorOffice})`,
          firstName: user.firstName,
          lastName: user.lastName,
          officeCode: actorOffice,
        });
        if (fisRes.synced) {
          receiptNotes += ` • [Logged to FDA FIS Doctrack]`;
        }
      } catch (fisErr) {
        console.warn('Notice: Could not write task receipt log to FIS:', fisErr);
      }
    }

    // Record activity log
    await connection.query(
      `INSERT INTO task_activity_logs (task_id, action, actor_name, actor_office, actor_user_id, notes, new_status)
       VALUES (?, ?, ?, ?, ?, ?, 'In Progress')`,
      [
        id,
        'Task received and accepted into In-Progress execution.',
        actorName,
        actorOffice,
        validActorId,
        receiptNotes,
      ]
    );

    // Record system audit log
    await connection.query(
      `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        'TASK_RECEIVED',
        validActorId,
        user.email,
        user.role,
        `Task "${task.task_title}" (DTN: ${task.dtn}) received and accepted by ${actorName}. Status updated to In Progress.`,
        id,
        task.task_title,
      ]
    );

    await connection.commit();

    const updatedTask = await fetchTaskById(id);

    // Fire non-blocking receipt confirmation & update guidance email
    sendTaskReceivedNotification({
      task: {
        id,
        dtn: task.dtn,
        taskTitle: task.task_title,
        category: task.category,
        region: task.region,
        dueDate: formatDueRangeForEmail(task.due_date, task.due_end_date),
        assignedTo: task.assigned_to_names || actorName,
      },
      receiver: {
        name: actorName,
        email: user.email,
        office: actorOffice,
        role: user.role,
      },
    }).catch((err) => console.warn('Task received email notice:', err));

    res.json(updatedTask);
  } catch (error) {
    await connection.rollback();
    console.error('Receive task error:', error);
    res.status(500).json({ error: 'Failed to receive task' });
  } finally {
    connection.release();
  }
});

// POST /api/tasks/:id/route-back - Route task back to creator with short remarks
router.post('/:id/route-back', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const connection = await pool.getConnection();
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user) {
      return res.status(401).json({ error: 'Active session required' });
    }

    const rawRemarks = typeof req.body?.remarks === 'string' ? req.body.remarks.trim() : '';
    if (!rawRemarks) {
      return res.status(400).json({ error: 'Please provide short remarks explaining why the task is being routed back.' });
    }
    if (rawRemarks.length > 500) {
      return res.status(400).json({ error: 'Remarks must be 500 characters or fewer.' });
    }

    await connection.beginTransaction();

    const [rows]: [any[], any] = await connection.query('SELECT * FROM tasks WHERE id = ? FOR UPDATE', [id]);
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Task not found' });
    }

    const task = rows[0];

    if (task.status === 'Completed') {
      await connection.rollback();
      return res.status(400).json({ error: 'Completed tasks cannot be routed back to the creator.' });
    }

    // Server-side authorization check: assignee, same region/office, Cluster Director, or Admin/Superadmin
    const userRole = (user.role || '').toUpperCase();
    const userOffice = user.office || '';
    const taskRegion = task.region || '';
    const userFullName = `${user.firstName} ${user.lastName}`.toLowerCase().trim();
    const assignedNames = (task.assigned_to_names || '').toLowerCase();
    const isDirectAssignee =
      task.assigned_to_user_id === user.id ||
      splitAssigneeNames(task.assigned_to_names)
        .map((s: string) => s.toLowerCase())
        .includes(userFullName) ||
      assignedNames.includes(userFullName);

    const isAuthorized =
      userRole === 'SUPERADMIN' ||
      userRole === 'ADMIN' ||
      userRole === 'CLUSTER_DIRECTOR' ||
      isDirectAssignee ||
      doesTaskRegionMatchOffice(taskRegion, userOffice);

    if (!isAuthorized) {
      await connection.rollback();
      return res.status(403).json({
        error: 'You are not authorized to route back this task.',
      });
    }

    // Resolve task creator details
    let creatorId: string | null = task.created_by_user_id || null;
    let creatorName = 'Task Creator';
    let creatorEmail: string | null = null;

    if (creatorId) {
      const [creatorRows]: [any[], any] = await connection.query(
        'SELECT id, first_name, last_name, email, office_code FROM users WHERE id = ? LIMIT 1',
        [creatorId]
      );
      if (creatorRows.length > 0) {
        const c = creatorRows[0];
        creatorId = c.id;
        creatorName = `${c.first_name} ${c.last_name}`.trim();
        creatorEmail = c.email || null;
      } else {
        creatorId = null;
      }
    }

    const actorName = `${user.firstName} ${user.lastName}`.trim();
    const actorOffice = user.office || 'ODDG-FROO';
    const validActorId = await resolveValidUserId(connection, user.id);
    const previousAssignees = task.assigned_to_names || 'Assigned Personnel';
    const routedRemarksSummary = `[Routed back by ${actorName} (${actorOffice})]: ${rawRemarks}`;

    // Reassign task back to creator and reset to Open (unreceived) so creator can review/reassign
    await connection.query(
      `UPDATE tasks
       SET status = 'Open',
           assigned_to_user_id = ?,
           assigned_to_names = ?,
           received_at = NULL,
           received_by_user_id = NULL,
           remarks = ?
       WHERE id = ?`,
      [creatorId, creatorName, routedRemarksSummary, id]
    );

    // Record immutable activity log entry
    await connection.query(
      `INSERT INTO task_activity_logs (task_id, action, actor_name, actor_office, actor_user_id, notes, new_status)
       VALUES (?, ?, ?, ?, ?, ?, 'Open')`,
      [
        id,
        `Task routed back to creator (${creatorName})`,
        actorName,
        actorOffice,
        validActorId,
        `Reason: ${rawRemarks} • Previously assigned to: ${previousAssignees}`,
      ]
    );

    // Record system audit log
    await connection.query(
      `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        'TASK_ROUTED_BACK',
        validActorId,
        user.email,
        user.role,
        `Task "${task.task_title}" routed back to creator (${creatorName}) by ${actorName}. Reason: ${rawRemarks}`,
        id,
        task.task_title,
      ]
    );

    await connection.commit();

    const updatedTask = await fetchTaskById(id);

    // Non-blocking email notification to creator
    sendTaskRoutedBackNotification({
      task: {
        id,
        dtn: task.dtn,
        taskTitle: task.task_title,
        category: task.category,
        region: task.region,
        dueDate: formatDueRangeForEmail(task.due_date, task.due_end_date),
        previousAssignees,
      },
      creator: {
        name: creatorName,
        email: creatorEmail,
      },
      routedBy: {
        name: actorName,
        office: actorOffice,
      },
      remarks: rawRemarks,
    }).catch((err) => console.warn('Task route-back email notice:', err));

    res.json(updatedTask);
  } catch (error) {
    await connection.rollback();
    console.error('Route back task error:', error);
    res.status(500).json({ error: 'Failed to route task back to creator' });
  } finally {
    connection.release();
  }
});

// POST /api/tasks/:id/complete - Complete task
router.post('/:id/complete', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const connection = await pool.getConnection();
  try {
    const { id } = req.params;
    const { outcome, remarks, syncToFis = true } = req.body;
    const user = req.user;

    if (!user) {
      return res.status(401).json({ error: 'Active session required' });
    }

    await connection.beginTransaction();

    const [rows]: [any[], any] = await connection.query('SELECT * FROM tasks WHERE id = ? FOR UPDATE', [id]);
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Task not found' });
    }

    const task = rows[0];
    const actorName = `${user.firstName} ${user.lastName}`;
    const validActorId = await resolveValidUserId(connection, user.id);

    await connection.query(
      `UPDATE tasks
       SET status = 'Completed',
           outcome = ?,
           remarks = ?,
           completed_at = NOW(),
           completed_by_user_id = ?
       WHERE id = ?`,
      [outcome || 'Compliance Verified', remarks || null, validActorId, id]
    );

    let completionNotes = remarks || 'Task marked completed by operational officer.';
    if (syncToFis !== false && task.dtn && /^[0-9]{14}$/.test(String(task.dtn).trim())) {
      try {
        const fisRaw = remarks
          ? `Task Completed (${outcome || 'Compliance Verified'}): ${remarks}`
          : `Task Completed — Outcome: ${outcome || 'Compliance Verified'}`;
        const fisRes = await writeSingleTaskActivityToFis({
          dtn: String(task.dtn).trim(),
          rawRemark: fisRaw,
          firstName: user.firstName,
          lastName: user.lastName,
          officeCode: user.office,
        });
        if (fisRes.synced) {
          completionNotes += ` • [Logged to FDA FIS Doctrack]`;
        }
      } catch (fisErr) {
        console.warn('Notice: Could not write task completion log to FIS:', fisErr);
      }
    }

    await connection.query(
      `INSERT INTO task_activity_logs (task_id, action, actor_name, actor_office, actor_user_id, notes, new_status)
       VALUES (?, ?, ?, ?, ?, ?, 'Completed')`,
      [
        id,
        `Task concluded: ${outcome || 'Compliance Verified'}`,
        actorName,
        user.office,
        validActorId,
        completionNotes,
      ]
    );

    await connection.query(
      `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        'TASK_COMPLETED',
        validActorId,
        user.email,
        user.role,
        `Task "${task.task_title}" completed with outcome: ${outcome || 'Compliance Verified'}.`,
        id,
        task.task_title,
      ]
    );

    await connection.commit();

    const updatedTask = await fetchTaskById(id);
    res.json(updatedTask);
  } catch (error) {
    await connection.rollback();
    console.error('Complete task error:', error);
    res.status(500).json({ error: 'Failed to complete task' });
  } finally {
    connection.release();
  }
});

// POST /api/tasks/:id/activity - Add progress update / activity log (with optional automatic write to FDA FIS)
router.post('/:id/activity', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const connection = await pool.getConnection();
  try {
    const { id } = req.params;
    const { notes, newStatus, action, syncToFis = false } = req.body;
    const user = req.user;

    if (!user) {
      return res.status(401).json({ error: 'Active session required' });
    }

    await connection.beginTransaction();

    const [rows]: [any[], any] = await connection.query('SELECT * FROM tasks WHERE id = ? FOR UPDATE', [id]);
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Task not found' });
    }

    const task = rows[0];

    // Enforce Rule: Do not allow ordinary users to revert a received task to Open
    if (newStatus === 'Open' && task.received_at) {
      const role = (user.role || '').toUpperCase();
      if (role !== 'SUPERADMIN' && role !== 'ADMIN') {
        await connection.rollback();
        return res.status(403).json({
          error: 'Only administrative supervisors can revert an officially received task back to Open.',
        });
      }
    }

    const actorName = `${user.firstName} ${user.lastName}`;
    const validActorId = await resolveValidUserId(connection, user.id);

    if (newStatus && newStatus !== task.status) {
      await connection.query('UPDATE tasks SET status = ? WHERE id = ?', [newStatus, id]);
    }

    let finalNotes = notes ? String(notes).trim() : '';
    if (syncToFis && task.dtn && /^[0-9]{14}$/.test(String(task.dtn).trim())) {
      try {
        const combinedRemark = finalNotes
          ? `${action || 'Task Progress Update'} — ${finalNotes}`
          : String(action || 'Task Progress Update').trim();
        const fisRes = await writeSingleTaskActivityToFis({
          dtn: String(task.dtn).trim(),
          rawRemark: combinedRemark,
          firstName: user.firstName,
          lastName: user.lastName,
          officeCode: user.office,
        });
        if (fisRes.synced) {
          finalNotes = finalNotes
            ? `${finalNotes} • [Logged to FDA FIS Doctrack]`
            : `[Logged to FDA FIS Doctrack]`;
        }
      } catch (fisErr) {
        console.warn('Notice: Could not write task activity to FIS:', fisErr);
      }
    }

    await connection.query(
      `INSERT INTO task_activity_logs (task_id, action, actor_name, actor_office, actor_user_id, notes, new_status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        action || 'Task Progress Update',
        actorName,
        user.office,
        validActorId,
        finalNotes,
        newStatus || task.status,
      ]
    );

    await connection.commit();

    const updatedTask = await fetchTaskById(id);
    res.json(updatedTask);
  } catch (error) {
    await connection.rollback();
    console.error('Add activity error:', error);
    res.status(500).json({ error: 'Failed to record activity log' });
  } finally {
    connection.release();
  }
});

// PATCH /api/tasks/:id - Update operational details, reassign routed-back tasks, or add assigned personnel
router.patch('/:id', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const connection = await pool.getConnection();
  try {
    const { id } = req.params;
    const user = req.user;
    const { dtn, dueDate, dueEndDate, scheduledDate, location, outcome, remarks, region, assignedTo, addedPersonnel } = req.body;

    await connection.beginTransaction();

    const [rows]: [any[], any] = await connection.query('SELECT * FROM tasks WHERE id = ? FOR UPDATE', [id]);
    if (rows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ error: 'Task not found' });
    }

    const task = rows[0];

    // Validate optional DTN update
    let nextDtn = task.dtn;
    if (dtn !== undefined) {
      const cleanDtn = String(dtn || '').trim();
      if (!cleanDtn || cleanDtn.toUpperCase() === 'N/A') {
        nextDtn = 'N/A';
      } else if (/^[0-9]{14}$/.test(cleanDtn)) {
        if (cleanDtn !== task.dtn) {
          const [dupDtn]: [any[], any] = await connection.query(
            'SELECT id FROM tasks WHERE dtn = ? AND id <> ? LIMIT 1',
            [cleanDtn, id]
          );
          if (dupDtn.length > 0) {
            await connection.rollback();
            return res.status(409).json({ error: `A task with DTN ${cleanDtn} already exists.` });
          }
        }
        nextDtn = cleanDtn;
      } else {
        await connection.rollback();
        return res.status(400).json({ error: 'DTN must be 14 numeric digits or N/A.' });
      }
    }

    const nextDueDate = dueDate !== undefined && dueDate ? dueDate : task.due_date;
    const nextDueEndDate =
      dueEndDate !== undefined
        ? dueEndDate && dueEndDate > formatDateColumn(nextDueDate)
          ? dueEndDate
          : null
        : task.due_end_date || null;

    // Resolve assigned_to_user_id whenever assignedTo is modified so ownership stays accurate after reassignment
    const nextAssignedNames = assignedTo !== undefined ? String(assignedTo).trim() : task.assigned_to_names;
    const assigneesChanged =
      assignedTo !== undefined &&
      String(assignedTo).trim().toLowerCase() !== String(task.assigned_to_names || '').trim().toLowerCase();

    let nextAssignedUserId: string | null = task.assigned_to_user_id || null;
    if (assigneesChanged) {
      const firstAssigneeName = splitAssigneeNames(nextAssignedNames)[0] || '';
      nextAssignedUserId = null;
      if (firstAssigneeName) {
        const [uRows]: [any[], any] = await connection.query(
          `SELECT id FROM users
           WHERE LOWER(CONCAT(first_name, ' ', last_name)) = ? OR LOWER(email) = ? OR id = ?
           LIMIT 1`,
          [firstAssigneeName.toLowerCase(), firstAssigneeName.toLowerCase(), firstAssigneeName]
        );
        if (uRows.length > 0) {
          nextAssignedUserId = uRows[0].id;
        }
      }
    }

    const nextRegion = region !== undefined ? region : task.region;
    const nextLocation = location !== undefined ? location : task.location;
    const nextOutcome = outcome !== undefined ? outcome : task.outcome;
    const nextRemarks = remarks !== undefined ? remarks : task.remarks;
    const nextScheduledDate = scheduledDate !== undefined ? scheduledDate || null : task.scheduled_date;

    await connection.query(
      `UPDATE tasks
       SET dtn = ?,
           due_date = ?,
           due_end_date = ?,
           scheduled_date = ?,
           location = ?,
           outcome = ?,
           remarks = ?,
           region = ?,
           assigned_to_user_id = ?,
           assigned_to_names = ?
       WHERE id = ?`,
      [
        nextDtn,
        nextDueDate,
        nextDueEndDate,
        nextScheduledDate,
        nextLocation,
        nextOutcome,
        nextRemarks,
        nextRegion,
        nextAssignedUserId,
        nextAssignedNames,
        id,
      ]
    );

    const actorName = user ? `${user.firstName} ${user.lastName}` : 'Authorized Officer';
    const actorOffice = user?.office || task.region;
    const validActorId = await resolveValidUserId(connection, user?.id);

    const addedList = Array.isArray(addedPersonnel)
      ? addedPersonnel.map((n: string) => String(n).trim()).filter(Boolean)
      : [];

    const activityAction =
      addedList.length > 0
        ? `Added assigned personnel to task: ${addedList.join(', ')}.`
        : assigneesChanged
        ? `Task reassigned to ${nextAssignedNames || 'Staff'} (${nextRegion}).`
        : 'Operational details updated.';

    const activityNotes =
      addedList.length > 0
        ? `Updated Assigned Personnel list: ${nextAssignedNames}`
        : assigneesChanged
        ? `Reassigned from "${task.assigned_to_names || 'Unassigned'}" to "${nextAssignedNames || 'Unassigned'}" (${nextRegion}).`
        : `Updated outcome to "${nextOutcome}" & location to "${nextLocation}"`;

    await connection.query(
      `INSERT INTO task_activity_logs (task_id, action, actor_name, actor_office, actor_user_id, notes, new_status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        activityAction,
        actorName,
        actorOffice,
        validActorId,
        activityNotes,
        task.status,
      ]
    );

    if ((addedList.length > 0 || assigneesChanged) && user) {
      await connection.query(
        `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          'TASK_ASSIGNED',
          validActorId,
          user.email,
          user.role,
          addedList.length > 0
            ? `Added personnel (${addedList.join(', ')}) to task "${task.task_title}".`
            : `Reassigned task "${task.task_title}" to ${nextAssignedNames} (${nextRegion}).`,
          id,
          task.task_title,
        ]
      );
    }

    await connection.commit();

    const updatedTask = await fetchTaskById(id);

    // Notify newly reassigned staff when personnel changed via Edit / Reassign
    if (assigneesChanged && addedList.length === 0 && nextAssignedNames) {
      sendTaskAssignedNotification({
        id,
        dtn: nextDtn,
        taskTitle: task.task_title,
        category: task.category,
        origin: task.origin,
        assignedTo: nextAssignedNames,
        assignedToUserId: nextAssignedUserId,
        region: nextRegion,
        dueDate: formatDueRangeForEmail(nextDueDate, nextDueEndDate),
        scheduledDate: nextScheduledDate ? formatDateColumn(nextScheduledDate) : undefined,
        location: nextLocation || 'In-Office / N/A',
        description: task.description || '',
        priority: task.priority || 'Normal',
        createdBy: actorName,
      }).catch((err) => console.warn('Task reassignment email notice:', err));
    }

    res.json(updatedTask);
  } catch (error) {
    await connection.rollback();
    console.error('Update task error:', error);
    res.status(500).json({ error: 'Failed to update task details' });
  } finally {
    connection.release();
  }
});

// DELETE /api/tasks/:id
router.delete('/:id', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const connection = await pool.getConnection();
  try {
    const { id } = req.params;
    const user = req.user;

    const [rows]: [any[], any] = await connection.query('SELECT * FROM tasks WHERE id = ?', [id]);
    if (rows.length === 0) {
      // Idempotent success if task is already deleted from MySQL
      return res.json({ success: true, message: 'Task deleted successfully' });
    }

    const task = rows[0];

    await connection.beginTransaction();

    // 1. Delete dispatch slip destinations for any dispatch slips belonging to this task
    const [slipRows]: [any[], any] = await connection.query(
      'SELECT id FROM dispatch_slips WHERE task_id = ?',
      [id]
    );
    for (const s of slipRows) {
      await connection.query('DELETE FROM dispatch_slip_destinations WHERE dispatch_slip_id = ?', [s.id]);
    }

    // 2. Delete dispatch slips belonging to this task
    await connection.query('DELETE FROM dispatch_slips WHERE task_id = ?', [id]);

    // 3. Delete activity logs belonging to this task
    await connection.query('DELETE FROM task_activity_logs WHERE task_id = ?', [id]);

    // 4. Delete the task itself
    await connection.query('DELETE FROM tasks WHERE id = ?', [id]);

    if (user) {
      try {
        const validActorId = await resolveValidUserId(connection, user.id);
        await connection.query(
          `INSERT INTO system_audit_logs (event_type, user_id, user_email, user_role, description, target_entity_id, target_entity_name)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            'TASK_DELETED',
            validActorId,
            user.email,
            user.role,
            `Deleted operational task "${task.task_title}" (${task.region}).`,
            id,
            task.task_title,
          ]
        );
      } catch (auditErr) {
        console.warn('Audit log write warning on task delete:', auditErr);
      }
    }

    await connection.commit();
    res.json({ success: true, message: 'Task deleted successfully' });
  } catch (error) {
    await connection.rollback();
    console.error('Delete task error:', error);
    res.status(500).json({ error: 'Failed to delete task from database' });
  } finally {
    connection.release();
  }
});

// POST /api/tasks/:id/remind - Send follow-up / reminder email to assigned/receiving staff
router.post('/:id/remind', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const connection = await pool.getConnection();
  try {
    const { id } = req.params;
    const { customNote } = req.body || {};
    const user = req.user;

    if (!user) {
      return res.status(401).json({ error: 'Active session required' });
    }

    const [rows]: [any[], any] = await connection.query(
      `SELECT t.*, u_rec.email AS received_by_email
       FROM tasks t
       LEFT JOIN users u_rec ON t.received_by_user_id = u_rec.id
       WHERE t.id = ? LIMIT 1`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }

    const task = rows[0];
    const senderName = `${user.firstName} ${user.lastName}`;
    const validActorId = await resolveValidUserId(connection, user.id);

    const emailResult = await sendTaskReminderNotification({
      task: {
        id: task.id,
        dtn: task.dtn,
        taskTitle: task.task_title,
        category: task.category,
        region: task.region,
        dueDate: formatDueRangeForEmail(task.due_date, task.due_end_date),
        status: task.status,
        priority: task.priority,
        assignedTo: task.assigned_to_names || 'Assigned Staff',
        assignedToUserId: task.assigned_to_user_id,
        receivedByEmail: task.received_by_email || null,
      },
      senderName,
      customNote: customNote ? String(customNote).trim() : undefined,
    });

    // Record reminder in task activity log
    const recipientSummary =
      emailResult.recipients.length > 0 ? emailResult.recipients.join(', ') : task.assigned_to_names || 'Assignee';

    await connection.query(
      `INSERT INTO task_activity_logs (task_id, action, actor_name, actor_office, actor_user_id, notes, new_status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        `Follow-up email reminder sent to ${recipientSummary}.`,
        senderName,
        user.office,
        validActorId,
        customNote
          ? `Reminder note: "${String(customNote).trim()}"`
          : task.status === 'Open'
          ? 'Reminded assignee to officially receive and accept the task.'
          : 'Reminded assignee to log progress update or mark task as completed.',
        task.status,
      ]
    );

    const updatedTask = await fetchTaskById(id);
    res.json({
      success: true,
      sent: emailResult.sent,
      mode: emailResult.mode,
      recipients: emailResult.recipients,
      error: emailResult.error,
      task: updatedTask,
    });
  } catch (error: any) {
    console.error('Send task reminder error:', error);
    res.status(500).json({ error: error?.message || 'Failed to send task reminder email' });
  } finally {
    connection.release();
  }
});

// POST /api/tasks/:id/sync-fis-activity - Push a specific task progress/activity log to FDA FIS (doctrack.fda.gov.ph)
router.post('/:id/sync-fis-activity', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const { remarkText } = req.body || {};
    const user = req.user;

    if (!user) {
      return res.status(401).json({ error: 'Active session required' });
    }

    const [rows]: [any[], any] = await pool.query('SELECT * FROM tasks WHERE id = ? LIMIT 1', [id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }

    const task = rows[0];
    const cleanDtn = String(task.dtn || '').trim();
    if (!/^[0-9]{14}$/.test(cleanDtn)) {
      return res.status(400).json({
        error: 'This task does not have a valid 14-digit numeric DTN.',
      });
    }

    const cleanRemark = String(remarkText || '').trim();
    if (!cleanRemark) {
      return res.status(400).json({
        error: 'Remark text is required to write to FDA FIS.',
      });
    }

    const fisRes = await writeSingleTaskActivityToFis({
      dtn: cleanDtn,
      rawRemark: cleanRemark,
      firstName: user.firstName,
      lastName: user.lastName,
      officeCode: user.office,
    });

    if (!fisRes.synced) {
      return res.status(400).json({
        error: fisRes.reason || 'Could not resolve DTN in FDA FIS.',
      });
    }

    res.json({
      success: true,
      mode: fisRes.mode,
      docrecID: fisRes.docrecID,
      finalRemarks: fisRes.finalRemarks,
    });
  } catch (error: any) {
    console.error('Sync task activity to FIS error:', error);
    res.status(500).json({ error: error?.message || 'Failed to sync task activity to FDA FIS.' });
  }
});

export default router;

