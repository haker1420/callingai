/**
 * Developer REST API (/api/v1/*) + Dashboard Management (/api/developer/*)
 * Enables external apps/websites/Firebase backends to:
 *  - Trigger live outbound AI calls with dynamic variables & per-call webhooks
 *  - Check call status, transcripts, agents, and minute balances
 *  - Manage signed post-call webhooks
 *  - Manage live mid-call Custom HTTP Tools executed by Gemini Live during calls
 */

import http from 'http';
import crypto from 'crypto';
import * as fs from 'fs';
import path from 'path';
import { Router, Request, Response, NextFunction } from 'express';
import { pool } from '../db';
import { authenticateHybrid, type AuthRequest } from '../middleware/hybrid-auth';
import { GeminiService } from '../services/gemini-service';
import { signEmbedDialerToken } from './dialer-routes';
import { signEmbedMonitorToken } from './live-monitor-routes';
import { fetchFromR2 } from '../services/r2-storage';
import { sendWhatsAppMessage } from '../services/whatsapp-api-service';

const router = Router();
const SIP_CONTROL_PORT = Number(process.env.SIP_CONTROL_PORT || 5061);
const RESERVED_TOOL_NAMES = new Set(['book_appointment', 'transfer_call', 'end_call']);

// ─── SSRF Safety Check for External Webhook / Tool URLs ─────────────────────
export function assertSafeExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Invalid URL format. Please provide a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error('Private or local network URLs are not allowed for security reasons.');
  }
  return parsed;
}

function sanitizeToolName(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!clean || !/^[a-z][a-z0-9_]{1,47}$/.test(clean)) {
    throw new Error('Tool name must be 2–48 characters, start with a letter, and contain only lowercase letters, numbers, and underscores (e.g. check_booking).');
  }
  if (RESERVED_TOOL_NAMES.has(clean)) {
    throw new Error(`"${clean}" is a built-in system tool name. Please choose another name.`);
  }
  return clean;
}

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

function requestSipBridge(
  method: 'GET' | 'POST',
  path: string,
  payload?: Record<string, any>,
  timeoutMs = 10000
): Promise<{ statusCode: number; data: any }> {
  return new Promise((resolve, reject) => {
    const bodyStr = payload ? JSON.stringify(payload) : '';
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: SIP_CONTROL_PORT,
        path,
        method,
        family: 4,
        headers: payload
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(bodyStr),
            }
          : undefined,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk.toString('utf8'); });
        res.on('end', () => {
          try {
            resolve({ statusCode: res.statusCode || 500, data: raw ? JSON.parse(raw) : {} });
          } catch {
            resolve({ statusCode: res.statusCode || 500, data: { error: raw || 'Invalid SIP bridge response' } });
          }
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`SIP bridge request timed out after ${timeoutMs}ms`)));
    req.on('error', reject);
    if (payload) req.write(bodyStr);
    req.end();
  });
}

async function deliverSignedWebhook(url: string, secret: string, event: string, data: any) {
  assertSafeExternalUrl(url);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const payload = {
    id: `evt_${crypto.randomBytes(10).toString('hex')}`,
    event,
    timestamp: new Date().toISOString(),
    data,
  };
  const body = JSON.stringify(payload);
  const signature = crypto
    .createHmac('sha256', secret || 'unsigned')
    .update(`${timestamp}.${body}`)
    .digest('hex');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'CallEsego-Webhooks/1.0',
        'X-Webhook-Event': event,
        'X-Webhook-Timestamp': timestamp,
        'X-Webhook-Signature': `sha256=${signature}`,
      },
      body,
      signal: controller.signal,
    });
    const text = await res.text().catch(() => '');
    return {
      ok: res.ok,
      statusCode: res.status,
      latencyMs: Date.now() - started,
      responsePreview: text.slice(0, 500),
      error: res.ok ? null : `HTTP ${res.status}`,
    };
  } catch (err: any) {
    return {
      ok: false,
      statusCode: 0,
      latencyMs: Date.now() - started,
      responsePreview: '',
      error: err?.name === 'AbortError' ? 'Request timed out (8s)' : (err?.message || 'Network error'),
    };
  } finally {
    clearTimeout(timer);
  }
}

// ─── API Key Authentication Middleware for /api/v1/* ────────────────────────
interface ApiKeyRequest extends Request {
  apiUser?: {
    id: string;
    email: string;
    role: string;
    credits: number;
  };
  apiKeyId?: string;
}

async function authenticateDeveloperApiKey(req: ApiKeyRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = String(req.headers.authorization || '').trim();
    const xApiKey = String(req.headers['x-api-key'] || '').trim();
    let rawKey = '';
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      rawKey = authHeader.slice(7).trim();
    } else if (xApiKey) {
      rawKey = xApiKey;
    }

    if (!rawKey || !rawKey.startsWith('sk_live_')) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Provide a valid API key in "Authorization: Bearer sk_live_..." or "x-api-key" header.',
      });
    }

    const keyHash = hashApiKey(rawKey);
    const result = await pool.query(
      `SELECT k.id AS key_id, u.id, u.email, u.role, u.credits, u.is_active
       FROM developer_api_keys k
       JOIN users u ON u.id = k.user_id
       WHERE k.key_hash = $1 AND k.is_active = true
       LIMIT 1`,
      [keyHash]
    );

    const row = result.rows[0];
    if (!row || row.is_active === false) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'API key is invalid or revoked.',
      });
    }

    req.apiKeyId = row.key_id;
    req.apiUser = {
      id: row.id,
      email: row.email,
      role: row.role,
      credits: Number(row.credits || 0),
    };

    // Update last_used_at asynchronously (non-blocking)
    pool.query('UPDATE developer_api_keys SET last_used_at = NOW() WHERE id = $1', [row.key_id]).catch(() => {});
    return next();
  } catch (err: any) {
    console.error('[Developer API Auth] Error:', err?.message);
    return res.status(500).json({ error: 'Authentication error' });
  }
}

