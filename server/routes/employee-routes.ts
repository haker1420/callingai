import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { Router, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { authenticateToken, type AuthRequest } from '../middleware/auth';

const router = Router();

export interface EmployeePermissions {
  dialer: boolean;
  live_monitor: boolean;
  calls_view_all: boolean;
  calls_view_own: boolean;
  agents_manage: boolean;
  campaigns_manage: boolean;
  contacts_manage: boolean;
  whatsapp_send: boolean;
  analytics_view: boolean;
  billing_view: boolean;
  developers_manage: boolean;
}

export const ROLE_PRESETS: Record<string, { label: string; permissions: EmployeePermissions }> = {
  human_agent: {
    label: 'Human Calling Agent',
    permissions: {
      dialer: true,
      live_monitor: false,
      calls_view_all: false,
      calls_view_own: true,
      agents_manage: false,
      campaigns_manage: false,
      contacts_manage: true,
      whatsapp_send: true,
      analytics_view: false,
      billing_view: false,
      developers_manage: false,
    },
  },
  supervisor: {
    label: 'Supervisor / Team Lead',
    permissions: {
      dialer: true,
      live_monitor: true,
      calls_view_all: true,
      calls_view_own: true,
      agents_manage: false,
      campaigns_manage: true,
      contacts_manage: true,
      whatsapp_send: true,
      analytics_view: true,
      billing_view: false,
      developers_manage: false,
    },
  },
  campaign_manager: {
    label: 'AI & Campaign Manager',
    permissions: {
      dialer: false,
      live_monitor: true,
      calls_view_all: true,
      calls_view_own: true,
      agents_manage: true,
      campaigns_manage: true,
      contacts_manage: true,
      whatsapp_send: true,
      analytics_view: true,
      billing_view: false,
      developers_manage: false,
    },
  },
  full_manager: {
    label: 'Operations Manager',
    permissions: {
      dialer: true,
      live_monitor: true,
      calls_view_all: true,
      calls_view_own: true,
      agents_manage: true,
      campaigns_manage: true,
      contacts_manage: true,
      whatsapp_send: true,
      analytics_view: true,
      billing_view: false,
      developers_manage: false,
    },
  },
};

function sanitizePermissions(raw: any, preset = 'human_agent'): EmployeePermissions {
  const base = ROLE_PRESETS[preset]?.permissions || ROLE_PRESETS.human_agent.permissions;
  if (!raw || typeof raw !== 'object') return { ...base };
  return {
    dialer: Boolean(raw.dialer),
    live_monitor: Boolean(raw.live_monitor),
    calls_view_all: Boolean(raw.calls_view_all),
    calls_view_own: raw.calls_view_own !== undefined ? Boolean(raw.calls_view_own) : true,
    agents_manage: Boolean(raw.agents_manage),
    campaigns_manage: Boolean(raw.campaigns_manage),
    contacts_manage: Boolean(raw.contacts_manage),
    whatsapp_send: Boolean(raw.whatsapp_send),
    analytics_view: Boolean(raw.analytics_view),
    billing_view: Boolean(raw.billing_view),
    developers_manage: Boolean(raw.developers_manage),
  };
}

function requireCompanyOwner(req: AuthRequest, res: Response): boolean {
  if (req.employeeId) {
    res.status(403).json({ error: 'Only the account owner or admin can manage employees.' });
    return false;
  }
  return true;
}

// GET /api/employees — List all employees for the company owner (or all for admin) + live today/total stats
router.get('/api/employees', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireCompanyOwner(req, res)) return;
    const ownerId = req.userId!;

    const empRes = await db.execute(sql`
      SELECT
        e.id, e.owner_user_id, e.name, e.email, e.phone,
        e.role_preset, e.permissions, e.daily_credit_limit,
        e.availability_status, e.is_active, e.last_login_at, e.created_at,
        COALESCE(s.calls_today, 0)::int AS calls_today,
        COALESCE(s.calls_total, 0)::int AS calls_total,
        COALESCE(s.talk_sec_today, 0)::int AS talk_sec_today,
        COALESCE(s.credits_today, 0)::double precision AS credits_today
      FROM company_employees e
      LEFT JOIN (
        SELECT
          employee_id,
          COUNT(*) AS calls_total,
          COUNT(*) FILTER (WHERE started_at >= CURRENT_DATE) AS calls_today,
          COALESCE(SUM(duration) FILTER (WHERE started_at >= CURRENT_DATE), 0) AS talk_sec_today,
          COALESCE(SUM(credits_used) FILTER (WHERE started_at >= CURRENT_DATE), 0) AS credits_today
        FROM calls
        WHERE employee_id IS NOT NULL
        GROUP BY employee_id
      ) s ON s.employee_id = e.id
      WHERE e.owner_user_id = ${ownerId}
      ORDER BY e.created_at DESC
    `);

    const employees = (empRes.rows || []).map((r: any) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      phone: r.phone || '',
      rolePreset: r.role_preset || 'human_agent',
      permissions: r.permissions || {},
      dailyCreditLimit: Number(r.daily_credit_limit || 0),
      availabilityStatus: r.availability_status || 'available',
      isActive: Boolean(r.is_active),
      lastLoginAt: r.last_login_at,
      createdAt: r.created_at,
      stats: {
        callsToday: Number(r.calls_today || 0),
        callsTotal: Number(r.calls_total || 0),
        talkSecondsToday: Number(r.talk_sec_today || 0),
        creditsUsedToday: Number(Number(r.credits_today || 0).toFixed(2)),
      },
    }));

    res.json({ employees, presets: ROLE_PRESETS });
  } catch (err: any) {
    console.error('[Employees GET]', err);
    res.status(500).json({ error: err?.message || 'Failed to load employees' });
  }
});

