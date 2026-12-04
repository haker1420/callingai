import crypto from 'crypto';
import * as fs from 'fs';
import path from 'path';
import http from 'http';
import multer from 'multer';
import jwt from 'jsonwebtoken';
import { Router, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { authenticateToken, type AuthRequest } from '../middleware/auth';
import { uploadToR2, fetchFromR2, getR2Config } from '../services/r2-storage';
import { emailService } from '../services/email-service';
import { sendWhatsAppMessage } from '../services/whatsapp-api-service';

const router = Router();

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'audio/mpeg',
      'audio/mp3',
      'audio/wav',
      'audio/x-wav',
      'audio/wave',
      'audio/ogg',
      'audio/webm',
      'audio/mp4',
      'audio/m4a',
      'audio/x-m4a',
      'audio/aac',
    ];
    if (allowed.includes(file.mimetype) || /\.(mp3|wav|ogg|m4a|aac|webm)$/i.test(file.originalname || '')) {
      cb(null, true);
    } else {
      cb(new Error('Only MP3, WAV, OGG, M4A, AAC, or WebM audio files are allowed.'));
    }
  },
});

const activeCampaignRunners = new Set<string>();

function bridgePostJson(endpointPath: string, payload: Record<string, any>): Promise<{ status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 5061,
        path: endpointPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 20000,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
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
    req.on('timeout', () => {
      req.destroy(new Error('SIP bridge timeout'));
    });
    req.write(body);
    req.end();
  });
}

async function storeIvrAudio(userId: string, audioId: string, file: Express.Multer.File): Promise<string> {
  const extMatch = (file.originalname || '').match(/\.([a-z0-9]{2,5})$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : (file.mimetype.includes('wav') ? 'wav' : 'mp3');
  const r2Cfg = await getR2Config();
  if (r2Cfg.enabled) {
    try {
      const key = `ivr-audios/${userId}/${audioId}.${ext}`;
      const uploaded = await uploadToR2(key, file.buffer, file.mimetype || 'audio/mpeg');
      return uploaded.storageUrl; // r2://ivr-audios/...
    } catch (err: any) {
      console.warn('[IVR Audio R2 Fallback]', err?.message);
    }
  }
  const localDir = '/opt/ai-call/ivr-audios';
  fs.mkdirSync(localDir, { recursive: true });
  const fileName = `${audioId}.${ext}`;
  fs.writeFileSync(path.join(localDir, fileName), file.buffer);
  return `local-ivr://${fileName}`;
}

async function readIvrAudioBuffer(fileKey: string): Promise<{ buffer: Buffer; contentType?: string } | null> {
  if (fileKey.startsWith('r2://')) {
    const obj = await fetchFromR2(fileKey);
    if (!obj || !obj.buffer) return null;
    return { buffer: obj.buffer, contentType: obj.contentType };
  }
  if (fileKey.startsWith('local-ivr://')) {
    const fileName = path.basename(fileKey.slice('local-ivr://'.length));
    const fullPath = path.join('/opt/ai-call/ivr-audios', fileName);
    if (!fs.existsSync(fullPath)) return null;
    return { buffer: fs.readFileSync(fullPath) };
  }
  return null;
}

async function getAdminEmails(): Promise<string[]> {
  const res = await db.execute(sql`
    SELECT email FROM users WHERE role IN ('admin', 'super_admin') AND email IS NOT NULL LIMIT 5
  `);
  return (res.rows || []).map((r: any) => String(r.email).trim()).filter(Boolean);
}

// ─── 1. Client IVR Audio Library ──────────────────────────────────────────────

router.get('/api/ivr/audios', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const r = await db.execute(sql`
      SELECT id, user_id, title, description, file_name, mime_type, file_size, duration_sec,
             status, rejection_reason, reviewed_at, created_at
      FROM ivr_audios
      WHERE user_id = ${userId}
      ORDER BY created_at DESC
    `);
    res.json({ audios: r.rows || [] });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch IVR audios' });
  }
});