// ============================================================================
// PART A: Dashboard Management Routes (/api/developer/*) — JWT Authenticated
// ============================================================================

// --- 1. API Keys ---
router.get('/api/developer/keys', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT id, name, key_prefix, is_active, last_used_at, created_at
       FROM developer_api_keys
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.userId!]
    );
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load API keys' });
  }
});

router.post('/api/developer/keys', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const name = String(req.body?.name || '').trim() || 'Default API Key';
    const rawSecret = `sk_live_${crypto.randomBytes(24).toString('hex')}`;
    const keyHash = hashApiKey(rawSecret);
    const keyPrefix = `${rawSecret.slice(0, 14)}...${rawSecret.slice(-4)}`;

    const result = await pool.query(
      `INSERT INTO developer_api_keys (id, user_id, name, key_prefix, key_hash, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, true, NOW())
       RETURNING id, name, key_prefix, is_active, last_used_at, created_at`,
      [crypto.randomUUID(), req.userId!, name, keyPrefix, keyHash]
    );

    res.status(201).json({
      ...result.rows[0],
      apiKey: rawSecret, // Shown ONCE upon creation
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to create API key' });
  }
});

router.delete('/api/developer/keys/:id', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      'DELETE FROM developer_api_keys WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.userId!]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'API key not found' });
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete API key' });
  }
});

// --- 2. Post-Call Webhooks ---
const ALLOWED_WEBHOOK_EVENTS = [
  'call.started',
  'call.answered',
  'call.completed',
  'call.failed',
  'appointment.booked',
  'call.transferred',
];

router.get('/api/developer/webhooks', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT id, name, url, secret, events, is_active, last_status_code, last_error, last_triggered_at, created_at
       FROM developer_webhooks
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.userId!]
    );
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load webhooks' });
  }
});

router.post('/api/developer/webhooks', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const name = String(req.body?.name || '').trim() || 'Primary Webhook';
    const url = String(req.body?.url || '').trim();
    assertSafeExternalUrl(url);

    const reqEvents = Array.isArray(req.body?.events) ? req.body.events : ALLOWED_WEBHOOK_EVENTS;
    const events = reqEvents.filter((e: any) => ALLOWED_WEBHOOK_EVENTS.includes(String(e)));
    const finalEvents = events.length > 0 ? events : ALLOWED_WEBHOOK_EVENTS;
    const secret = `whsec_${crypto.randomBytes(20).toString('hex')}`;

    const result = await pool.query(
      `INSERT INTO developer_webhooks (id, user_id, name, url, secret, events, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::text[], true, NOW())
       RETURNING id, name, url, secret, events, is_active, last_status_code, last_error, last_triggered_at, created_at`,
      [crypto.randomUUID(), req.userId!, name, url, secret, finalEvents]
    );
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to create webhook' });
  }
});

router.patch('/api/developer/webhooks/:id', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const existingRes = await pool.query(
      'SELECT * FROM developer_webhooks WHERE id = $1 AND user_id = $2 LIMIT 1',
      [req.params.id, req.userId!]
    );
    const existing = existingRes.rows[0];
    if (!existing) return res.status(404).json({ error: 'Webhook not found' });

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
    const url = req.body?.url !== undefined ? String(req.body.url).trim() : existing.url;
    assertSafeExternalUrl(url);
    const isActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : existing.is_active;
    const events = Array.isArray(req.body?.events)
      ? req.body.events.filter((e: any) => ALLOWED_WEBHOOK_EVENTS.includes(String(e)))
      : existing.events;

    const updated = await pool.query(
      `UPDATE developer_webhooks
       SET name = $1, url = $2, is_active = $3, events = $4::text[]
       WHERE id = $5 AND user_id = $6
       RETURNING id, name, url, secret, events, is_active, last_status_code, last_error, last_triggered_at, created_at`,
      [name, url, isActive, events.length ? events : existing.events, req.params.id, req.userId!]
    );
    res.json(updated.rows[0]);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to update webhook' });
  }
});

router.delete('/api/developer/webhooks/:id', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      'DELETE FROM developer_webhooks WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.userId!]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Webhook not found' });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete webhook' });
  }
});

router.post('/api/developer/webhooks/:id/test', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const existingRes = await pool.query(
      'SELECT * FROM developer_webhooks WHERE id = $1 AND user_id = $2 LIMIT 1',
      [req.params.id, req.userId!]
    );
    const wh = existingRes.rows[0];
    if (!wh) return res.status(404).json({ error: 'Webhook not found' });

    const delivery = await deliverSignedWebhook(wh.url, wh.secret, 'webhook.test', {
      message: 'Test webhook delivery from CallEsego AI Calling Platform',
      webhookId: wh.id,
      sampleCall: {
        callId: 'sample-call-001',
        direction: 'outbound',
        status: 'completed',
        durationSeconds: 48,
        minutesDeducted: 1,
        audioTier: 'standard',
        variables: { booking_id: 'BK-1001', customer_name: 'Rahul Sharma' },
      },
    });

    await pool.query(
      `UPDATE developer_webhooks
       SET last_status_code = $1, last_error = $2, last_triggered_at = NOW()
       WHERE id = $3`,
      [delivery.statusCode || null, delivery.error, wh.id]
    ).catch(() => {});

    res.json(delivery);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to test webhook' });
  }
});

