import { Router, type Response } from 'express';
import http, { type IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import crypto from 'crypto';
import WebSocket, { WebSocketServer } from 'ws';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { authenticateToken, type AuthRequest } from '../middleware/auth';

const router = Router();
const BRIDGE_PORT = Number(process.env.SIP_CONTROL_PORT || 5061);
const BRIDGE_WS_URL = `ws://127.0.0.1:${BRIDGE_PORT}`;

// Use native http.request instead of undici fetch() because WHATWG fetch blocks SIP port 5061 ("bad port")
function bridgePostJson(pathname: string, payload: Record<string, any>): Promise<{ status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const bodyStr = JSON.stringify(payload || {});
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: BRIDGE_PORT,
        path: pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(bodyStr, 'utf8'),
        },
        timeout: 15_000,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk.toString('utf8');
        });
        res.on('end', () => {
          let data: any = {};
          try {
            data = JSON.parse(raw || '{}');
          } catch {
            data = { raw };
          }
          resolve({ status: res.statusCode || 500, data });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('SIP bridge request timed out'));
    });
    req.on('error', (err) => reject(err));
    req.write(bodyStr);
    req.end();
  });
}

function getSigningSecret(): string {
  return process.env.JWT_SECRET || process.env.SESSION_SECRET || 'callingai-dialer-ws-secret';
}

export function signDialerWsToken(callId: string, userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ callId, userId, exp: Date.now() + 15 * 60 * 1000 }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyDialerWsToken(token: string): { callId: string; userId: string } | null {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto
      .createHmac('sha256', getSigningSecret())
      .update(payload)
      .digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed?.callId || !parsed?.userId || Number(parsed.exp) < Date.now()) {
      return null;
    }
    return { callId: String(parsed.callId), userId: String(parsed.userId) };
  } catch {
    return null;
  }
}

router.get('/api/dialer/config', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const [userRes, phonesRes] = await Promise.all([
      db.execute(sql`SELECT id, credits, role FROM users WHERE id = ${userId} LIMIT 1`),
      db.execute(sql`
        SELECT id, phone_number, label, is_active
        FROM user_sip_phone_numbers
        WHERE user_id = ${userId} AND is_active = true
        ORDER BY created_at ASC
      `),
    ]);

    const userRow = (userRes.rows?.[0] || {}) as any;
    const phoneNumbers = (phonesRes.rows || []).map((p: any) => ({
      id: p.id,
      phoneNumber: p.phone_number,
      label: p.label || p.phone_number,
    }));

    res.json({
      credits: Number(userRow.credits) || 0,
      role: userRow.role || 'user',
      ratePerMinute: 1,
      phoneNumbers,
    });
  } catch (error: any) {
    console.error('[Dialer Config Error]', error);
    res.status(500).json({ error: error?.message || 'Failed to load dialer configuration' });
  }
});

router.post('/api/dialer/call', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { toNumber, phoneNumberId, contactName } = req.body || {};

    // Enforce company KYC approval for non-admin accounts before placing calls
    const ownerRes = await db.execute(sql`SELECT role, kyc_status FROM users WHERE id = ${userId} LIMIT 1`);
    const ownerRow = (ownerRes.rows?.[0] || {}) as any;
    const isAdminAccount = ownerRow.role === 'admin' || ownerRow.role === 'super_admin';
    if (!isAdminAccount) {
      const kycSubRes = await db.execute(sql`
        SELECT id FROM kyc_submissions WHERE user_id = ${userId} AND status = 'approved' LIMIT 1
      `);
      if (ownerRow.kyc_status !== 'approved' || !kycSubRes.rows?.length) {
        return res.status(403).json({
          error: 'KYC verification is required before making calls. Please submit your PAN & Aadhaar in KYC Verification (/app/kyc) and wait for Admin approval.',
          code: 'KYC_REQUIRED',
        });
      }
    }

    // Enforce employee dialer permission + daily credit cap
    if (req.employeeId) {
      const empRes = await db.execute(sql`
        SELECT is_active, permissions, daily_credit_limit, name
        FROM company_employees WHERE id = ${req.employeeId} LIMIT 1
      `);
      const emp = (empRes.rows?.[0] || null) as any;
      if (!emp || emp.is_active === false) {
        return res.status(403).json({ error: 'Your employee account is paused.' });
      }
      if (!emp.permissions?.dialer) {
        return res.status(403).json({ error: 'You do not have permission to place calls from the dialer.' });
      }
      const dailyLimit = Number(emp.daily_credit_limit || 0);
      if (dailyLimit > 0) {
        const usedRes = await db.execute(sql`
          SELECT COALESCE(SUM(credits_used), 0)::double precision AS used_today
          FROM calls
          WHERE employee_id = ${req.employeeId} AND started_at >= CURRENT_DATE
        `);
        const usedToday = Number((usedRes.rows?.[0] as any)?.used_today || 0);
        if (usedToday >= dailyLimit) {
          return res.status(403).json({
            error: `Daily credit limit reached (${usedToday.toFixed(1)} / ${dailyLimit} credits used today). Ask your manager to raise your limit.`,
          });
        }
      }
    }

    const { status, data } = await bridgePostJson('/dialer/call', {
      userId,
      toNumber,
      phoneNumberId: phoneNumberId || null,
      contactName: contactName || null,
      employeeId: req.employeeId || null,
      employeeName: req.employeeName || null,
    });

    if (status < 200 || status >= 300) {
      return res.status(status).json({ error: data.error || 'Failed to place call' });
    }

    const wsToken = signDialerWsToken(data.callId, userId);
    res.json({
      ...data,
      wsToken,
    });
  } catch (error: any) {
    console.error('[Dialer Call Error]', error);
    res.status(500).json({ error: error?.message || 'Failed to reach SIP calling service' });
  }
});