// POST /api/employees — Create a new employee with role preset & custom permissions
router.post('/api/employees', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireCompanyOwner(req, res)) return;
    const ownerId = req.userId!;
    const { name, email, password, phone, rolePreset, permissions, dailyCreditLimit } = req.body || {};

    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPwd = String(password || '');

    if (!cleanName || !cleanEmail || cleanPwd.length < 6) {
      return res.status(400).json({ error: 'Name, valid email, and password (min 6 characters) are required.' });
    }

    // Prevent email collision with existing users or employees
    const dupUser = await db.execute(sql`SELECT id FROM users WHERE LOWER(email) = ${cleanEmail} LIMIT 1`);
    if (dupUser.rows?.length) {
      return res.status(409).json({ error: 'This email is already registered as a main account.' });
    }
    const dupEmp = await db.execute(sql`SELECT id FROM company_employees WHERE LOWER(email) = ${cleanEmail} LIMIT 1`);
    if (dupEmp.rows?.length) {
      return res.status(409).json({ error: 'An employee with this email already exists.' });
    }

    const preset = String(rolePreset || 'human_agent');
    const finalPerms = sanitizePermissions(permissions, preset);
    const limitNum = Math.max(0, Number(dailyCreditLimit) || 0);
    const passwordHash = await bcrypt.hash(cleanPwd, 10);
    const id = `emp_${crypto.randomBytes(10).toString('hex')}`;

    await db.execute(sql`
      INSERT INTO company_employees (
        id, owner_user_id, name, email, password_hash, phone,
        role_preset, permissions, daily_credit_limit, availability_status, is_active
      ) VALUES (
        ${id}, ${ownerId}, ${cleanName}, ${cleanEmail}, ${passwordHash}, ${String(phone || '').trim() || null},
        ${preset}, ${JSON.stringify(finalPerms)}::jsonb, ${limitNum}, 'available', true
      )
    `);

    res.status(201).json({
      success: true,
      employee: {
        id,
        name: cleanName,
        email: cleanEmail,
        phone: String(phone || '').trim(),
        rolePreset: preset,
        permissions: finalPerms,
        dailyCreditLimit: limitNum,
        availabilityStatus: 'available',
        isActive: true,
      },
    });
  } catch (err: any) {
    console.error('[Employees POST]', err);
    res.status(500).json({ error: err?.message || 'Failed to create employee' });
  }
});

// PATCH /api/employees/:id — Update employee details, permissions, password, daily limit, or active status
router.patch('/api/employees/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireCompanyOwner(req, res)) return;
    const ownerId = req.userId!;
    const empId = String(req.params.id || '').trim();

    const existingRes = await db.execute(sql`
      SELECT * FROM company_employees WHERE id = ${empId} AND owner_user_id = ${ownerId} LIMIT 1
    `);
    const existing = (existingRes.rows?.[0] || null) as any;
    if (!existing) {
      return res.status(404).json({ error: 'Employee not found' });
    }

    const body = req.body || {};
    const name = body.name !== undefined ? String(body.name).trim() || existing.name : existing.name;
    const phone = body.phone !== undefined ? (String(body.phone).trim() || null) : existing.phone;
    const rolePreset = body.rolePreset !== undefined ? String(body.rolePreset) : existing.role_preset;
    const permissions = body.permissions !== undefined
      ? sanitizePermissions(body.permissions, rolePreset)
      : existing.permissions;
    const dailyCreditLimit = body.dailyCreditLimit !== undefined
      ? Math.max(0, Number(body.dailyCreditLimit) || 0)
      : Number(existing.daily_credit_limit || 0);
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : Boolean(existing.is_active);
    const passwordHash = body.password && String(body.password).length >= 6
      ? await bcrypt.hash(String(body.password), 10)
      : existing.password_hash;

    await db.execute(sql`
      UPDATE company_employees
      SET name = ${name},
          phone = ${phone},
          role_preset = ${rolePreset},
          permissions = ${JSON.stringify(permissions)}::jsonb,
          daily_credit_limit = ${dailyCreditLimit},
          is_active = ${isActive},
          password_hash = ${passwordHash},
          updated_at = NOW()
      WHERE id = ${empId} AND owner_user_id = ${ownerId}
    `);

    res.json({ success: true });
  } catch (err: any) {
    console.error('[Employees PATCH]', err);
    res.status(500).json({ error: err?.message || 'Failed to update employee' });
  }
});

// DELETE /api/employees/:id — Remove an employee
router.delete('/api/employees/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (!requireCompanyOwner(req, res)) return;
    const ownerId = req.userId!;
    const empId = String(req.params.id || '').trim();

    await db.execute(sql`
      DELETE FROM company_employees WHERE id = ${empId} AND owner_user_id = ${ownerId}
    `);
    res.json({ success: true });
  } catch (err: any) {
    console.error('[Employees DELETE]', err);
    res.status(500).json({ error: err?.message || 'Failed to delete employee' });
  }
});

// PATCH /api/employees/me/status — Employee toggles Available / On Break / Offline
router.patch('/api/employees/me/status', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.employeeId) {
      return res.status(400).json({ error: 'Only employee sessions can update availability status.' });
    }
    const status = String(req.body?.status || '').toLowerCase();
    if (!['available', 'on_break', 'offline'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status. Use available, on_break, or offline.' });
    }
    await db.execute(sql`
      UPDATE company_employees SET availability_status = ${status}, updated_at = NOW() WHERE id = ${req.employeeId}
    `);
    res.json({ success: true, availabilityStatus: status });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to update status' });
  }
});

export default router;