// --- 3. Live Mid-Call Custom HTTP Tools ---
router.get('/api/developer/tools', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT t.*, a.name AS agent_name
       FROM agent_webhook_tools t
       LEFT JOIN agents a ON a.id = t.agent_id
       WHERE t.user_id = $1
       ORDER BY t.created_at DESC`,
      [req.userId!]
    );
    res.json(result.rows);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load custom tools' });
  }
});

router.post('/api/developer/tools', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const name = sanitizeToolName(req.body?.name);
    const description = String(req.body?.description || '').trim();
    if (!description) return res.status(400).json({ error: 'Tool description is required so the AI knows when to call it.' });

    const url = String(req.body?.url || '').trim();
    assertSafeExternalUrl(url);

    const method = String(req.body?.method || 'POST').toUpperCase() === 'GET' ? 'GET' : 'POST';
    const agentId = req.body?.agent_id ? String(req.body.agent_id).trim() : null;
    if (agentId) {
      const agCheck = await pool.query('SELECT id FROM agents WHERE id = $1 AND user_id = $2 LIMIT 1', [agentId, req.userId!]);
      if (agCheck.rowCount === 0) return res.status(404).json({ error: 'Selected agent not found.' });
    }

    const headers = req.body?.headers && typeof req.body.headers === 'object' && !Array.isArray(req.body.headers)
      ? req.body.headers
      : {};
    const parameters = Array.isArray(req.body?.parameters)
      ? req.body.parameters
          .map((p: any) => ({
            name: String(p?.name || '').trim().replace(/[^a-zA-Z0-9_]/g, ''),
            type: ['STRING', 'NUMBER', 'BOOLEAN'].includes(String(p?.type || '').toUpperCase())
              ? String(p.type).toUpperCase()
              : 'STRING',
            description: String(p?.description || '').trim(),
            required: Boolean(p?.required),
          }))
          .filter((p: any) => p.name.length > 0)
      : [];

    const result = await pool.query(
      `INSERT INTO agent_webhook_tools (id, user_id, agent_id, name, description, method, url, headers, parameters, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, true, NOW())
       RETURNING *`,
      [crypto.randomUUID(), req.userId!, agentId, name, description, method, url, JSON.stringify(headers), JSON.stringify(parameters)]
    );

    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to create custom tool' });
  }
});

router.patch('/api/developer/tools/:id', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const existingRes = await pool.query(
      'SELECT * FROM agent_webhook_tools WHERE id = $1 AND user_id = $2 LIMIT 1',
      [req.params.id, req.userId!]
    );
    const existing = existingRes.rows[0];
    if (!existing) return res.status(404).json({ error: 'Tool not found' });

    const name = req.body?.name !== undefined ? sanitizeToolName(req.body.name) : existing.name;
    const description = req.body?.description !== undefined ? String(req.body.description).trim() : existing.description;
    const url = req.body?.url !== undefined ? String(req.body.url).trim() : existing.url;
    assertSafeExternalUrl(url);
    const method = req.body?.method !== undefined
      ? (String(req.body.method).toUpperCase() === 'GET' ? 'GET' : 'POST')
      : existing.method;
    const agentId = req.body?.agent_id !== undefined ? (req.body.agent_id ? String(req.body.agent_id).trim() : null) : existing.agent_id;
    const isActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : existing.is_active;
    const headers = req.body?.headers && typeof req.body.headers === 'object' ? req.body.headers : existing.headers;
    const parameters = Array.isArray(req.body?.parameters) ? req.body.parameters : existing.parameters;

    const updated = await pool.query(
      `UPDATE agent_webhook_tools
       SET agent_id = $1, name = $2, description = $3, method = $4, url = $5, headers = $6::jsonb, parameters = $7::jsonb, is_active = $8
       WHERE id = $9 AND user_id = $10
       RETURNING *`,
      [agentId, name, description, method, url, JSON.stringify(headers), JSON.stringify(parameters), isActive, req.params.id, req.userId!]
    );
    res.json(updated.rows[0]);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to update custom tool' });
  }
});

router.delete('/api/developer/tools/:id', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      'DELETE FROM agent_webhook_tools WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.userId!]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Tool not found' });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete custom tool' });
  }
});

router.post('/api/developer/tools/:id/test', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const existingRes = await pool.query(
      'SELECT * FROM agent_webhook_tools WHERE id = $1 AND user_id = $2 LIMIT 1',
      [req.params.id, req.userId!]
    );
    const tool = existingRes.rows[0];
    if (!tool) return res.status(404).json({ error: 'Tool not found' });

    assertSafeExternalUrl(tool.url);
    const sampleArgs: Record<string, any> = {};
    if (req.body?.arguments && typeof req.body.arguments === 'object') {
      Object.assign(sampleArgs, req.body.arguments);
    } else if (Array.isArray(tool.parameters)) {
      for (const p of tool.parameters) {
        sampleArgs[p.name] = p.type === 'NUMBER' ? 1 : p.type === 'BOOLEAN' ? true : `sample_${p.name}`;
      }
    }

    const customHeaders: Record<string, string> = {
      'User-Agent': 'CallEsego-LiveTools/1.0',
      'X-Tool-Name': tool.name,
    };
    if (tool.headers && typeof tool.headers === 'object') {
      for (const [k, v] of Object.entries(tool.headers)) {
        if (k && v !== undefined && v !== null) customHeaders[String(k)] = String(v);
      }
    }

    let targetUrl = tool.url;
    const fetchOpts: RequestInit = {
      method: tool.method === 'GET' ? 'GET' : 'POST',
      headers: customHeaders,
    };

    if (tool.method === 'GET') {
      const u = new URL(targetUrl);
      for (const [k, v] of Object.entries(sampleArgs)) {
        u.searchParams.set(k, String(v));
      }
      targetUrl = u.toString();
    } else {
      customHeaders['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify({
        toolName: tool.name,
        arguments: sampleArgs,
        call: {
          callId: 'test-call-preview',
          direction: 'outbound',
          callerNumber: '+918071033840',
          dialedNumber: '+919876543210',
          agentId: tool.agent_id,
          variables: {},
          isTest: true,
        },
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    fetchOpts.signal = controller.signal;
    const started = Date.now();

    try {
      const resp = await fetch(targetUrl, fetchOpts);
      const rawText = await resp.text().catch(() => '');
      let parsedBody: any = rawText;
      try { parsedBody = JSON.parse(rawText); } catch {}

      await pool.query(
        'UPDATE agent_webhook_tools SET last_status_code = $1, last_called_at = NOW() WHERE id = $2',
        [resp.status, tool.id]
      ).catch(() => {});

      res.json({
        ok: resp.ok,
        statusCode: resp.status,
        latencyMs: Date.now() - started,
        responseBody: typeof parsedBody === 'string' ? parsedBody.slice(0, 1000) : parsedBody,
      });
    } catch (err: any) {
      res.json({
        ok: false,
        statusCode: 0,
        latencyMs: Date.now() - started,
        error: err?.name === 'AbortError' ? 'Timed out after 7s' : (err?.message || 'Request failed'),
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to test custom tool' });
  }
});

// ============================================================================
// PART B: Public External Developer REST API (/api/v1/*) — API Key Auth
// ============================================================================

// GET /api/v1 — Public API health & discovery info (also served at https://api.callingai.in/)
router.get('/api/v1', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: 'CallingAI Developer API',
    version: 'v1',
    baseUrl: 'https://api.callingai.in/v1',
    docs: 'https://api.callingai.in/doc',
    endpoints: [
      'POST /v1/calls',
      'GET /v1/calls',
      'GET /v1/calls/active',
      'GET /v1/calls/:id',
      'GET /v1/calls/:id/recording',
      'POST /v1/calls/:id/transfer',
      'POST /v1/calls/:id/hangup',
      'GET /v1/agents',
      'GET /v1/agents/:id',
      'PATCH /v1/agents/:id',
      'GET /v1/agents/:id/tools',
      'POST /v1/agents/:id/tools',
      'DELETE /v1/agents/:id/tools/:toolId',
      'GET /v1/phone-numbers',
      'PATCH /v1/phone-numbers/:id',
      'POST /v1/dialer/token',
      'POST /v1/live-monitor/embed-token',
      'POST /v1/whatsapp/send',
      'GET /v1/balance',
    ],
  });
});

// GET /api/v1/balance — Account minutes & audio tier rates
router.get('/api/v1/balance', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const tiers = await GeminiService.getAudioTiers();
    const u = req.apiUser!;
    res.json({
      accountEmail: u.email,
      balanceMinutes: Number(u.credits.toFixed(2)),
      unlimited: u.role === 'admin',
      audioTiers: tiers.map((t) => ({
        tier: t.id,
        label: t.label,
        ratePerMinute: t.ratePerMinute,
        engine: t.engineLabel,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch balance' });
  }
});

// GET /api/v1/agents — List user's AI Voice Agents
router.get('/api/v1/agents', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const tiers = await GeminiService.getAudioTiers();
    const lowTier = tiers.find((t) => t.id === 'low')!;
    const stdTier = tiers.find((t) => t.id === 'standard')!;
    const hdTier = tiers.find((t) => t.id === 'hd')!;

    const result = await pool.query(
      `SELECT id, name, type, language, openai_voice, eleven_labs_voice_id, llm_model,
              first_message, transfer_enabled, transfer_phone_number, flow_id,
              pre_call_webhook_url, is_active, created_at
       FROM agents
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.apiUser!.id]
    );

    res.json({
      agents: result.rows.map((a) => {
        const rawModel = String(a.llm_model || '').toLowerCase();
        const isLow = rawModel === 'low' || rawModel.includes('low-cost') || rawModel === 'economy';
        const isHd = !isLow && (rawModel.includes('3.8') || rawModel.includes('3.1-flash-live') || rawModel === hdTier.modelId.toLowerCase());
        const tier = isLow ? lowTier : isHd ? hdTier : stdTier;
        return {
          id: a.id,
          name: a.name,
          type: a.type,
          language: a.language || 'en',
          voice: a.openai_voice || a.eleven_labs_voice_id || 'Kore',
          audioTier: tier.id,
          audioTierLabel: tier.shortLabel,
          ratePerMinute: tier.ratePerMinute,
          firstMessage: a.first_message || null,
          transferEnabled: Boolean(a.transfer_enabled),
          transferPhoneNumber: a.transfer_phone_number || null,
          flowId: a.flow_id || null,
          preCallWebhookUrl: a.pre_call_webhook_url || null,
          isActive: a.is_active,
          createdAt: a.created_at,
        };
      }),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to list agents' });
  }
});