router.post('/api/ivr/audios', authenticateToken, audioUpload.single('audio'), async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const file = req.file;
    if (!file) {
      return res.status(400).json({ error: 'Please select an audio file (MP3, WAV, OGG, or M4A).' });
    }
    const title = String(req.body?.title || file.originalname || 'IVR Audio').trim();
    const description = String(req.body?.description || '').trim();

    const userRes = await db.execute(sql`SELECT id, name, email, role FROM users WHERE id = ${userId} LIMIT 1`);
    const user: any = userRes.rows?.[0];
    const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';

    const audioId = `ivra_${crypto.randomBytes(8).toString('hex')}`;
    const fileKey = await storeIvrAudio(userId, audioId, file);
    const initialStatus = isAdmin ? 'approved' : 'pending';

    const ins = await db.execute(sql`
      INSERT INTO ivr_audios (
        id, user_id, title, description, file_key, file_name, mime_type, file_size, status, reviewed_at, created_at
      ) VALUES (
        ${audioId}, ${userId}, ${title}, ${description}, ${fileKey}, ${file.originalname || 'audio.mp3'},
        ${file.mimetype || 'audio/mpeg'}, ${file.size || 0}, ${initialStatus},
        ${isAdmin ? sql`NOW()` : null}, NOW()
      )
      RETURNING id, user_id, title, description, file_name, mime_type, file_size, duration_sec, status, rejection_reason, created_at
    `);

    // Notify Admins & send upload confirmation to Client
    if (!isAdmin) {
      const adminEmails = await getAdminEmails();
      const adminSubject = `[CallingAI] New IVR Audio Pending Approval: "${title}"`;
      const adminHtml = `
        <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#0f172a;color:#e2e8f0;border-radius:12px;">
          <h2 style="margin:0 0 12px;color:#38bdf8;">New IVR Audio Uploaded for Verification</h2>
          <p><strong>Client:</strong> ${user?.name || 'User'} (${user?.email || userId})</p>
          <p><strong>Audio Title:</strong> ${title}</p>
          ${description ? `<p><strong>Notes:</strong> ${description}</p>` : ''}
          <p><strong>File:</strong> ${file.originalname} (${Math.round((file.size || 0) / 1024)} KB)</p>
          <p style="margin-top:20px;">
            <a href="https://callingai.in/admin" style="display:inline-block;padding:10px 20px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">
              Listen &amp; Verify in Admin Panel
            </a>
          </p>
        </div>
      `;
      for (const adminEmail of adminEmails) {
        emailService.sendEmail(adminEmail, adminSubject, adminHtml).catch((e: any) => {
          console.warn('[IVR Admin Email Err]', e?.message);
        });
      }

      if (user?.email) {
        const clientSubject = `[CallingAI] IVR Audio Received for Review: "${title}"`;
        const clientHtml = `
          <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#0f172a;color:#e2e8f0;border-radius:12px;">
            <h2 style="margin:0 0 12px;color:#38bdf8;">IVR Audio Submitted for Verification</h2>
            <p>Hi ${user.name || 'there'},</p>
            <p>We received your IVR audio <strong>"${title}"</strong>. Our admin team is reviewing it and will email you as soon as it is approved.</p>
            <p style="margin-top:20px;">
              <a href="https://callingai.in/app/ivr" style="display:inline-block;padding:10px 20px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">
                View Audio Status
              </a>
            </p>
          </div>
        `;
        emailService.sendEmail(user.email, clientSubject, clientHtml).catch((e: any) => {
          console.warn('[IVR Client Upload Email Err]', e?.message);
        });
      }
    }

    res.json({ success: true, audio: ins.rows?.[0] });
  } catch (err: any) {
    console.error('[IVR Audio Upload]', err);
    res.status(500).json({ error: err?.message || 'Failed to upload IVR audio' });
  }
});

