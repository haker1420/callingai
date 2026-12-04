import crypto from 'crypto';
import http from 'http';
import { Router, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { authenticateToken, type AuthRequest } from '../middleware/auth';
import { assertSafeExternalUrl } from './developer-api-routes';
import { sendWhatsAppMessage } from '../services/whatsapp-api-service';

const router = Router();
const SIP_CONTROL_PORT = Number(process.env.SIP_CONTROL_PORT || 5061);

function callSipBridge(payload: Record<string, any>): Promise<{ status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: SIP_CONTROL_PORT,
        path: '/call',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 15000,
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c.toString('utf8'); });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode || 200, data: JSON.parse(raw || '{}') });
          } catch {
            resolve({ status: res.statusCode || 200, data: { raw } });
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('SIP bridge timeout')));
    req.write(body);
    req.end();
  });
}

function isWithinIstCallingHours(): boolean {
  const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const hour = istNow.getUTCHours();
  return hour >= 9 && hour < 21; // 9:00 AM – 9:00 PM IST (TRAI compliant)
}

function normalizePhone(raw: any): string {
  const cleaned = String(raw || '').trim().replace(/[^\d+]/g, '');
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length >= 11 && !cleaned.startsWith('+')) return `+${digits}`;
  return cleaned;
}

/**
 * Smart multi-source lead payload extractor:
 * Supports Shopify COD Orders, IndiaMART / JustDial, Meta Lead Ads, Google Forms,
 * Elementor/WordPress, Zapier/Pabbly/Make, and generic JSON webhooks.
 */
function extractLeadFromPayload(sourceType: string, body: any): {
  name: string;
  phone: string;
  variables: Record<string, string>;
} {
  const b = body && typeof body === 'object' ? body : {};
  const vars: Record<string, string> = {};

  // Flatten top-level primitive fields into variables
  for (const [k, v] of Object.entries(b)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      vars[k] = String(v);
    }
  }

  let name = '';
  let phone = '';

  // 1. Shopify Order / COD webhook
  if (sourceType === 'shopify_cod' || b.order_number || b.shipping_address) {
    const addr = b.shipping_address || b.billing_address || b.customer?.default_address || {};
    name =
      addr.name ||
      [addr.first_name, addr.last_name].filter(Boolean).join(' ') ||
      [b.customer?.first_name, b.customer?.last_name].filter(Boolean).join(' ') ||
      b.name ||
      '';
    phone = addr.phone || b.phone || b.customer?.phone || '';
    if (b.order_number || b.name) vars.order_id = String(b.name || `#${b.order_number}`);
    if (b.total_price) vars.order_amount = `${b.currency || 'INR'} ${b.total_price}`;
    if (b.financial_status) vars.payment_status = String(b.financial_status);
    if (Array.isArray(b.line_items) && b.line_items.length > 0) {
      vars.items = b.line_items.map((li: any) => li.title || li.name).filter(Boolean).join(', ');
    }
    if (addr.city) vars.city = String(addr.city);
    if (addr.address1) vars.address = String(addr.address1);
  }

  // 2. IndiaMART / JustDial webhook
  const im = b.RESPONSE || b;
  if (!phone && (im.SENDER_MOBILE || im.SENDER_PHONE || im.mobile)) {
    phone = im.SENDER_MOBILE || im.SENDER_PHONE || im.mobile || '';
    name = name || im.SENDER_NAME || im.name || '';
    if (im.QUERY_PRODUCT_NAME) vars.product = String(im.QUERY_PRODUCT_NAME);
    if (im.SENDER_CITY) vars.city = String(im.SENDER_CITY);
    if (im.QUERY_MESSAGE) vars.inquiry = String(im.QUERY_MESSAGE);
  }

  // 3. Meta Lead Ads (field_data array)
  const fieldData =
    b.field_data ||
    b.entry?.[0]?.changes?.[0]?.value?.field_data ||
    null;
  if (Array.isArray(fieldData)) {
    for (const f of fieldData) {
      const key = String(f?.name || '').toLowerCase();
      const val = Array.isArray(f?.values) ? String(f.values[0] || '') : String(f?.value || '');
      if (key && val) vars[key] = val;
      if (!phone && /phone|mobile|whatsapp|contact/.test(key)) phone = val;
      if (!name && /name|full_name/.test(key)) name = val;
    }
  }

  // 4. Generic / Google Forms / Website / Zapier / Pabbly / Make
  if (!phone) {
    phone =
      b.phone ||
      b.phoneNumber ||
      b.phone_number ||
      b.mobile ||
      b.mobileNumber ||
      b.mobile_number ||
      b.whatsapp ||
      b.toNumber ||
      b.contact ||
      '';
  }
  if (!name) {
    name =
      b.name ||
      b.fullName ||
      b.full_name ||
      b.customer_name ||
      b.customerName ||
      b.lead_name ||
      [b.first_name || b.firstName, b.last_name || b.lastName].filter(Boolean).join(' ') ||
      '';
  }

  const normalizedPhone = normalizePhone(phone);
  const cleanName = String(name || '').trim();
  if (cleanName) vars.customer_name = cleanName;
  if (normalizedPhone) vars.customer_phone = normalizedPhone;
  vars.lead_source = sourceType;

  return { name: cleanName, phone: normalizedPhone, variables: vars };
}