// GET /api/v1/agents/:id — Fetch a single AI Voice Agent (including name, transfer & inbound pre-call webhook config)
router.get('/api/v1/agents/:id', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const r = await pool.query(
      `SELECT id, name, type, language, openai_voice, eleven_labs_voice_id, llm_model,
              system_prompt, first_message, transfer_enabled, transfer_phone_number, flow_id,
              pre_call_webhook_url, is_active, created_at
       FROM agents
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [req.params.id, req.apiUser!.id]
    );
    const a = r.rows[0];
    if (!a) return res.status(404).json({ error: 'Agent not found' });
    res.json({
      id: a.id,
      name: a.name,
      type: a.type,
      language: a.language || 'en',
      voice: a.openai_voice || a.eleven_labs_voice_id || 'Kore',
      firstMessage: a.first_message || null,
      systemPrompt: a.system_prompt || null,
      transferEnabled: Boolean(a.transfer_enabled),
      transferPhoneNumber: a.transfer_phone_number || null,
      flowId: a.flow_id || null,
      preCallWebhookUrl: a.pre_call_webhook_url || null,
      isActive: a.is_active,
      createdAt: a.created_at,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch agent' });
  }
});

// PATCH /api/v1/agents/:id — Update agent name, transferNumber, Inbound Pre-Call Webhook, prompt, greeting, or detach workflow via API
router.patch('/api/v1/agents/:id', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const agentId = String(req.params.id || '').trim();
    const {
      name,
      systemPrompt,
      firstMessage,
      language,
      transferEnabled,
      transferPhoneNumber,
      transferNumber,
      preCallWebhookUrl,
      preCallWebhookSecret,
      flowId,
      disableWorkflow,
      useFlow,
      isActive,
    } = req.body || {};

    const resolvedTransfer = transferPhoneNumber !== undefined ? transferPhoneNumber : transferNumber;

    if (preCallWebhookUrl) {
      assertSafeExternalUrl(String(preCallWebhookUrl));
    }

    const sets: string[] = [];
    const vals: any[] = [];
    const addField = (col: string, val: any) => {
      vals.push(val);
      sets.push(`${col} = $${vals.length}`);
    };

    if (name !== undefined) addField('name', String(name).trim());
    if (systemPrompt !== undefined) addField('system_prompt', String(systemPrompt));
    if (firstMessage !== undefined) addField('first_message', String(firstMessage));
    if (language !== undefined) addField('language', String(language).trim());
    if (transferEnabled !== undefined) addField('transfer_enabled', Boolean(transferEnabled));
    if (resolvedTransfer !== undefined) {
      const cleanNum = resolvedTransfer ? String(resolvedTransfer).trim() : null;
      addField('transfer_phone_number', cleanNum);
      if (transferEnabled === undefined && cleanNum) addField('transfer_enabled', true);
    }
    if (preCallWebhookUrl !== undefined) {
      addField('pre_call_webhook_url', preCallWebhookUrl ? String(preCallWebhookUrl).trim() : null);
    }
    if (preCallWebhookSecret !== undefined) {
      addField('pre_call_webhook_secret', preCallWebhookSecret ? String(preCallWebhookSecret).trim() : null);
    }
    // Explicit workflow control OR smart auto-detach when pushing custom systemPrompt / firstMessage / preCallWebhookUrl
    if (disableWorkflow === true || useFlow === false || flowId === null || flowId === '') {
      addField('flow_id', null);
    } else if (typeof flowId === 'string' && flowId.trim()) {
      addField('flow_id', flowId.trim());
    } else if (systemPrompt !== undefined || firstMessage !== undefined || preCallWebhookUrl !== undefined) {
      // Switching to external DB / custom system prompt mode: detach any old template workflow automatically
      addField('flow_id', null);
    }
    if (isActive !== undefined) addField('is_active', Boolean(isActive));

    if (sets.length === 0) {
      return res.status(400).json({ error: 'No updatable fields provided.' });
    }

    vals.push(agentId, req.apiUser!.id);
    const upd = await pool.query(
      `UPDATE agents
       SET ${sets.join(', ')}
       WHERE id = $${vals.length - 1} AND user_id = $${vals.length}
       RETURNING id, name, language, first_message, transfer_enabled, transfer_phone_number, flow_id, pre_call_webhook_url, is_active`,
      vals
    );
    const a = upd.rows[0];
    if (!a) return res.status(404).json({ error: 'Agent not found' });

    res.json({
      success: true,
      agent: {
        id: a.id,
        name: a.name,
        language: a.language,
        firstMessage: a.first_message,
        transferEnabled: Boolean(a.transfer_enabled),
        transferPhoneNumber: a.transfer_phone_number,
        flowId: a.flow_id || null,
        preCallWebhookUrl: a.pre_call_webhook_url,
        isActive: a.is_active,
      },
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to update agent' });
  }
});

// ─── Mid-Call Custom HTTP Tools API (/api/v1/agents/:id/tools) ──────────────
router.get('/api/v1/agents/:id/tools', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const agentId = String(req.params.id || '').trim();
    const r = await pool.query(
      `SELECT id, agent_id, name, description, method, url, headers, parameters, is_active, created_at
       FROM agent_webhook_tools
       WHERE user_id = $1 AND (agent_id = $2 OR agent_id IS NULL)
       ORDER BY created_at DESC`,
      [req.apiUser!.id, agentId]
    );
    res.json({ tools: r.rows });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to list agent tools' });
  }
});

router.post('/api/v1/agents/:id/tools', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const agentId = String(req.params.id || '').trim();
    const agCheck = await pool.query('SELECT id FROM agents WHERE id = $1 AND user_id = $2 LIMIT 1', [agentId, req.apiUser!.id]);
    if (agCheck.rowCount === 0) return res.status(404).json({ error: 'Agent not found' });

    const name = sanitizeToolName(req.body?.name);
    const description = String(req.body?.description || '').trim();
    if (!description) return res.status(400).json({ error: 'Tool description is required.' });

    const url = String(req.body?.url || '').trim();
    assertSafeExternalUrl(url);

    const method = String(req.body?.method || 'POST').toUpperCase() === 'GET' ? 'GET' : 'POST';
    const headers = req.body?.headers && typeof req.body.headers === 'object' && !Array.isArray(req.body.headers) ? req.body.headers : {};
    const parameters = Array.isArray(req.body?.parameters)
      ? req.body.parameters
          .map((p: any) => ({
            name: String(p?.name || '').trim().replace(/[^a-zA-Z0-9_]/g, ''),
            type: ['STRING', 'NUMBER', 'BOOLEAN'].includes(String(p?.type || '').toUpperCase()) ? String(p.type).toUpperCase() : 'STRING',
            description: String(p?.description || '').trim(),
            required: Boolean(p?.required),
          }))
          .filter((p: any) => p.name.length > 0)
      : [];

    const ins = await pool.query(
      `INSERT INTO agent_webhook_tools (id, user_id, agent_id, name, description, method, url, headers, parameters, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, true, NOW())
       RETURNING *`,
      [crypto.randomUUID(), req.apiUser!.id, agentId, name, description, method, url, JSON.stringify(headers), JSON.stringify(parameters)]
    );
    res.status(201).json({ success: true, tool: ins.rows[0] });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to register custom tool' });
  }
});

router.delete('/api/v1/agents/:id/tools/:toolId', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const r = await pool.query(
      'DELETE FROM agent_webhook_tools WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.toolId, req.apiUser!.id]
    );
    if (r.rowCount === 0) return res.status(404).json({ error: 'Tool not found' });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete tool' });
  }
});

// POST /api/enterprise-inquiry — Capture custom high-volume Enterprise plan inquiries
router.post('/api/enterprise-inquiry', async (req: Request, res: Response) => {
  try {
    const { name, company, email, phone, estimatedCredits, message, userId } = req.body || {};
    if (!name || !email || !phone) {
      return res.status(400).json({ error: 'Name, email, and phone number are required.' });
    }
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO enterprise_inquiries (id, user_id, name, company, email, phone, estimated_credits, message, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'new', NOW())`,
      [
        id,
        userId || null,
        String(name).trim(),
        company ? String(company).trim() : null,
        String(email).trim(),
        String(phone).trim(),
        estimatedCredits ? String(estimatedCredits).trim() : null,
        message ? String(message).trim() : null,
      ]
    );
    res.status(201).json({ success: true, id, message: 'Enterprise inquiry submitted! Our team will contact you shortly.' });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to submit inquiry' });
  }
});