// Stream audio (for client preview, admin review, and localhost SIP bridge)
router.get('/api/ivr/audios/:id/stream', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const remoteIp = req.ip || req.socket.remoteAddress || '';
    const isLocalBridge = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';

    let callerUserId: string | null = null;
    let callerRole: string | null = null;

    if (!isLocalBridge) {
      const authHeader = req.headers.authorization;
      const rawToken = (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null) || (req.query.token as string) || '';
      if (!rawToken) return res.status(401).json({ error: 'Authentication required' });
      try {
        const decoded: any = jwt.verify(rawToken, process.env.JWT_SECRET || 'your-secret-key-change-in-production');
        callerUserId = decoded.userId || decoded.id;
        callerRole = decoded.role;
      } catch {
        return res.status(401).json({ error: 'Invalid token' });
      }
    }

    const r = await db.execute(sql`SELECT * FROM ivr_audios WHERE id = ${id} LIMIT 1`);
    const row: any = r.rows?.[0];
    if (!row) return res.status(404).json({ error: 'Audio not found' });

    if (!isLocalBridge && callerRole !== 'admin' && callerRole !== 'super_admin' && row.user_id !== callerUserId) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const audioObj = await readIvrAudioBuffer(row.file_key);
    if (!audioObj || !audioObj.buffer) return res.status(404).json({ error: 'Audio file missing in storage' });

    const totalSize = audioObj.buffer.length;
    const contentType = row.mime_type || audioObj.contentType || 'audio/mpeg';
    const range = req.headers.range;

    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=300');

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = Math.max(0, parseInt(parts[0], 10) || 0);
      const end = parts[1] ? Math.min(totalSize - 1, parseInt(parts[1], 10)) : totalSize - 1;
      const chunk = audioObj.buffer.subarray(start, end + 1);
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', chunk.length);
      return res.send(chunk);
    }

    res.setHeader('Content-Length', totalSize);
    res.send(audioObj.buffer);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to stream audio' });
  }
});

router.delete('/api/ivr/audios/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { id } = req.params;
    await db.execute(sql`DELETE FROM ivr_audios WHERE id = ${id} AND user_id = ${userId}`);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete audio' });
  }
});

// ─── 2. Admin IVR Audio Moderation ────────────────────────────────────────────

router.get('/api/admin/ivr/audios', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (req.userRole !== 'admin' && req.userRole !== 'super_admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    const statusFilter = String(req.query.status || 'all');
    const r = statusFilter !== 'all'
      ? await db.execute(sql`
          SELECT a.*, u.name AS user_name, u.email AS user_email
          FROM ivr_audios a
          LEFT JOIN users u ON u.id = a.user_id
          WHERE a.status = ${statusFilter}
          ORDER BY a.created_at DESC
        `)
      : await db.execute(sql`
          SELECT a.*, u.name AS user_name, u.email AS user_email
          FROM ivr_audios a
          LEFT JOIN users u ON u.id = a.user_id
          ORDER BY CASE WHEN a.status = 'pending' THEN 0 ELSE 1 END, a.created_at DESC
        `);
    res.json({ audios: r.rows || [] });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch IVR audios for review' });
  }
});

router.post('/api/admin/ivr/audios/:id/review', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (req.userRole !== 'admin' && req.userRole !== 'super_admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    const { id } = req.params;
    const { decision, rejectionReason = '' } = req.body || {};
    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be approved or rejected.' });
    }

    const upd = await db.execute(sql`
      UPDATE ivr_audios
      SET status = ${decision},
          rejection_reason = ${decision === 'rejected' ? String(rejectionReason || 'Did not meet compliance guidelines.') : null},
          reviewed_by = ${req.userId!},
          reviewed_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `);
    const audio: any = upd.rows?.[0];
    if (!audio) return res.status(404).json({ error: 'Audio not found' });

    // Email client about verification result
    const uRes = await db.execute(sql`SELECT name, email FROM users WHERE id = ${audio.user_id} LIMIT 1`);
    const owner: any = uRes.rows?.[0];
    if (owner?.email) {
      const approved = decision === 'approved';
      const subject = approved
        ? `[CallingAI] Your IVR Audio "${audio.title}" is Approved!`
        : `[CallingAI] Action Needed: IVR Audio "${audio.title}" Rejected`;
      const html = `
        <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#0f172a;color:#e2e8f0;border-radius:12px;">
          <h2 style="margin:0 0 12px;color:${approved ? '#34d399' : '#f87171'};">
            ${approved ? 'IVR Audio Verified & Approved' : 'IVR Audio Rejected'}
          </h2>
          <p>Hi ${owner.name || 'there'},</p>
          <p>Your uploaded audio <strong>"${audio.title}"</strong> has been <strong>${decision}</strong> by our review team.</p>
          ${approved
            ? '<p>You can now launch Audio Broadcast or Interactive IVR (Press 1 / Press 2) campaigns with this audio immediately.</p>'
            : `<p><strong>Reason:</strong> ${audio.rejection_reason}</p><p>Please upload a revised audio file from your IVR &amp; Broadcast dashboard.</p>`}
          <p style="margin-top:20px;">
            <a href="https://callingai.in/app/ivr" style="display:inline-block;padding:10px 20px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">
              Open IVR Campaigns
            </a>
          </p>
        </div>
      `;
      emailService.sendEmail(owner.email, subject, html).catch((e: any) => {
        console.warn('[IVR Review Email Err]', e?.message);
      });
    }

    res.json({ success: true, audio });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to review IVR audio' });
  }
});