async function executeLeadTrigger(trigger: any, rawPayload: any) {
  const { name, phone, variables } = extractLeadFromPayload(trigger.source_type, rawPayload);
  const logId = `ltlog_${crypto.randomBytes(8).toString('hex')}`;

  if (!phone || phone.replace(/\D/g, '').length < 7) {
    await db.execute(sql`
      INSERT INTO lead_trigger_logs (id, trigger_id, user_id, source_type, lead_name, lead_phone, payload, status, error_message, created_at)
      VALUES (${logId}, ${trigger.id}, ${trigger.user_id}, ${trigger.source_type}, ${name || null}, ${phone || null}, ${JSON.stringify(rawPayload || {})}::jsonb, 'skipped', 'No valid phone number found in webhook payload', NOW())
    `);
    return { ok: false, logId, error: 'No valid phone number found in payload' };
  }

  // Enforce KYC & calling hours
  const uRes = await db.execute(sql`SELECT id, role, kyc_status, credits FROM users WHERE id = ${trigger.user_id} LIMIT 1`);
  const owner: any = uRes.rows?.[0];
  if (!owner) return { ok: false, logId, error: 'Account not found' };

  if (owner.role !== 'admin' && owner.role !== 'super_admin' && owner.kyc_status !== 'approved') {
    await db.execute(sql`
      INSERT INTO lead_trigger_logs (id, trigger_id, user_id, source_type, lead_name, lead_phone, payload, status, error_message, created_at)
      VALUES (${logId}, ${trigger.id}, ${trigger.user_id}, ${trigger.source_type}, ${name || null}, ${phone}, ${JSON.stringify(rawPayload || {})}::jsonb, 'blocked', 'KYC verification required before outbound calling', NOW())
    `);
    return { ok: false, logId, error: 'KYC verification required' };
  }

  if (trigger.calling_hours_only && !isWithinIstCallingHours()) {
    await db.execute(sql`
      INSERT INTO lead_trigger_logs (id, trigger_id, user_id, source_type, lead_name, lead_phone, payload, status, error_message, created_at)
      VALUES (${logId}, ${trigger.id}, ${trigger.user_id}, ${trigger.source_type}, ${name || null}, ${phone}, ${JSON.stringify(rawPayload || {})}::jsonb, 'skipped_hours', 'Outside TRAI calling hours (9 AM – 9 PM IST)', NOW())
    `);
    return { ok: false, logId, error: 'Outside TRAI calling hours (9 AM – 9 PM IST)' };
  }

  await db.execute(sql`
    INSERT INTO lead_trigger_logs (id, trigger_id, user_id, source_type, lead_name, lead_phone, payload, status, created_at)
    VALUES (${logId}, ${trigger.id}, ${trigger.user_id}, ${trigger.source_type}, ${name || null}, ${phone}, ${JSON.stringify(rawPayload || {})}::jsonb, 'queued', NOW())
  `);
  await db.execute(sql`
    UPDATE lead_triggers SET total_triggered = total_triggered + 1, last_triggered_at = NOW() WHERE id = ${trigger.id}
  `);

  const delayMs = Math.max(0, Math.min(300, Number(trigger.delay_seconds) || 0)) * 1000;

  const fireCall = async () => {
    try {
      // Optional instant WhatsApp template on lead arrival
      if (trigger.whatsapp_template_id) {
        const tRes = await db.execute(sql`
          SELECT * FROM whatsapp_templates WHERE id = ${trigger.whatsapp_template_id} AND user_id = ${trigger.user_id} LIMIT 1
        `);
        const tpl: any = tRes.rows?.[0];
        if (tpl) {
          const replaceVars = (str: string) =>
            String(str || '')
              .replace(/\{\{\s*name\s*\}\}/gi, name || 'there')
              .replace(/\{\{\s*phone\s*\}\}/gi, phone);
          const waPayload: any = { phoneNumber: phone, type: tpl.template_type || 'text' };
          if (tpl.template_type === 'template') {
            waPayload.templateName = tpl.template_name;
            waPayload.templateLanguage = tpl.template_language || 'en';
            if (tpl.body_text) waPayload.field1 = replaceVars(tpl.body_text);
          } else if (tpl.template_type === 'media') {
            waPayload.mediaType = tpl.media_type || 'image';
            waPayload.mediaUrl = tpl.media_url;
            waPayload.caption = replaceVars(tpl.body_text || '');
          } else {
            waPayload.messageBody = replaceVars(tpl.body_text || '');
          }
          sendWhatsAppMessage(trigger.user_id, waPayload).catch(() => {});
        }
      }

      const resp = await callSipBridge({
        userId: trigger.user_id,
        agentId: trigger.agent_id,
        phoneNumberId: trigger.phone_number_id || null,
        toNumber: phone,
        contactName: name || null,
        variables,
        webhookUrl: trigger.sheets_webhook_url || null,
      });

      if (resp.status >= 200 && resp.status < 300 && resp.data?.success) {
        await db.execute(sql`
          UPDATE lead_trigger_logs SET status = 'called', call_id = ${resp.data.dbCallId || resp.data.callId || null} WHERE id = ${logId}
        `);
      } else {
        await db.execute(sql`
          UPDATE lead_trigger_logs SET status = 'failed', error_message = ${String(resp.data?.error || 'Call initiation failed')} WHERE id = ${logId}
        `);
      }
    } catch (err: any) {
      await db.execute(sql`
        UPDATE lead_trigger_logs SET status = 'failed', error_message = ${String(err?.message || 'Bridge error')} WHERE id = ${logId}
      `);
    }
  };

  if (delayMs > 0) {
    setTimeout(fireCall, delayMs);
  } else {
    fireCall();
  }

  return { ok: true, logId, leadName: name, leadPhone: phone, delaySeconds: delayMs / 1000 };
}