// GET /api/v1/phone-numbers — List user's active TryVox SIP Caller IDs & Inbound Routing
router.get('/api/v1/phone-numbers', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT p.id, p.phone_number, p.label, p.agent_id, a.name AS agent_name, p.is_active, p.created_at
       FROM user_sip_phone_numbers p
       LEFT JOIN agents a ON a.id = p.agent_id
       WHERE p.user_id = $1 AND p.is_active = true
       ORDER BY p.created_at ASC`,
      [req.apiUser!.id]
    );
    res.json({
      phoneNumbers: result.rows.map((p) => ({
        id: p.id,
        phoneNumber: p.phone_number,
        label: p.label,
        agentId: p.agent_id,
        agentName: p.agent_name || null,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to list phone numbers' });
  }
});

// PATCH /api/v1/phone-numbers/:id — Programmatically assign/update inbound agentId routing on a phone number
router.patch('/api/v1/phone-numbers/:id', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const phoneId = String(req.params.id || '').trim();
    const { agentId, label } = req.body || {};

    let agentName: string | null = null;
    if (agentId !== undefined && agentId !== null && String(agentId).trim() !== '') {
      const agRes = await pool.query(
        'SELECT id, name FROM agents WHERE id = $1 AND user_id = $2 LIMIT 1',
        [String(agentId).trim(), req.apiUser!.id]
      );
      if (agRes.rowCount === 0) {
        return res.status(404).json({ error: 'Selected agentId not found in your account.' });
      }
      agentName = agRes.rows[0].name;
    }

    const sets: string[] = [];
    const vals: any[] = [];
    if (agentId !== undefined) {
      vals.push(agentId ? String(agentId).trim() : null);
      sets.push(`agent_id = $${vals.length}`);
    }
    if (label !== undefined) {
      vals.push(label ? String(label).trim() : null);
      sets.push(`label = $${vals.length}`);
    }
    if (sets.length === 0) {
      return res.status(400).json({ error: 'Provide agentId or label to update.' });
    }

    vals.push(phoneId, req.apiUser!.id);
    const upd = await pool.query(
      `UPDATE user_sip_phone_numbers
       SET ${sets.join(', ')}
       WHERE id = $${vals.length - 1} AND user_id = $${vals.length}
       RETURNING id, phone_number, label, agent_id`,
      vals
    );
    const p = upd.rows[0];
    if (!p) return res.status(404).json({ error: 'Phone number not found' });

    res.json({
      success: true,
      phoneNumber: {
        id: p.id,
        phoneNumber: p.phone_number,
        label: p.label,
        agentId: p.agent_id,
        agentName,
      },
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to update phone number routing' });
  }
});

// POST /api/v1/calls — Trigger a live Outbound AI Call with dynamic variables & optional per-call webhook
router.post('/api/v1/calls', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const {
      toNumber,
      agentId,
      phoneNumberId,
      contactName,
      variables,
      customPrompt,
      firstMessage,
      webhookUrl,
      transferNumber,
      transferTo,
    } = req.body || {};

    if (!toNumber || !String(toNumber).trim()) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'toNumber is required in E.164 format (e.g. "+919876543210").',
      });
    }

    if (webhookUrl) {
      assertSafeExternalUrl(String(webhookUrl));
    }

    const cleanVars =
      variables && typeof variables === 'object' && !Array.isArray(variables) ? variables : null;
    const resolvedTransferNumber = String(transferNumber || transferTo || '').trim() || null;

    const { statusCode, data } = await requestSipBridge(
      'POST',
      '/call',
      {
        userId: req.apiUser!.id,
        agentId: agentId || null,
        phoneNumberId: phoneNumberId || null,
        toNumber: String(toNumber).trim(),
        contactName: contactName ? String(contactName).trim() : null,
        variables: cleanVars,
        customPrompt: customPrompt ? String(customPrompt).trim() : null,
        firstMessageOverride: firstMessage ? String(firstMessage).trim() : null,
        webhookUrl: webhookUrl ? String(webhookUrl).trim() : null,
        transferNumber: resolvedTransferNumber,
      },
      10000
    );

    if (statusCode < 200 || statusCode >= 300) {
      return res.status(statusCode).json({
        error: data?.error || 'Failed to initiate AI call',
      });
    }

    return res.status(201).json({
      success: true,
      callId: data.callId,
      dbCallId: data.dbCallId || null,
      status: data.status || 'dialing',
      from: data.from,
      to: data.to,
      agent: data.agent,
      agentName: data.agent,
      voice: data.voice,
      audioTier: data.audioTier,
      ratePerMinute: data.ratePerMinute,
      transferNumber: resolvedTransferNumber,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Failed to trigger call' });
  }
});

// GET /api/v1/calls — List recent calls for this account
router.get('/api/v1/calls', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '25'), 10) || 25));
    const status = req.query.status ? String(req.query.status).trim() : null;
    const direction = req.query.direction ? String(req.query.direction).trim() : null;

    const params: any[] = [req.apiUser!.id];
    const where: string[] = ['c.user_id = $1'];
    if (status) {
      params.push(status);
      where.push(`c.status = $${params.length}`);
    }
    if (direction) {
      params.push(direction);
      where.push(`c.call_direction = $${params.length}`);
    }
    params.push(limit);

    const result = await pool.query(
      `SELECT c.id, c.agent_id, a.name AS agent_name, c.phone_number, c.from_number, c.to_number, c.status, c.call_direction,
              c.duration, c.transcript, c.was_transferred, c.transferred_to, c.credits_used,
              c.started_at, c.ended_at, c.metadata, c.created_at
       FROM calls c
       LEFT JOIN agents a ON a.id = c.agent_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.created_at DESC
       LIMIT $${params.length}`,
      params
    );

    res.json({
      calls: result.rows.map((c) => ({
        id: c.id,
        sipCallId: c.metadata?.sipCallId || null,
        agentId: c.agent_id,
        agentName: c.agent_name || c.metadata?.audioTierLabel || null,
        direction: c.call_direction,
        from: c.from_number,
        to: c.to_number,
        phoneNumber: c.phone_number,
        status: c.status,
        durationSeconds: c.duration || 0,
        minutesDeducted: Number(c.credits_used || 0),
        audioTier: c.metadata?.audioTier || 'standard',
        ratePerMinute: c.metadata?.ratePerMinute || 1,
        wasTransferred: Boolean(c.was_transferred),
        transferredTo: c.transferred_to || null,
        variables: c.metadata?.variables || null,
        bookedAppointments: c.metadata?.bookedAppointments || [],
        transcript: c.transcript || null,
        startedAt: c.started_at,
        endedAt: c.ended_at,
        createdAt: c.created_at,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to list calls' });
  }
});

// GET /api/v1/calls/active — List currently active live calls for this account
router.get('/api/v1/calls/active', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const { statusCode, data } = await requestSipBridge('GET', '/health', undefined, 4000);
    if (statusCode !== 200) return res.json({ calls: [] });
    const allCalls: any[] = Array.isArray(data?.activeCalls) ? data.activeCalls : [];
    const own = allCalls.filter((c) => c.userId === req.apiUser!.id);
    res.json({
      calls: own.map((c) => ({
        id: c.dbCallId || c.callId,
        sipCallId: c.callId,
        agentName: c.agent || null,
        direction: c.direction,
        from: c.from,
        to: c.to,
        status: c.status || 'in-progress',
        audioTier: c.audioTier || 'standard',
        startedAt: c.startedAt,
      })),
    });
  } catch (err: any) {
    res.json({ calls: [], error: err?.message });
  }
});

// GET /api/v1/calls/:id — Get single call detail by DB ID or SIP Call-ID
router.get('/api/v1/calls/:id', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const idParam = String(req.params.id || '').trim();
    const result = await pool.query(
      `SELECT c.id, c.agent_id, a.name AS agent_name, c.phone_number, c.from_number, c.to_number, c.status, c.call_direction,
              c.duration, c.transcript, c.ai_summary, c.sentiment, c.classification, c.recording_url,
              c.was_transferred, c.transferred_to, c.credits_used,
              c.started_at, c.ended_at, c.metadata, c.created_at
       FROM calls c
       LEFT JOIN agents a ON a.id = c.agent_id
       WHERE c.user_id = $1 AND (c.id = $2 OR c.metadata->>'sipCallId' = $2)
       LIMIT 1`,
      [req.apiUser!.id, idParam]
    );

    const c = result.rows[0];
    if (!c) {
      // Check if call is still active in SIP bridge
      try {
        const { data } = await requestSipBridge('GET', '/health', undefined, 3000);
        const live = (data?.activeCalls || []).find(
          (ac: any) => ac.callId === idParam || ac.dbCallId === idParam
        );
        if (live) {
          return res.json({
            id: live.dbCallId || live.callId,
            sipCallId: live.callId,
            agentName: live.agent || null,
            direction: live.direction,
            from: live.from,
            to: live.to,
            status: live.status || 'in-progress',
            startedAt: live.startedAt,
            inProgress: true,
          });
        }
      } catch {}
      return res.status(404).json({ error: 'Call not found' });
    }

    res.json({
      id: c.id,
      sipCallId: c.metadata?.sipCallId || null,
      agentId: c.agent_id,
      agentName: c.agent_name || c.metadata?.audioTierLabel || null,
      direction: c.call_direction,
      from: c.from_number,
      to: c.to_number,
      phoneNumber: c.phone_number,
      status: c.status,
      durationSeconds: c.duration || 0,
      minutesDeducted: Number(c.credits_used || 0),
      audioTier: c.metadata?.audioTier || 'standard',
      ratePerMinute: c.metadata?.ratePerMinute || 1,
      wasTransferred: Boolean(c.was_transferred),
      transferredTo: c.transferred_to || null,
      variables: c.metadata?.variables || null,
      bookedAppointments: c.metadata?.bookedAppointments || [],
      transcript: c.transcript || null,
      aiSummary: c.ai_summary || null,
      sentiment: c.sentiment || null,
      classification: c.classification || null,
      hasRecording: Boolean(c.recording_url),
      recordingEndpoint: c.recording_url ? `/v1/calls/${c.id}/recording` : null,
      startedAt: c.started_at,
      endedAt: c.ended_at,
      createdAt: c.created_at,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch call' });
  }
});

// POST /api/v1/calls/:id/transfer — Dynamically trigger live warm call transfer to a human agent number
router.post('/api/v1/calls/:id/transfer', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const idParam = String(req.params.id || '').trim();
    const targetNumber = String(req.body?.transferNumber || req.body?.transferTo || '').trim();
    if (!targetNumber) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'transferNumber (e.g. "+919876543210") is required.',
      });
    }

    // Verify ownership of the active call before transferring
    const health = await requestSipBridge('GET', '/health', undefined, 4000);
    const activeCall = (health.data?.activeCalls || []).find(
      (c: any) => c.callId === idParam || c.dbCallId === idParam
    );
    if (!activeCall) {
      return res.status(404).json({ error: 'Active call not found or already ended' });
    }
    if (activeCall.userId && activeCall.userId !== req.apiUser!.id && req.apiUser!.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied for this call' });
    }

    const { statusCode, data } = await requestSipBridge(
      'POST',
      '/dialer/transfer',
      { callId: activeCall.callId, targetNumber },
      8000
    );
    if (statusCode < 200 || statusCode >= 300) {
      return res.status(statusCode).json({ error: data?.error || 'Could not transfer call' });
    }
    res.json({
      success: true,
      callId: activeCall.callId,
      dbCallId: activeCall.dbCallId || null,
      transferredTo: targetNumber,
    });
  } catch (err: any) {
    res.status(503).json({ error: err?.message || 'SIP bridge unreachable' });
  }
});

// POST /api/v1/calls/:id/hangup — End an active live call from external backend
router.post('/api/v1/calls/:id/hangup', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const idParam = String(req.params.id || '').trim();
    const { statusCode, data } = await requestSipBridge('POST', '/hangup', { callId: idParam }, 5000);
    if (statusCode < 200 || statusCode >= 300) {
      return res.status(statusCode).json({ error: data?.error || 'Could not hang up call' });
    }
    res.json({ success: true, callId: idParam });
  } catch (err: any) {
    res.status(503).json({ error: err?.message || 'SIP bridge unreachable' });
  }
});

// POST /api/v1/dialer/token — Mint a short-lived signed token for the Embeddable Human Dialer (1 credit/min)
router.post('/api/v1/dialer/token', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const userId = req.apiUser!.id;
    const { phoneNumberId, to, contactName, agentLabel, ttlMinutes } = req.body || {};

    const signed = signEmbedDialerToken({
      userId,
      phoneNumberId: phoneNumberId || null,
      defaultTo: to ? String(to).trim() : null,
      contactName: contactName ? String(contactName).trim() : null,
      agentLabel: agentLabel ? String(agentLabel).trim() : null,
      ttlMinutes: ttlMinutes ? Number(ttlMinutes) : 60,
    });

    const appBase = (process.env.APP_URL || 'https://callingai.in').replace(/\/+$/, '');
    const params = new URLSearchParams({ token: signed.token });
    if (to) params.set('to', String(to).trim());
    if (contactName) params.set('name', String(contactName).trim());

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
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to generate embed dialer token' });
  }
});

// POST /api/v1/live-monitor/embed-token — Mint a signed token & iframe URL for Embeddable Live Call Monitor & Human Takeover
router.post('/api/v1/live-monitor/embed-token', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const userId = req.apiUser!.id;
    const { ttlMinutes, supervisorLabel } = req.body || {};

    const signed = signEmbedMonitorToken({
      userId,
      ttlMinutes: ttlMinutes ? Number(ttlMinutes) : 60,
      supervisorLabel: supervisorLabel ? String(supervisorLabel).trim() : null,
    });

    const appBase = (process.env.APP_URL || 'https://callingai.in').replace(/\/+$/, '');
    const embedUrl = `${appBase}/embed/live-monitor?token=${encodeURIComponent(signed.token)}`;
    const iframeHtml = `<iframe src="${embedUrl}" allow="microphone; autoplay" style="width:100%;height:680px;border:0;border-radius:16px;overflow:hidden;"></iframe>`;

    res.json({
      success: true,
      token: signed.token,
      expiresInSeconds: signed.expiresInSeconds,
      expiresAt: signed.expiresAt,
      embedUrl,
      iframeHtml,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to generate embed live monitor token' });
  }
});

// GET /api/v1/calls/:id/recording — Stream MP3 recording for a call via Developer API Key
router.get('/api/v1/calls/:id/recording', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const idParam = String(req.params.id || '').trim();
    const result = await pool.query(
      `SELECT id, recording_url FROM calls
       WHERE user_id = $1 AND (id = $2 OR metadata->>'sipCallId' = $2)
       LIMIT 1`,
      [req.apiUser!.id, idParam]
    );
    const c = result.rows[0];
    if (!c || !c.recording_url) {
      return res.status(404).json({ error: 'Recording not found for this call' });
    }

    const recUrl = String(c.recording_url);
    if (recUrl.startsWith('r2://')) {
      const { buffer, contentType } = await fetchFromR2(recUrl);
      res.setHeader('Content-Type', contentType || 'audio/mpeg');
      res.setHeader('Content-Length', buffer.length);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Disposition', `inline; filename="call-recording-${c.id}.mp3"`);
      return res.send(buffer);
    }

    if (recUrl.startsWith('local://')) {
      const safeName = path.basename(recUrl.replace(/^local:\/\//i, ''));
      const localPath = path.join('/opt/ai-call/recordings', safeName);
      if (fs.existsSync(localPath)) {
        const audioBuffer = fs.readFileSync(localPath);
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Content-Length', audioBuffer.length);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Disposition', `inline; filename="call-recording-${c.id}.mp3"`);
        return res.send(audioBuffer);
      }
    }

    return res.status(404).json({ error: 'Recording file unavailable' });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to stream recording' });
  }
});

// POST /api/v1/whatsapp/send — Send a WhatsApp message (Template, Text, or Media) using user's connected WhatsApp API
router.post('/api/v1/whatsapp/send', authenticateDeveloperApiKey, async (req: ApiKeyRequest, res: Response) => {
  try {
    const userId = req.apiUser!.id;
    const result = await sendWhatsAppMessage(userId, {
      ...(req.body || {}),
      source: 'manual',
    });
    if (!result.success) {
      return res.status(400).json(result);
    }
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to send WhatsApp message' });
  }
});

export default router;