// ─── 3. Client IVR & Voice Broadcast Campaigns ────────────────────────────────

router.get('/api/ivr/campaigns', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const r = await db.execute(sql`
      SELECT c.*,
             a.title AS audio_title,
             a.status AS audio_status,
             (SELECT COUNT(*)::int FROM ivr_campaign_calls cc WHERE cc.campaign_id = c.id AND cc.status = 'completed') AS answered_count,
             (SELECT COUNT(*)::int FROM ivr_campaign_calls cc WHERE cc.campaign_id = c.id AND cc.status IN ('failed','no-answer','voicemail')) AS failed_count,
             (SELECT COUNT(*)::int FROM ivr_campaign_calls cc WHERE cc.campaign_id = c.id AND cc.status = 'retry_pending') AS retry_pending_count,
             (SELECT COUNT(*)::int FROM ivr_campaign_calls cc WHERE cc.campaign_id = c.id AND cc.whatsapp_sent = true) AS whatsapp_sent_count,
             (SELECT COALESCE(SUM(cc.credits_used), 0)::double precision FROM ivr_campaign_calls cc WHERE cc.campaign_id = c.id) AS total_credits_used,
             (SELECT COALESCE(json_object_agg(d.dtmf_pressed, d.cnt), '{}'::json)
              FROM (
                SELECT dtmf_pressed, COUNT(*)::int AS cnt
                FROM ivr_campaign_calls
                WHERE campaign_id = c.id AND dtmf_pressed IS NOT NULL AND dtmf_pressed <> ''
                GROUP BY dtmf_pressed
              ) d
             ) AS dtmf_summary
      FROM ivr_campaigns c
      LEFT JOIN ivr_audios a ON a.id = c.audio_id
      WHERE c.user_id = ${userId}
      ORDER BY c.created_at DESC
    `);
    res.json({ campaigns: r.rows || [] });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch IVR campaigns' });
  }
});