// ─── Dashboard CRUD Routes (JWT Auth) ─────────────────────────────────────────

router.get('/api/lead-triggers', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const r = await db.execute(sql`
      SELECT lt.*, a.name AS agent_name
      FROM lead_triggers lt
      LEFT JOIN agents a ON a.id = lt.agent_id
      WHERE lt.user_id = ${req.userId!}
      ORDER BY lt.created_at DESC
    `);
    const base = (process.env.APP_URL || 'https://callingai.in').replace(/\/+$/, '');
    const triggers = (r.rows || []).map((row: any) => ({
      ...row,
      webhookUrl: `${base}/api/lead-triggers/hook/${row.id}/${row.webhook_secret}`,
    }));
    res.json({ triggers });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load lead triggers' });
  }
});

router.post('/api/lead-triggers', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const {
      name,
      sourceType = 'website_form',
      agentId,
      phoneNumberId = null,
      delaySeconds = 5,
      callingHoursOnly = true,
      whatsappTemplateId = null,
      sheetsWebhookUrl = null,
    } = req.body || {};

    if (!String(name || '').trim()) return res.status(400).json({ error: 'Trigger name is required.' });
    if (!agentId) return res.status(400).json({ error: 'Please select an AI Agent.' });
    if (sheetsWebhookUrl) assertSafeExternalUrl(String(sheetsWebhookUrl));

    const id = `ltrig_${crypto.randomBytes(6).toString('hex')}`;
    const secret = crypto.randomBytes(14).toString('hex');

    const ins = await db.execute(sql`
      INSERT INTO lead_triggers (
        id, user_id, name, source_type, webhook_secret, agent_id, phone_number_id,
        delay_seconds, calling_hours_only, whatsapp_template_id, sheets_webhook_url,
        is_active, created_at, updated_at
      ) VALUES (
        ${id}, ${userId}, ${String(name).trim()}, ${String(sourceType)}, ${secret},
        ${String(agentId)}, ${phoneNumberId || null},
        ${Math.max(0, Math.min(300, Number(delaySeconds) || 0))},
        ${Boolean(callingHoursOnly)},
        ${whatsappTemplateId || null},
        ${sheetsWebhookUrl ? String(sheetsWebhookUrl).trim() : null},
        true, NOW(), NOW()
      )
      RETURNING *
    `);

    const row: any = ins.rows?.[0];
    const base = (process.env.APP_URL || 'https://callingai.in').replace(/\/+$/, '');
    res.status(201).json({
      success: true,
      trigger: { ...row, webhookUrl: `${base}/api/lead-triggers/hook/${row.id}/${row.webhook_secret}` },
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to create lead trigger' });
  }
});