router.post('/api/dialer/hangup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { callId } = req.body || {};
    if (!callId) {
      return res.status(400).json({ error: 'callId is required' });
    }

    const { status, data } = await bridgePostJson('/hangup', { callId });
    res.status(status).json(data);
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Failed to hang up call' });
  }
});

router.post('/api/dialer/transfer', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { callId, targetNumber } = req.body || {};
    if (!callId || !targetNumber) {
      return res.status(400).json({ error: 'callId and targetNumber are required' });
    }

    const { status, data } = await bridgePostJson('/dialer/transfer', { callId, targetNumber });
    if (status < 200 || status >= 300) {
      return res.status(status).json({ error: data.error || 'Transfer failed' });
    }
    res.json(data);
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Failed to transfer call' });
  }
});

// ─── Human Transfer Agents Directory (per-user CRUD) ─────────────────────────
router.get('/api/dialer/human-agents', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const result = await db.execute(sql`
      SELECT id, name, phone_number, role, notes, is_active, created_at
      FROM human_transfer_agents
      WHERE user_id = ${userId} AND is_active = true
      ORDER BY created_at DESC
    `);
    const agents = (result.rows || []).map((row: any) => ({
      id: row.id,
      name: row.name,
      phoneNumber: row.phone_number,
      role: row.role,
      notes: row.notes || '',
      createdAt: row.created_at,
    }));
    res.json({ agents });
  } catch (error: any) {
    console.error('[Human Agents List Error]', error);
    res.status(500).json({ error: error?.message || 'Failed to load human agents' });
  }
});

router.post('/api/dialer/human-agents', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const name = String(req.body?.name || '').trim();
    const phoneNumber = String(req.body?.phoneNumber || '').trim().replace(/[^\d+]/g, '');
    const role = String(req.body?.role || 'Support Agent').trim();
    const notes = String(req.body?.notes || '').trim();

    if (!name || name.length < 2) {
      return res.status(400).json({ error: 'Please enter the agent name.' });
    }
    if (!phoneNumber || phoneNumber.replace(/\D/g, '').length < 7) {
      return res.status(400).json({ error: 'Please enter a valid mobile number (e.g. +919876543210).' });
    }

    const id = crypto.randomUUID();
    await db.execute(sql`
      INSERT INTO human_transfer_agents (id, user_id, name, phone_number, role, notes, is_active, created_at)
      VALUES (${id}, ${userId}, ${name}, ${phoneNumber}, ${role || 'Support Agent'}, ${notes || null}, true, NOW())
    `);

    res.status(201).json({
      success: true,
      agent: { id, name, phoneNumber, role: role || 'Support Agent', notes },
    });
  } catch (error: any) {
    console.error('[Human Agent Create Error]', error);
    res.status(500).json({ error: error?.message || 'Failed to add human agent' });
  }
});

router.delete('/api/dialer/human-agents/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const agentId = req.params.id;
    await db.execute(sql`
      DELETE FROM human_transfer_agents
      WHERE id = ${agentId} AND user_id = ${userId}
    `);
    res.json({ success: true });
  } catch (error: any) {
    console.error('[Human Agent Delete Error]', error);
    res.status(500).json({ error: error?.message || 'Failed to delete human agent' });
  }
});