router.post('/api/ivr/campaigns', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const {
      name,
      mode = 'ivr', // 'audio_only' | 'ivr'
      audioId,
      phoneNumberId = null,
      ivrMenu = {},
      repeatOnTimeout = true,
      dtmfTimeoutSec = 10,
      maxRetries = 2,
      retryDelayMinutes = 15,
      callingHoursOnly = true,
      amdEnabled = false,
      contacts = [],
    } = req.body || {};

    if (!String(name || '').trim()) return res.status(400).json({ error: 'Campaign name is required.' });
    if (!audioId) return res.status(400).json({ error: 'Please select an admin-approved audio file.' });

    // Enforce KYC for non-admin users
    const uRes = await db.execute(sql`SELECT id, role, kyc_status, credits FROM users WHERE id = ${userId} LIMIT 1`);
    const user: any = uRes.rows?.[0];
    if (user && user.role !== 'admin' && user.role !== 'super_admin' && user.kyc_status !== 'approved') {
      return res.status(403).json({
        error: 'KYC verification is required before creating outbound IVR campaigns.',
        code: 'KYC_REQUIRED',
      });
    }

    // Verify primary audio is APPROVED and belongs to this user
    const aRes = await db.execute(sql`
      SELECT id, status FROM ivr_audios WHERE id = ${audioId} AND user_id = ${userId} LIMIT 1
    `);
    const audio: any = aRes.rows?.[0];
    if (!audio) return res.status(404).json({ error: 'Selected audio not found.' });
    if (audio.status !== 'approved') {
      return res.status(400).json({
        error: `This audio is currently "${audio.status}". Only Admin-Approved audio files can be used in campaigns.`,
      });
    }

    // Verify any secondary audio referenced in ivrMenu is also approved
    if (mode === 'ivr' && ivrMenu && typeof ivrMenu === 'object') {
      for (const [digit, rule] of Object.entries<any>(ivrMenu)) {
        if (rule?.secondaryAudioId) {
          const secRes = await db.execute(sql`
            SELECT status FROM ivr_audios WHERE id = ${rule.secondaryAudioId} AND user_id = ${userId} LIMIT 1
          `);
          if (!secRes.rows?.[0] || secRes.rows[0].status !== 'approved') {
            return res.status(400).json({
              error: `Secondary audio for Press ${digit} must be Admin-Approved first.`,
            });
          }
        }
      }
    }

    // Normalize contacts list (auto-add +91 to 10-digit numbers) & check DND blocklist
    const validContacts = (Array.isArray(contacts) ? contacts : [])
      .map((c: any) => {
        let rawPhone = String(c?.phone || '').trim().replace(/[^\d+]/g, '');
        const d = rawPhone.replace(/\D/g, '');
        if (d.length === 10) rawPhone = `+91${d}`;
        else if (d.length >= 11 && !rawPhone.startsWith('+')) rawPhone = `+${d}`;
        return {
          name: String(c?.name || '').trim(),
          phone: rawPhone,
        };
      })
      .filter((c) => c.phone.replace(/\D/g, '').length >= 7);

    if (validContacts.length === 0) {
      return res.status(400).json({ error: 'Please add at least one valid phone number.' });
    }

    const dndRes = await db.execute(sql`SELECT phone_number FROM dnd_blocklist WHERE user_id = ${userId}`);
    const dndSet = new Set((dndRes.rows || []).map((r: any) => String(r.phone_number).replace(/\D/g, '').slice(-10)));

    const campaignId = `ivrc_${crypto.randomBytes(8).toString('hex')}`;
    await db.execute(sql`
      INSERT INTO ivr_campaigns (
        id, user_id, name, mode, audio_id, phone_number_id, ivr_menu,
        repeat_on_timeout, dtmf_timeout_sec, max_retries, retry_delay_minutes,
        calling_hours_only, amd_enabled, status, total_contacts, completed_contacts, created_at
      ) VALUES (
        ${campaignId}, ${userId}, ${String(name).trim()}, ${mode === 'audio_only' ? 'audio_only' : 'ivr'},
        ${audioId}, ${phoneNumberId || null}, ${JSON.stringify(mode === 'ivr' ? ivrMenu : {})}::jsonb,
        ${Boolean(repeatOnTimeout)}, ${Math.max(3, Math.min(30, Number(dtmfTimeoutSec) || 10))},
        ${Math.max(0, Math.min(5, Number(maxRetries) || 0))},
        ${Math.max(1, Math.min(1440, Number(retryDelayMinutes) || 15))},
        ${Boolean(callingHoursOnly)}, ${Boolean(amdEnabled)},
        'draft', ${validContacts.length}, 0, NOW()
      )
    `);

    for (const c of validContacts) {
      const callRowId = `ivrcc_${crypto.randomBytes(8).toString('hex')}`;
      const isDnd = dndSet.has(c.phone.replace(/\D/g, '').slice(-10));
      await db.execute(sql`
        INSERT INTO ivr_campaign_calls (
          id, campaign_id, user_id, contact_name, phone_number, status, error_message, created_at, updated_at
        ) VALUES (
          ${callRowId}, ${campaignId}, ${userId}, ${c.name || null}, ${c.phone},
          ${isDnd ? 'dnd_skipped' : 'pending'}, ${isDnd ? 'Skipped (DND Opt-Out list)' : null}, NOW(), NOW()
        )
      `);
    }

    res.json({ success: true, campaignId, totalContacts: validContacts.length });
  } catch (err: any) {
    console.error('[IVR Campaign POST]', err);
    res.status(500).json({ error: err?.message || 'Failed to create IVR campaign' });
  }
});