router.patch('/api/lead-triggers/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { isActive, delaySeconds, callingHoursOnly, sheetsWebhookUrl } = req.body || {};
    if (sheetsWebhookUrl) assertSafeExternalUrl(String(sheetsWebhookUrl));

    await db.execute(sql`
      UPDATE lead_triggers
      SET is_active = COALESCE(${isActive !== undefined ? Boolean(isActive) : null}, is_active),
          delay_seconds = COALESCE(${delaySeconds !== undefined ? Math.max(0, Math.min(300, Number(delaySeconds) || 0)) : null}, delay_seconds),
          calling_hours_only = COALESCE(${callingHoursOnly !== undefined ? Boolean(callingHoursOnly) : null}, calling_hours_only),
          sheets_webhook_url = CASE WHEN ${sheetsWebhookUrl !== undefined} THEN ${sheetsWebhookUrl ? String(sheetsWebhookUrl).trim() : null} ELSE sheets_webhook_url END,
          updated_at = NOW()
      WHERE id = ${id} AND user_id = ${req.userId!}
    `);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to update lead trigger' });
  }
});

router.delete('/api/lead-triggers/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    await db.execute(sql`DELETE FROM lead_trigger_logs WHERE trigger_id = ${req.params.id} AND user_id = ${req.userId!}`);
    await db.execute(sql`DELETE FROM lead_triggers WHERE id = ${req.params.id} AND user_id = ${req.userId!}`);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete trigger' });
  }
});

router.get('/api/lead-triggers/:id/logs', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const r = await db.execute(sql`
      SELECT * FROM lead_trigger_logs
      WHERE trigger_id = ${req.params.id} AND user_id = ${req.userId!}
      ORDER BY created_at DESC
      LIMIT 50
    `);
    res.json({ logs: r.rows || [] });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch logs' });
  }
});

// 1-Click Test Trigger from Dashboard (Calls your own phone immediately!)
router.post('/api/lead-triggers/:id/test', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const r = await db.execute(sql`
      SELECT * FROM lead_triggers WHERE id = ${req.params.id} AND user_id = ${req.userId!} LIMIT 1
    `);
    const trigger: any = r.rows?.[0];
    if (!trigger) return res.status(404).json({ error: 'Trigger not found' });

    const { name = 'Test Lead', phone } = req.body || {};
    if (!phone) return res.status(400).json({ error: 'Enter a test phone number (e.g. +919876543210).' });

    const result = await executeLeadTrigger(
      { ...trigger, delay_seconds: 0, calling_hours_only: false },
      { name, phone, test: true }
    );
    if (!result.ok) return res.status(400).json(result);
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Test trigger failed' });
  }
});

// ─── Public Webhook Receiver (Meta Lead Ads, Shopify COD, IndiaMART, Google Forms, Website) ─

// Meta / Facebook Webhook Verification Challenge
router.get('/api/lead-triggers/hook/:triggerId/:secret', async (req: Request, res: Response) => {
  const { triggerId, secret } = req.params;
  const r = await db.execute(sql`
    SELECT id FROM lead_triggers WHERE id = ${triggerId} AND webhook_secret = ${secret} LIMIT 1
  `);
  if (!r.rows?.length) return res.status(403).send('Invalid verification token');
  const challenge = req.query['hub.challenge'];
  if (challenge) return res.status(200).send(String(challenge));
  res.json({ ok: true, status: 'Lead trigger webhook active' });
});

router.post('/api/lead-triggers/hook/:triggerId/:secret', async (req: Request, res: Response) => {
  try {
    const { triggerId, secret } = req.params;
    const r = await db.execute(sql`
      SELECT * FROM lead_triggers WHERE id = ${triggerId} AND webhook_secret = ${secret} LIMIT 1
    `);
    const trigger: any = r.rows?.[0];
    if (!trigger) return res.status(403).json({ error: 'Invalid trigger URL or secret' });
    if (!trigger.is_active) return res.status(200).json({ ok: false, message: 'Trigger is paused' });

    const result = await executeLeadTrigger(trigger, req.body || {});
    res.status(200).json(result);
  } catch (err: any) {
    console.error('[Lead Trigger Hook Err]', err);
    res.status(500).json({ error: err?.message || 'Webhook processing failed' });
  }
});

export default router;