export interface EmbedDialerTokenPayload {
  userId: string;
  phoneNumberId?: string | null;
  defaultTo?: string | null;
  contactName?: string | null;
  agentLabel?: string | null;
  exp: number;
}

export function signEmbedDialerToken(opts: {
  userId: string;
  phoneNumberId?: string | null;
  defaultTo?: string | null;
  contactName?: string | null;
  agentLabel?: string | null;
  ttlMinutes?: number;
}): { token: string; expiresInSeconds: number; expiresAt: string } {
  const ttlMin = Math.max(5, Math.min(480, Number(opts.ttlMinutes) || 60));
  const exp = Date.now() + ttlMin * 60 * 1000;
  const payloadObj: EmbedDialerTokenPayload = {
    userId: opts.userId,
    phoneNumberId: opts.phoneNumberId || null,
    defaultTo: opts.defaultTo || null,
    contactName: opts.contactName || null,
    agentLabel: opts.agentLabel || null,
    exp,
  };
  const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`embed:${payload}`)
    .digest('base64url');
  return {
    token: `${payload}.${sig}`,
    expiresInSeconds: ttlMin * 60,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifyEmbedDialerToken(token: string): EmbedDialerTokenPayload | null {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto
      .createHmac('sha256', getSigningSecret())
      .update(`embed:${payload}`)
      .digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as EmbedDialerTokenPayload;
    if (!parsed?.userId || Number(parsed.exp) < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

router.post('/api/dialer/embed-token', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { phoneNumberId, to, contactName, agentLabel, ttlMinutes } = req.body || {};
    const signed = signEmbedDialerToken({
      userId,
      phoneNumberId: phoneNumberId || null,
      defaultTo: to || null,
      contactName: contactName || null,
      agentLabel: agentLabel || null,
      ttlMinutes: ttlMinutes || 60,
    });
    const appBase = (process.env.APP_URL || 'https://callingai.in').replace(/\/+$/, '');
    const params = new URLSearchParams({ token: signed.token });
    if (to) params.set('to', String(to));
    if (contactName) params.set('name', String(contactName));
    const embedUrl = `${appBase}/embed/dialer?${params.toString()}`;
    const iframeHtml = `<iframe src="${embedUrl}" allow="microphone; autoplay" style="width:390px;height:590px;border:0;border-radius:24px;overflow:hidden;"></iframe>`;
    res.json({
      success: true,
      token: signed.token,
      expiresInSeconds: signed.expiresInSeconds,
      expiresAt: signed.expiresAt,
      embedUrl,
      iframeHtml,
      ratePerMinute: 1,
    });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Failed to mint embed dialer token' });
  }
});

// ─── Public Token-Authenticated Embed Dialer Endpoints (/api/embed/dialer/*) ─
router.get('/api/embed/dialer/config', async (req, res: Response) => {
  try {
    const token = String(req.query.token || '').trim();
    const verified = verifyEmbedDialerToken(token);
    if (!verified) {
      return res.status(401).json({ error: 'Embed dialer token is invalid or expired.' });
    }

    const [userRes, phonesRes, agentsRes] = await Promise.all([
      db.execute(sql`SELECT id, credits, role FROM users WHERE id = ${verified.userId} LIMIT 1`),
      db.execute(sql`
        SELECT id, phone_number, label
        FROM user_sip_phone_numbers
        WHERE user_id = ${verified.userId} AND is_active = true
        ORDER BY created_at ASC
      `),
      db.execute(sql`
        SELECT id, name, phone_number, role
        FROM human_transfer_agents
        WHERE user_id = ${verified.userId} AND is_active = true
        ORDER BY created_at DESC
      `),
    ]);

    const userRow = (userRes.rows?.[0] || {}) as any;
    const phoneNumbers = (phonesRes.rows || []).map((p: any) => ({
      id: p.id,
      phoneNumber: p.phone_number,
      label: p.label || p.phone_number,
    }));
    const humanAgents = (agentsRes.rows || []).map((a: any) => ({
      id: a.id,
      name: a.name,
      phoneNumber: a.phone_number,
      role: a.role,
    }));

    res.json({
      credits: Number(userRow.credits) || 0,
      role: userRow.role || 'user',
      ratePerMinute: 1,
      phoneNumbers,
      humanAgents,
      defaultPhoneNumberId: verified.phoneNumberId || phoneNumbers[0]?.id || '',
      defaultTo: verified.defaultTo || null,
      contactName: verified.contactName || null,
      agentLabel: verified.agentLabel || null,
      expiresAt: new Date(verified.exp).toISOString(),
    });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Failed to load embed dialer configuration' });
  }
});

router.post('/api/embed/dialer/call', async (req, res: Response) => {
  try {
    const { token, toNumber, phoneNumberId, contactName } = req.body || {};
    const verified = verifyEmbedDialerToken(String(token || ''));
    if (!verified) {
      return res.status(401).json({ error: 'Embed dialer token is invalid or expired.' });
    }

    const { status, data } = await bridgePostJson('/dialer/call', {
      userId: verified.userId,
      toNumber,
      phoneNumberId: phoneNumberId || verified.phoneNumberId || null,
      contactName: contactName || verified.contactName || null,
    });

    if (status < 200 || status >= 300) {
      return res.status(status).json({ error: data.error || 'Failed to place call' });
    }

    const wsToken = signDialerWsToken(data.callId, verified.userId);
    res.json({
      ...data,
      wsToken,
    });
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Failed to place call' });
  }
});

router.post('/api/embed/dialer/hangup', async (req, res: Response) => {
  try {
    const { token, callId } = req.body || {};
    const verified = verifyEmbedDialerToken(String(token || ''));
    if (!verified) {
      return res.status(401).json({ error: 'Embed dialer token is invalid or expired.' });
    }
    if (!callId) return res.status(400).json({ error: 'callId is required' });
    const { status, data } = await bridgePostJson('/hangup', { callId });
    res.status(status).json(data);
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Failed to hang up call' });
  }
});

router.post('/api/embed/dialer/transfer', async (req, res: Response) => {
  try {
    const { token, callId, targetNumber } = req.body || {};
    const verified = verifyEmbedDialerToken(String(token || ''));
    if (!verified) {
      return res.status(401).json({ error: 'Embed dialer token is invalid or expired.' });
    }
    if (!callId || !targetNumber) {
      return res.status(400).json({ error: 'callId and targetNumber are required' });
    }
    const { status, data } = await bridgePostJson('/dialer/transfer', { callId, targetNumber });
    if (status < 200 || status >= 300) {
      return res.status(status).json({ error: data.error || 'Transfer failed' });
    }
    res.json(data);
  } catch (error: any) {
    res.status(500).json({ error: error?.message || 'Failed to transfer call' });
  }
});

const dialerProxyWss = new WebSocketServer({ noServer: true });

export function handleDialerWebSocketUpgrade(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer
) {
  try {
    const parsed = new URL(request.url || '/', 'http://localhost');
    const token = parsed.searchParams.get('token') || '';
    const verified = verifyDialerWsToken(token);
    if (!verified) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    dialerProxyWss.handleUpgrade(request, socket, head, (clientWs) => {
      const upstreamUrl = `${BRIDGE_WS_URL}/ws/dialer?callId=${encodeURIComponent(verified.callId)}`;
      const upstreamWs = new WebSocket(upstreamUrl);
      const pendingFromClient: Array<{ data: any; isBinary: boolean }> = [];

      upstreamWs.on('open', () => {
        for (const item of pendingFromClient) {
          if (upstreamWs.readyState === WebSocket.OPEN) {
            upstreamWs.send(item.data, { binary: item.isBinary });
          }
        }
        pendingFromClient.length = 0;
      });

      upstreamWs.on('message', (data, isBinary) => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(data, { binary: isBinary });
        }
      });

      clientWs.on('message', (data, isBinary) => {
        if (upstreamWs.readyState === WebSocket.OPEN) {
          upstreamWs.send(data, { binary: isBinary });
        } else if (upstreamWs.readyState === WebSocket.CONNECTING && pendingFromClient.length < 30) {
          pendingFromClient.push({ data, isBinary });
        }
      });

      const closeBoth = () => {
        try { if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) clientWs.close(); } catch {}
        try { if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) upstreamWs.close(); } catch {}
      };

      clientWs.on('close', closeBoth);
      clientWs.on('error', closeBoth);
      upstreamWs.on('close', closeBoth);
      upstreamWs.on('error', () => {
        try {
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'error', message: 'Voice bridge disconnected' }));
          }
        } catch {}
        closeBoth();
      });
    });
  } catch {
    try { socket.destroy(); } catch {}
  }
}

export default router;