function isWithinIstCallingHours(): boolean {
  const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const h = istNow.getUTCHours();
  return h >= 9 && h < 21; // 9 AM – 9 PM IST
}

async function runIvrCampaignLoop(campaignId: string) {
  if (activeCampaignRunners.has(campaignId)) return;
  activeCampaignRunners.add(campaignId);

  try {
    while (true) {
      const cRes = await db.execute(sql`SELECT * FROM ivr_campaigns WHERE id = ${campaignId} LIMIT 1`);
      const camp: any = cRes.rows?.[0];
      if (!camp || camp.status !== 'running') break;

      if (camp.calling_hours_only && !isWithinIstCallingHours()) {
        await db.execute(sql`UPDATE ivr_campaigns SET status = 'paused' WHERE id = ${campaignId}`);
        console.log(`🌙 [IVR Campaign ${campaignId}] Paused outside TRAI calling hours (9 AM – 9 PM IST).`);
        break;
      }

      // Check user credit balance before placing next call
      const uRes = await db.execute(sql`SELECT id, role, credits FROM users WHERE id = ${camp.user_id} LIMIT 1`);
      const user: any = uRes.rows?.[0];
      const rateRes = await db.execute(sql`SELECT value FROM global_settings WHERE key = 'ivr_broadcast_rate' LIMIT 1`);
      const rawRate = rateRes.rows?.[0]?.value;
      const ivrRate = Math.max(0.1, parseFloat(String(rawRate ?? '1').replace(/^"|"$/g, '')) || 1);

      if (user && user.role !== 'admin' && user.role !== 'super_admin' && (Number(user.credits) || 0) < ivrRate) {
        await db.execute(sql`UPDATE ivr_campaigns SET status = 'paused' WHERE id = ${campaignId}`);
        console.log(`⚠️ [IVR Campaign ${campaignId}] Paused due to insufficient credits.`);
        break;
      }

      const nextRes = await db.execute(sql`
        SELECT * FROM ivr_campaign_calls
        WHERE campaign_id = ${campaignId} AND status = 'pending'
        ORDER BY created_at ASC
        LIMIT 1
      `);
      const item: any = nextRes.rows?.[0];
      if (!item) {
        const retryWait = await db.execute(sql`
          SELECT COUNT(*)::int AS cnt FROM ivr_campaign_calls
          WHERE campaign_id = ${campaignId} AND status = 'retry_pending'
        `);
        const pendingRetries = Number(retryWait.rows?.[0]?.cnt || 0);
        if (pendingRetries > 0) {
          await db.execute(sql`UPDATE ivr_campaigns SET status = 'waiting_retry' WHERE id = ${campaignId}`);
        } else {
          await db.execute(sql`UPDATE ivr_campaigns SET status = 'completed', completed_at = NOW() WHERE id = ${campaignId}`);
        }
        break;
      }

      await db.execute(sql`UPDATE ivr_campaign_calls SET status = 'dialing', updated_at = NOW() WHERE id = ${item.id}`);

      try {
        const resp = await bridgePostJson('/ivr-call', {
          userId: camp.user_id,
          phoneNumberId: camp.phone_number_id,
          toNumber: item.phone_number,
          contactName: item.contact_name || '',
          campaignId: camp.id,
          campaignCallId: item.id,
          mode: camp.mode,
          audioId: camp.audio_id,
          ivrMenu: camp.ivr_menu || {},
          repeatOnTimeout: camp.repeat_on_timeout !== false,
          dtmfTimeoutSec: Number(camp.dtmf_timeout_sec) || 10,
          amdEnabled: Boolean(camp.amd_enabled),
        });
        if (resp.status >= 400 || resp.data?.error) {
          await db.execute(sql`
            UPDATE ivr_campaign_calls
            SET status = 'failed', error_message = ${String(resp.data?.error || 'Dial error')}, updated_at = NOW()
            WHERE id = ${item.id}
          `);
        } else {
          // Wait for this call to finish dialing/ringing/playing (up to 70s) so trunk never gets overloaded
          for (let w = 0; w < 35; w++) {
            await new Promise((r) => setTimeout(r, 2000));
            const stRes = await db.execute(sql`SELECT status FROM ivr_campaign_calls WHERE id = ${item.id} LIMIT 1`);
            const curSt = stRes.rows?.[0]?.status;
            if (!curSt || !['dialing', 'in-progress', 'pending'].includes(curSt)) break;
          }
        }
      } catch (err: any) {
        await db.execute(sql`
          UPDATE ivr_campaign_calls
          SET status = 'failed', error_message = ${String(err?.message || 'Bridge unavailable')}, updated_at = NOW()
          WHERE id = ${item.id}
        `);
      }

      await new Promise((r) => setTimeout(r, 1500));
    }
  } finally {
    activeCampaignRunners.delete(campaignId);
  }
}

