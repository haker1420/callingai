/**
 * TryVox Webhooks, SIP Bridge Status & Outbound AI Calling Routes
 */

import http from 'http';
import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { TryVoxService } from '../services/tryvox-service';
import { authenticateHybrid, type AuthRequest } from '../middleware/hybrid-auth';

const router = Router();
const SIP_CONTROL_PORT = Number(process.env.SIP_CONTROL_PORT || 5061);

function requestSipBridge(
  method: 'GET' | 'POST',
  path: string,
  payload?: Record<string, any>,
  timeoutMs = 5000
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
        res.on('data', (chunk) => {
          raw += chunk.toString('utf8');
        });
        res.on('end', () => {
          try {
            const parsed = raw ? JSON.parse(raw) : {};
            resolve({ statusCode: res.statusCode || 500, data: parsed });
          } catch {
            resolve({ statusCode: res.statusCode || 500, data: { error: raw || 'Invalid response from SIP bridge' } });
          }
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`SIP bridge request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    if (payload) req.write(bodyStr);
    req.end();
  });
}

// Verify TryVox REST credentials (authenticated)
router.post('/verify', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const { authId, authToken } = req.body;
    if (!authId || !authToken) {
      return res.status(400).json({ error: 'Auth ID and Auth Token are required.' });
    }
    const verification = await TryVoxService.verifyAccount(authId, authToken);
    res.json(verification);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Verification failed' });
  }
});

// Live SIP Bridge Status (active calls + TryVox SIP registration state)
router.get('/sip-status', authenticateHybrid, async (_req: AuthRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  try {
    const { statusCode, data } = await requestSipBridge('GET', '/health', undefined, 3000);
    if (statusCode < 200 || statusCode >= 300) {
      return res.status(503).json({ ok: false, error: 'SIP bridge unavailable', activeCalls: [], gateways: [] });
    }
    return res.json(data);
  } catch (err: any) {
    console.warn('[TryVox SIP Status] Bridge check failed:', err?.message);
    return res.json({
      ok: false,
      error: err?.message || 'SIP bridge offline',
      activeCalls: [],
      gateways: [],
    });
  }
});

// Initiate a live Outbound AI Call via TryVox SIP Trunk -> Google Gemini Live
router.post('/outbound-call', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { toNumber, phoneNumberId, agentId, contactName } = req.body || {};
    if (!toNumber || !String(toNumber).trim()) {
      return res.status(400).json({ error: 'Destination phone number is required.' });
    }

    // Enforce KYC approval for non-admin accounts before placing outbound AI calls
    const ownerRes = await db.execute(sql`SELECT role, kyc_status FROM users WHERE id = ${userId} LIMIT 1`);
    const ownerRow = (ownerRes.rows?.[0] || {}) as any;
    const isAdminAccount = ownerRow.role === 'admin' || ownerRow.role === 'super_admin';
    if (!isAdminAccount) {
      const kycSubRes = await db.execute(sql`
        SELECT id FROM kyc_submissions WHERE user_id = ${userId} AND status = 'approved' LIMIT 1
      `);
      if (ownerRow.kyc_status !== 'approved' || !kycSubRes.rows?.length) {
        return res.status(403).json({
          error: 'KYC verification is required before placing AI calls. Please submit your PAN & Aadhaar in KYC Verification (/app/kyc) and wait for Admin approval.',
          code: 'KYC_REQUIRED',
        });
      }
    }

    const { statusCode, data } = await requestSipBridge(
      'POST',
      '/call',
      {
        userId,
        agentId: agentId || null,
        phoneNumberId: phoneNumberId || null,
        toNumber: String(toNumber).trim(),
        contactName: contactName ? String(contactName).trim() : null,
      },
      10000
    );

    if (statusCode < 200 || statusCode >= 300) {
      return res.status(statusCode).json({ error: data.error || 'Failed to place outbound call' });
    }

    return res.json(data);
  } catch (err: any) {
    console.error('[TryVox Outbound Call] Error:', err?.message);
    return res.status(503).json({
      error: err?.message || 'Could not reach the SIP-to-Gemini outbound bridge.',
    });
  }
});

// Hang up an active call
router.post('/hangup', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const { callId } = req.body || {};
    if (!callId) {
      return res.status(400).json({ error: 'callId is required' });
    }

    const { statusCode, data } = await requestSipBridge('POST', '/hangup', { callId }, 5000);
    if (statusCode < 200 || statusCode >= 300) {
      return res.status(statusCode).json({ error: data.error || 'Failed to hang up call' });
    }
    return res.json(data);
  } catch (err: any) {
    return res.status(503).json({ error: err?.message || 'SIP bridge unreachable' });
  }
});

// TryVox Webhook: Inbound Call Answer callback
router.all('/webhook/answer', async (_req: Request, res: Response) => {
  try {
    const xml = TryVoxService.generateVoxXml({
      sayText: 'Welcome to your AI calling system powered by TryVox and Google Gemini.',
    });
    res.setHeader('Content-Type', 'text/xml');
    res.send(xml);
  } catch {
    res.status(500).send('<Response><Say>An error occurred.</Say></Response>');
  }
});

// TryVox Webhook: Call Hangup callback
router.all('/webhook/hangup', async (req: Request, res: Response) => {
  console.log('[TryVox Webhook] Call hung up:', req.body || req.query);
  res.json({ success: true });
});

// ─── TryVox Master Admin Test & Self-Serve Number Store ──────────────────────
router.post('/admin/test', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    if (req.userRole !== 'admin' && req.userRole !== 'super_admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    const cfg = await TryVoxService.getMasterConfig();
    const authId = String(req.body?.authId || cfg.authId || '').trim();
    const rawToken = String(req.body?.authToken || '').trim();
    const authToken = rawToken && !rawToken.startsWith('••••') ? rawToken : cfg.authToken;

    if (!authId || !authToken) {
      return res.json({
        connected: false,
        error: 'Please enter TryVox Auth ID and Auth Token first.',
      });
    }

    const result = await TryVoxService.verifyAccount(authId, authToken);
    if (!result.success) {
      return res.json({ connected: false, error: result.error });
    }
    return res.json({
      connected: true,
      ownedNumbersCount: result.ownedNumbersCount || 0,
      trunks: result.trunks || [],
    });
  } catch (err: any) {
    res.status(500).json({ connected: false, error: err?.message || 'TryVox test failed' });
  }
});

// Customer: check if Self-Serve Number Store is enabled + pricing
router.get('/store/config', authenticateHybrid, async (_req: AuthRequest, res: Response) => {
  try {
    const cfg = await TryVoxService.getMasterConfig();
    res.json({
      enabled: cfg.enabled,
      priceCredits: cfg.numberPriceCredits,
      countries: [
        { code: 'IN', name: 'India (+91)', dialCode: '+91' },
        { code: 'US', name: 'United States (+1)', dialCode: '+1' },
        { code: 'GB', name: 'United Kingdom (+44)', dialCode: '+44' },
        { code: 'AE', name: 'UAE (+971)', dialCode: '+971' },
      ],
    });
  } catch (err: any) {
    res.status(500).json({ enabled: false, error: err?.message });
  }
});

// Customer: search live available phone numbers from TryVox inventory
router.get('/store/search', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const cfg = await TryVoxService.getMasterConfig();
    if (!cfg.enabled) {
      return res.status(400).json({ error: 'Instant Number Store is not enabled yet. Contact admin.' });
    }
    const country = String(req.query.country || 'IN').toUpperCase();
    const contains = String(req.query.contains || '').trim();
    const result = await TryVoxService.searchInventory(country, contains, 24);
    if (!result.success) {
      return res.status(400).json({ error: result.error || 'Could not search number inventory' });
    }
    res.json({
      numbers: result.numbers,
      priceCredits: cfg.numberPriceCredits,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Search failed' });
  }
});

// Customer: 1-click buy & activate a phone number using CallingAI credits
router.post('/store/buy', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const cfg = await TryVoxService.getMasterConfig();
    if (!cfg.enabled) {
      return res.status(400).json({ error: 'Instant Number Store is not enabled.' });
    }

    const e164 = String(req.body?.e164 || '').trim();
    const country = String(req.body?.country || 'IN').toUpperCase();
    const label = String(req.body?.label || '').trim() || `Business Line (${e164})`;
    if (!e164 || e164.length < 8) {
      return res.status(400).json({ error: 'Valid E.164 phone number is required.' });
    }

    // Check user credit balance & KYC approval (admins bypass both)
    const userRes = await db.execute(sql`SELECT id, role, credits, kyc_status FROM users WHERE id = ${userId} LIMIT 1`);
    const user = (userRes.rows?.[0] || null) as any;
    if (!user) return res.status(404).json({ error: 'User not found' });

    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    if (!isAdmin) {
      const kycCheck = await db.execute(sql`
        SELECT id FROM kyc_submissions WHERE user_id = ${userId} AND status = 'approved' LIMIT 1
      `);
      if (user.kyc_status !== 'approved' || !kycCheck.rows?.length) {
        return res.status(403).json({
          error: 'KYC verification is required before purchasing a phone number. Please submit your PAN & Aadhaar in KYC Verification (/app/kyc) and wait for Admin approval.',
          code: 'KYC_REQUIRED',
        });
      }
    }
    const priceCredits = isAdmin ? 0 : cfg.numberPriceCredits;
    if (!isAdmin && Number(user.credits || 0) < priceCredits) {
      return res.status(402).json({
        error: `Insufficient credits. You need ${priceCredits} credits to purchase this number (current balance: ${Number(user.credits || 0)}).`,
      });
    }

    // Purchase number from TryVox Master Inventory
    const buyRes = await TryVoxService.purchaseNumber(e164, 'PAY_AS_YOU_GO');
    if (!buyRes.success) {
      return res.status(400).json({ error: buyRes.error || 'TryVox could not provision this number.' });
    }

    const providerId = String(buyRes.data?.id || buyRes.data?.number_id || crypto.randomUUID());
    const phoneId = crypto.randomUUID();

    // Deduct credits + log transaction
    if (priceCredits > 0) {
      await db.execute(sql`
        UPDATE users SET credits = GREATEST(0, COALESCE(credits, 0) - ${priceCredits}) WHERE id = ${userId}
      `);
      await db.execute(sql`
        INSERT INTO credit_transactions (id, user_id, type, amount, description, reference, created_at)
        VALUES (${crypto.randomUUID()}, ${userId}, 'purchase', ${-priceCredits}, ${`Purchased Phone Number ${e164}`}, ${`phone:${phoneId}`}, NOW())
      `).catch(() => {});
    }

    // Save activated phone number directly into CallingAI phone_numbers table (28-day renewal cycle)
    await db.execute(sql`
      INSERT INTO phone_numbers (
        id, user_id, phone_number, twilio_sid, friendly_name, country,
        capabilities, status, is_system_pool, monthly_credits, next_billing_date, purchased_at, created_at
      ) VALUES (
        ${phoneId}, ${userId}, ${e164}, ${`tryvox_${providerId}`}, ${label}, ${country},
        ${JSON.stringify({ voice: true, sms: false, provider: 'tryvox', renewalDays: 28 })}::jsonb,
        'active', false, ${cfg.numberPriceCredits}, NOW() + INTERVAL '28 days', NOW(), NOW()
      )
    `);

    res.status(201).json({
      success: true,
      phoneNumber: {
        id: phoneId,
        phoneNumber: e164,
        friendlyName: label,
        country,
        status: 'active',
        creditsCharged: priceCredits,
        renewalDays: 28,
        monthlyCredits: cfg.numberPriceCredits,
      },
    });
  } catch (err: any) {
    console.error('[TryVox Store Buy]', err);
    res.status(500).json({ error: err?.message || 'Failed to purchase phone number' });
  }
});

// Customer: Renew a pending_renewal (or active) TryVox number for another 28 days (249 credits)
router.post('/store/renew/:phoneId', authenticateHybrid, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const phoneId = String(req.params.phoneId || '').trim();
    const cfg = await TryVoxService.getMasterConfig();

    const phoneRes = await db.execute(sql`
      SELECT * FROM phone_numbers WHERE id = ${phoneId} AND user_id = ${userId} LIMIT 1
    `);
    const phone = (phoneRes.rows?.[0] || null) as any;
    if (!phone) return res.status(404).json({ error: 'Phone number not found' });
    if (phone.status === 'released') {
      return res.status(400).json({ error: 'This number was already released. Please purchase a new number from the store.' });
    }

    const userRes = await db.execute(sql`SELECT id, role, credits FROM users WHERE id = ${userId} LIMIT 1`);
    const user = (userRes.rows?.[0] || null) as any;
    const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
    const renewCredits = isAdmin ? 0 : (Number(phone.monthly_credits) || cfg.numberPriceCredits || 249);

    if (!isAdmin && Number(user?.credits || 0) < renewCredits) {
      return res.status(402).json({
        error: `Insufficient credits to renew (${renewCredits} credits required for 28 days). Please top up your credits.`,
      });
    }

    if (renewCredits > 0) {
      await db.execute(sql`
        UPDATE users SET credits = GREATEST(0, COALESCE(credits, 0) - ${renewCredits}) WHERE id = ${userId}
      `);
      await db.execute(sql`
        INSERT INTO credit_transactions (id, user_id, type, amount, description, reference, created_at)
        VALUES (${crypto.randomUUID()}, ${userId}, 'purchase', ${-renewCredits}, ${`28-day renewal for phone number ${phone.phone_number}`}, ${`phone-renew:${phoneId}`}, NOW())
      `).catch(() => {});
    }

    await db.execute(sql`
      UPDATE phone_numbers
      SET status = 'active',
          next_billing_date = NOW() + INTERVAL '28 days'
      WHERE id = ${phoneId}
    `);

    res.json({
      success: true,
      status: 'active',
      creditsCharged: renewCredits,
      renewalDays: 28,
      message: `Phone number ${phone.phone_number} renewed for 28 days!`,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Renewal failed' });
  }
});

export default router;