// Smart Auto-Retry Scheduler (checks every 60s for retry_pending calls due now)
setInterval(async () => {
  try {
    const dueRes = await db.execute(sql`
      SELECT DISTINCT cc.campaign_id
      FROM ivr_campaign_calls cc
      JOIN ivr_campaigns c ON c.id = cc.campaign_id
      WHERE cc.status = 'retry_pending'
        AND cc.next_retry_at <= NOW()
        AND c.status IN ('waiting_retry', 'running')
    `);
    for (const row of dueRes.rows || []) {
      const cid = String((row as any).campaign_id);
      const campRes = await db.execute(sql`SELECT calling_hours_only FROM ivr_campaigns WHERE id = ${cid} LIMIT 1`);
      if (campRes.rows?.[0]?.calling_hours_only && !isWithinIstCallingHours()) continue;

      await db.execute(sql`
        UPDATE ivr_campaign_calls
        SET status = 'pending', updated_at = NOW()
        WHERE campaign_id = ${cid} AND status = 'retry_pending' AND next_retry_at <= NOW()
      `);
      await db.execute(sql`UPDATE ivr_campaigns SET status = 'running' WHERE id = ${cid}`);
      runIvrCampaignLoop(cid).catch(() => {});
    }
  } catch (e: any) {
    console.warn('[Smart Retry Cron]', e?.message);
  }
}, 60_000);

router.post('/api/ivr/campaigns/:id/start', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { id } = req.params;
    const cRes = await db.execute(sql`SELECT * FROM ivr_campaigns WHERE id = ${id} AND user_id = ${userId} LIMIT 1`);
    const camp: any = cRes.rows?.[0];
    if (!camp) return res.status(404).json({ error: 'Campaign not found' });

    const aRes = await db.execute(sql`SELECT status FROM ivr_audios WHERE id = ${camp.audio_id} LIMIT 1`);
    if (!aRes.rows?.[0] || aRes.rows[0].status !== 'approved') {
      return res.status(400).json({ error: 'Campaign audio must be Admin-Approved before starting.' });
    }

    await db.execute(sql`
      UPDATE ivr_campaigns SET status = 'running', started_at = COALESCE(started_at, NOW()) WHERE id = ${id}
    `);

    runIvrCampaignLoop(id).catch((e) => console.error('[IVR Runner Error]', e));
    res.json({ success: true, status: 'running' });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to start IVR campaign' });
  }
});

router.post('/api/ivr/campaigns/:id/stop', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { id } = req.params;
    await db.execute(sql`UPDATE ivr_campaigns SET status = 'paused' WHERE id = ${id} AND user_id = ${userId}`);
    res.json({ success: true, status: 'paused' });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to pause IVR campaign' });
  }
});

router.get('/api/ivr/campaigns/:id/calls', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { id } = req.params;
    const r = await db.execute(sql`
      SELECT * FROM ivr_campaign_calls
      WHERE campaign_id = ${id} AND user_id = ${userId}
      ORDER BY created_at ASC
    `);
    res.json({ calls: r.rows || [] });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load campaign calls' });
  }
});

router.delete('/api/ivr/campaigns/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { id } = req.params;
    await db.execute(sql`DELETE FROM ivr_campaign_calls WHERE campaign_id = ${id} AND user_id = ${userId}`);
    await db.execute(sql`DELETE FROM ivr_campaigns WHERE id = ${id} AND user_id = ${userId}`);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to delete IVR campaign' });
  }
});

// ─── 3b. DND / Opt-Out Blocklist APIs ─────────────────────────────────────────
router.get('/api/dnd', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const r = await db.execute(sql`
      SELECT id, phone_number, reason, created_at
      FROM dnd_blocklist
      WHERE user_id = ${req.userId!}
      ORDER BY created_at DESC
    `);
    res.json({ items: r.rows || [] });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load DND list' });
  }
});

router.post('/api/dnd', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    let clean = String(req.body?.phoneNumber || '').trim().replace(/[^\d+]/g, '');
    const d = clean.replace(/\D/g, '');
    if (d.length === 10) clean = `+91${d}`;
    else if (d.length >= 11 && !clean.startsWith('+')) clean = `+${d}`;
    if (d.length < 7) return res.status(400).json({ error: 'Valid phone number required' });
    const reason = String(req.body?.reason || 'Manual DND').trim();

    await db.execute(sql`
      INSERT INTO dnd_blocklist (id, user_id, phone_number, reason, created_at)
      VALUES (${`dnd_${crypto.randomBytes(8).toString('hex')}`}, ${req.userId!}, ${clean}, ${reason}, NOW())
      ON CONFLICT (user_id, phone_number) DO NOTHING
    `);
    res.json({ success: true, phoneNumber: clean });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to add DND number' });
  }
});

router.delete('/api/dnd/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    await db.execute(sql`DELETE FROM dnd_blocklist WHERE id = ${req.params.id} AND user_id = ${req.userId!}`);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to remove DND number' });
  }
});

// ─── 4. Internal SIP Bridge Callback for DTMF WhatsApp Action ─────────────────

router.post('/api/internal/ivr/dtmf-action', async (req: Request, res: Response) => {
  const remoteIp = req.ip || req.socket.remoteAddress || '';
  if (remoteIp !== '127.0.0.1' && remoteIp !== '::1' && remoteIp !== '::ffff:127.0.0.1') {
    return res.status(403).json({ error: 'Localhost only' });
  }
  try {
    const { userId, campaignCallId, whatsappTemplateId, toPhone, contactName, digit } = req.body || {};
    if (!userId || !whatsappTemplateId || !toPhone) {
      return res.status(400).json({ error: 'Missing required parameters' });
    }

    const tRes = await db.execute(sql`
      SELECT * FROM whatsapp_templates WHERE id = ${whatsappTemplateId} AND user_id = ${userId} LIMIT 1
    `);
    const tpl: any = tRes.rows?.[0];
    if (!tpl) {
      return res.status(404).json({ error: 'WhatsApp template not found' });
    }

    const replaceVars = (str: string) =>
      String(str || '')
        .replace(/\{\{\s*name\s*\}\}/gi, contactName || 'there')
        .replace(/\{\{\s*phone\s*\}\}/gi, toPhone || '');

    const payload: any = {
      phoneNumber: toPhone,
      type: tpl.template_type || 'text',
    };
    if (tpl.template_type === 'template') {
      payload.templateName = tpl.template_name;
      payload.templateLanguage = tpl.template_language || 'en';
      if (tpl.body_text) payload.field1 = replaceVars(tpl.body_text);
    } else if (tpl.template_type === 'media') {
      payload.mediaType = tpl.media_type || 'image';
      payload.mediaUrl = tpl.media_url;
      payload.caption = replaceVars(tpl.body_text || '');
    } else {
      payload.messageBody = replaceVars(tpl.body_text || '');
    }

    const waResult = await sendWhatsAppMessage(userId, payload);
    if (campaignCallId) {
      await db.execute(sql`
        UPDATE ivr_campaign_calls
        SET dtmf_pressed = ${String(digit || '')},
            action_taken = ${`send_whatsapp:${tpl.name}`},
            whatsapp_sent = ${Boolean(waResult.success)},
            updated_at = NOW()
        WHERE id = ${campaignCallId}
      `);
    }

    res.json({ success: waResult.success, result: waResult });
  } catch (err: any) {
    console.error('[Internal IVR DTMF WhatsApp]', err);
    res.status(500).json({ success: false, error: err?.message || 'WhatsApp trigger failed' });
  }
});

export default router;
