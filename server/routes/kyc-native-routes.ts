import crypto from 'crypto';
import * as fs from 'fs';
import path from 'path';
import multer from 'multer';
import { Router, Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { authenticateToken, type AuthRequest } from '../middleware/auth';
import { uploadToR2, fetchFromR2, getR2Config } from '../services/r2-storage';
import { emailService } from '../services/email-service';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 }, // 8 MB per doc
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPG, PNG, WebP, or PDF files are allowed.'));
  },
});

function getKycSigningSecret(): string {
  return (process.env.JWT_SECRET || 'callingai-kyc-secret') + ':kyc_email_action';
}

function signKycActionToken(submissionId: string, action: 'approve' | 'reject'): string {
  const payload = Buffer.from(
    JSON.stringify({
      sid: submissionId,
      act: action,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7 days
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getKycSigningSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyKycActionToken(token: string): { sid: string; act: 'approve' | 'reject' } | null {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto.createHmac('sha256', getKycSigningSecret()).update(payload).digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed?.sid || !['approve', 'reject'].includes(parsed.act) || Number(parsed.exp) < Date.now()) {
      return null;
    }
    return { sid: parsed.sid, act: parsed.act };
  } catch {
    return null;
  }
}

async function storeKycFile(userId: string, submissionId: string, docType: string, file: Express.Multer.File): Promise<string> {
  const ext = file.mimetype === 'application/pdf' ? 'pdf' : file.mimetype === 'image/png' ? 'png' : file.mimetype === 'image/webp' ? 'webp' : 'jpg';
  const r2Cfg = await getR2Config();
  if (r2Cfg.enabled) {
    try {
      const key = `kyc/${userId}/${submissionId}-${docType}.${ext}`;
      const uploaded = await uploadToR2(key, file.buffer, file.mimetype);
      return uploaded.storageUrl; // r2://kyc/...
    } catch (err: any) {
      console.warn('[KYC R2 Fallback]', err?.message);
    }
  }
  const localDir = '/opt/ai-call/kyc-docs';
  fs.mkdirSync(localDir, { recursive: true });
  const fileName = `${submissionId}-${docType}.${ext}`;
  fs.writeFileSync(path.join(localDir, fileName), file.buffer);
  return `local-kyc://${fileName}`;
}

async function getAdminNotificationEmails(): Promise<string[]> {
  const res = await db.execute(sql`
    SELECT email FROM users WHERE role IN ('admin', 'super_admin') AND email IS NOT NULL LIMIT 5
  `);
  return (res.rows || []).map((r: any) => String(r.email).trim()).filter(Boolean);
}

async function finalizeKycDecision(
  submissionId: string,
  decision: 'approved' | 'rejected',
  reviewerId: string,
  rejectionReason?: string
): Promise<{ ok: boolean; userEmail?: string; userName?: string; error?: string }> {
  const subRes = await db.execute(sql`
    SELECT k.*, u.email AS user_email, u.name AS user_name
    FROM kyc_submissions k
    LEFT JOIN users u ON u.id = k.user_id
    WHERE k.id = ${submissionId}
    LIMIT 1
  `);
  const sub = (subRes.rows?.[0] || null) as any;
  if (!sub) return { ok: false, error: 'KYC submission not found' };

  const cleanReason = decision === 'rejected'
    ? String(rejectionReason || 'Documents were unclear or invalid. Please re-upload clear photos of your PAN and Aadhaar (front & back).').trim()
    : null;

  await db.execute(sql`
    UPDATE kyc_submissions
    SET status = ${decision},
        rejection_reason = ${cleanReason},
        reviewed_by = ${reviewerId},
        reviewed_at = NOW(),
        updated_at = NOW()
    WHERE id = ${submissionId}
  `);

  if (decision === 'approved') {
    await db.execute(sql`
      UPDATE users
      SET kyc_status = 'approved',
          kyc_approved_at = NOW(),
          kyc_rejection_reason = NULL
      WHERE id = ${sub.user_id}
    `);
  } else {
    await db.execute(sql`
      UPDATE users
      SET kyc_status = 'rejected',
          kyc_rejection_reason = ${cleanReason}
      WHERE id = ${sub.user_id}
    `);
  }

  // Send customer email notification
  const userEmail = String(sub.user_email || '').trim();
  const userName = String(sub.full_name || sub.user_name || 'Customer').trim();
  if (userEmail) {
    const appUrl = (process.env.APP_URL || 'https://callingai.in').replace(/\/+$/, '');
    const subject = decision === 'approved'
      ? '✅ Your CallingAI KYC Verification is Approved!'
      : '⚠️ Action Required: Your CallingAI KYC Verification Was Rejected';
    const html = decision === 'approved'
      ? `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
          <h2 style="color:#059669;margin-top:0;">KYC Approved!</h2>
          <p>Hi ${userName},</p>
          <p>Great news — your business KYC verification (PAN &amp; Aadhaar) on <strong>CallingAI</strong> has been <strong>approved</strong>.</p>
          <p>You now have full access to purchase instant +91 phone numbers, run AI calling campaigns, use the Human Softphone Dialer, and connect WhatsApp API.</p>
          <p style="margin-top:24px;"><a href="${appUrl}/app/phone-numbers" style="background:#4f46e5;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold;">Open Your CallingAI Dashboard →</a></p>
        </div>`
      : `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
          <h2 style="color:#dc2626;margin-top:0;">KYC Needs Re-Submission</h2>
          <p>Hi ${userName},</p>
          <p>Your KYC submission could not be approved for the following reason:</p>
          <blockquote style="background:#fef2f2;border-left:4px solid #dc2626;padding:12px 16px;margin:16px 0;color:#991b1b;">${cleanReason}</blockquote>
          <p>Please re-upload clear photos of your PAN card and Aadhaar card (front &amp; back) from your KYC page:</p>
          <p style="margin-top:24px;"><a href="${appUrl}/app/kyc" style="background:#4f46e5;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold;">Re-Submit KYC →</a></p>
        </div>`;
    emailService.sendEmail(userEmail, subject, html).catch((e: any) => {
      console.warn('[KYC Customer Email Warning]', e?.message);
    });
  }

  return { ok: true, userEmail, userName };
}

// 1. Customer: Get own KYC status & latest submission (strictly requires real submission + admin approval)
router.get('/api/kyc/me', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const [userRes, subRes] = await Promise.all([
      db.execute(sql`SELECT kyc_status, kyc_submitted_at, kyc_approved_at, kyc_rejection_reason, role FROM users WHERE id = ${userId} LIMIT 1`),
      db.execute(sql`SELECT * FROM kyc_submissions WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 1`),
    ]);
    const user = (userRes.rows?.[0] || {}) as any;
    const sub = (subRes.rows?.[0] || null) as any;

    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    const kycSubmitted = Boolean(sub);
    const kycVerified = isAdmin || Boolean(sub && sub.status === 'approved' && user.kyc_status === 'approved');
    const effectiveStatus: 'pending' | 'submitted' | 'approved' | 'rejected' = isAdmin
      ? 'approved'
      : !sub
        ? 'pending'
        : sub.status === 'approved' && user.kyc_status === 'approved'
          ? 'approved'
          : sub.status === 'rejected'
            ? 'rejected'
            : 'submitted';

    res.json({
      kycStatus: effectiveStatus,
      kycSubmitted,
      kycVerified,
      kycSubmittedAt: sub?.created_at || user.kyc_submitted_at || null,
      kycApprovedAt: kycVerified ? (sub?.reviewed_at || user.kyc_approved_at || null) : null,
      kycRejectionReason: effectiveStatus === 'rejected' ? (sub?.rejection_reason || user.kyc_rejection_reason || null) : null,
      submission: sub ? {
        id: sub.id,
        fullName: sub.full_name,
        companyName: sub.company_name,
        mobileNumber: sub.mobile_number,
        panNumber: sub.pan_number,
        aadhaarNumber: sub.aadhaar_number,
        status: sub.status,
        rejectionReason: sub.rejection_reason,
        createdAt: sub.created_at,
        reviewedAt: sub.reviewed_at,
      } : null,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch KYC status' });
  }
});

// 2. Customer: Submit KYC (PAN + Aadhaar Front & Back + Mobile Number)
router.post(
  '/api/kyc/submit',
  authenticateToken,
  upload.fields([
    { name: 'panDoc', maxCount: 1 },
    { name: 'aadhaarFront', maxCount: 1 },
    { name: 'aadhaarBack', maxCount: 1 },
  ]),
  async (req: AuthRequest, res: Response) => {
    try {
      const userId = req.userId!;
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const panFile = files.panDoc?.[0];
      const aadhaarFrontFile = files.aadhaarFront?.[0];
      const aadhaarBackFile = files.aadhaarBack?.[0];

      const fullName = String(req.body?.fullName || '').trim();
      const companyName = String(req.body?.companyName || '').trim();
      const mobileNumber = String(req.body?.mobileNumber || '').trim();
      const panNumber = String(req.body?.panNumber || '').trim().toUpperCase();
      const aadhaarNumber = String(req.body?.aadhaarNumber || '').replace(/\s+/g, '').trim();

      if (!fullName || !mobileNumber || !panNumber || !aadhaarNumber) {
        return res.status(400).json({ error: 'Full Name, Mobile Number, PAN Number, and Aadhaar Number are required.' });
      }
      if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(panNumber)) {
        return res.status(400).json({ error: 'Please enter a valid 10-character PAN number (e.g. ABCDE1234F).' });
      }
      if (!/^\d{12}$/.test(aadhaarNumber)) {
        return res.status(400).json({ error: 'Please enter a valid 12-digit Aadhaar number.' });
      }
      if (!panFile || !aadhaarFrontFile || !aadhaarBackFile) {
        return res.status(400).json({ error: 'Please upload PAN Card, Aadhaar Front, and Aadhaar Back images/PDFs.' });
      }

      const submissionId = `kyc_${crypto.randomBytes(10).toString('hex')}`;
      const [panUrl, frontUrl, backUrl] = await Promise.all([
        storeKycFile(userId, submissionId, 'pan', panFile),
        storeKycFile(userId, submissionId, 'aadhaar_front', aadhaarFrontFile),
        storeKycFile(userId, submissionId, 'aadhaar_back', aadhaarBackFile),
      ]);

      await db.execute(sql`
        INSERT INTO kyc_submissions (
          id, user_id, full_name, company_name, mobile_number,
          pan_number, aadhaar_number, pan_doc_url, aadhaar_front_url, aadhaar_back_url,
          status, created_at, updated_at
        ) VALUES (
          ${submissionId}, ${userId}, ${fullName}, ${companyName || null}, ${mobileNumber},
          ${panNumber}, ${aadhaarNumber}, ${panUrl}, ${frontUrl}, ${backUrl},
          'pending', NOW(), NOW()
        )
      `);

      await db.execute(sql`
        UPDATE users
        SET kyc_status = 'submitted',
            kyc_submitted_at = NOW(),
            kyc_rejection_reason = NULL
        WHERE id = ${userId}
      `);

      // Email Admin(s) with 1-click Approve / Reject buttons
      const adminEmails = await getAdminNotificationEmails();
      const userRes = await db.execute(sql`SELECT email FROM users WHERE id = ${userId} LIMIT 1`);
      const customerEmail = String((userRes.rows?.[0] as any)?.email || '');
      const appUrl = (process.env.APP_URL || 'https://callingai.in').replace(/\/+$/, '');
      const approveLink = `${appUrl}/api/kyc/email-action?token=${encodeURIComponent(signKycActionToken(submissionId, 'approve'))}`;
      const rejectLink = `${appUrl}/api/kyc/email-action?token=${encodeURIComponent(signKycActionToken(submissionId, 'reject'))}`;

      const adminHtml = `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
          <h2 style="margin-top:0;color:#4f46e5;">🪪 New Customer KYC Request</h2>
          <p>A customer has submitted their PAN &amp; Aadhaar documents for KYC verification on <strong>CallingAI</strong>:</p>
          <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
            <tr><td style="padding:6px 0;color:#6b7280;">Full Name:</td><td style="font-weight:bold;">${fullName}</td></tr>
            ${companyName ? `<tr><td style="padding:6px 0;color:#6b7280;">Company:</td><td>${companyName}</td></tr>` : ''}
            <tr><td style="padding:6px 0;color:#6b7280;">Account Email:</td><td>${customerEmail}</td></tr>
            <tr><td style="padding:6px 0;color:#6b7280;">Mobile:</td><td>${mobileNumber}</td></tr>
            <tr><td style="padding:6px 0;color:#6b7280;">PAN Number:</td><td style="font-family:monospace;font-weight:bold;">${panNumber}</td></tr>
            <tr><td style="padding:6px 0;color:#6b7280;">Aadhaar Number:</td><td style="font-family:monospace;">XXXX-XXXX-${aadhaarNumber.slice(-4)}</td></tr>
          </table>
          <p style="font-size:13px;color:#4b5563;">Review the uploaded PAN &amp; Aadhaar photos in your Admin Panel or take instant action below:</p>
          <div style="margin-top:20px;">
            <a href="${approveLink}" style="display:inline-block;background:#059669;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold;margin-right:10px;">✅ Approve KYC</a>
            <a href="${rejectLink}" style="display:inline-block;background:#dc2626;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold;margin-right:10px;">❌ Reject KYC</a>
            <a href="${appUrl}/admin" style="display:inline-block;background:#1e293b;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none;font-size:13px;">View Docs in Admin</a>
          </div>
        </div>
      `;

      for (const adminEmail of adminEmails) {
        emailService.sendEmail(adminEmail, `🪪 New KYC Request: ${fullName} (${panNumber})`, adminHtml).catch(() => {});
      }

      res.status(201).json({
        success: true,
        submissionId,
        kycStatus: 'submitted',
        message: 'KYC submitted successfully! You will receive an email once approved by our team.',
      });
    } catch (err: any) {
      console.error('[KYC Submit Error]', err);
      res.status(500).json({ error: err?.message || 'Failed to submit KYC' });
    }
  }
);

// 3. 1-Click Email Approve / Reject Handler (from Admin Email)
router.get('/api/kyc/email-action', async (req: Request, res: Response) => {
  try {
    const token = String(req.query.token || '');
    const parsed = verifyKycActionToken(token);
    if (!parsed) {
      return res.status(400).send('<html><body style="font-family:sans-serif;text-align:center;padding:60px;"><h2>Invalid or Expired KYC Action Link</h2><p>Please log into the Admin Panel to review this KYC request.</p></body></html>');
    }

    const decision = parsed.act === 'approve' ? 'approved' : 'rejected';
    const result = await finalizeKycDecision(parsed.sid, decision, 'email-admin');
    if (!result.ok) {
      return res.status(404).send(`<html><body style="font-family:sans-serif;text-align:center;padding:60px;"><h2>${result.error}</h2></body></html>`);
    }

    const appUrl = (process.env.APP_URL || 'https://callingai.in').replace(/\/+$/, '');
    const color = decision === 'approved' ? '#059669' : '#dc2626';
    const title = decision === 'approved' ? '✅ KYC Approved!' : '❌ KYC Rejected';
    res.send(`
      <html>
        <body style="font-family:Arial,sans-serif;background:#090d16;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
          <div style="background:#111827;border:1px solid #1f2937;border-radius:16px;padding:36px;max-width:460px;text-align:center;">
            <h1 style="color:${color};margin-top:0;">${title}</h1>
            <p style="color:#cbd5e1;">Customer <strong>${result.userName}</strong> (${result.userEmail || ''}) has been notified by email.</p>
            <a href="${appUrl}/admin" style="display:inline-block;margin-top:18px;background:#4f46e5;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:bold;">Open Admin Panel</a>
          </div>
        </body>
      </html>
    `);
  } catch (err: any) {
    res.status(500).send('Failed to process KYC action.');
  }
});

// 4. Admin: List all KYC submissions
router.get('/api/kyc/admin/list', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (req.userRole !== 'admin' && req.userRole !== 'super_admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    const result = await db.execute(sql`
      SELECT k.*, u.email AS user_email, u.name AS user_account_name, u.credits AS user_credits
      FROM kyc_submissions k
      LEFT JOIN users u ON u.id = k.user_id
      ORDER BY CASE WHEN k.status = 'pending' THEN 0 ELSE 1 END, k.created_at DESC
      LIMIT 150
    `);
    res.json({ submissions: result.rows || [] });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load KYC submissions' });
  }
});

// 5. Admin: Approve KYC
router.post('/api/kyc/admin/:id/approve', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (req.userRole !== 'admin' && req.userRole !== 'super_admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    const result = await finalizeKycDecision(String(req.params.id), 'approved', req.userId!);
    if (!result.ok) return res.status(404).json({ error: result.error });
    res.json({ success: true, status: 'approved' });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to approve KYC' });
  }
});

// 6. Admin: Reject KYC with reason
router.post('/api/kyc/admin/:id/reject', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (req.userRole !== 'admin' && req.userRole !== 'super_admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    const reason = String(req.body?.reason || '').trim();
    const result = await finalizeKycDecision(String(req.params.id), 'rejected', req.userId!, reason);
    if (!result.ok) return res.status(404).json({ error: result.error });
    res.json({ success: true, status: 'rejected' });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to reject KYC' });
  }
});

// 7. Secure Document Preview (Admin or Owner User)
router.get('/api/kyc/document/:id/:docType', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id || '').trim();
    const docType = String(req.params.docType || '').trim();
    const subRes = await db.execute(sql`SELECT * FROM kyc_submissions WHERE id = ${id} LIMIT 1`);
    const sub = (subRes.rows?.[0] || null) as any;
    if (!sub) return res.status(404).json({ error: 'KYC submission not found' });

    const isAdmin = req.userRole === 'admin' || req.userRole === 'super_admin';
    if (!isAdmin && sub.user_id !== req.userId) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const storageUrl =
      docType === 'pan' ? sub.pan_doc_url
        : docType === 'aadhaar_front' ? sub.aadhaar_front_url
          : docType === 'aadhaar_back' ? sub.aadhaar_back_url
            : null;
    if (!storageUrl) return res.status(404).json({ error: 'Document not found' });

    if (String(storageUrl).startsWith('r2://')) {
      const { buffer, contentType } = await fetchFromR2(String(storageUrl));
      res.setHeader('Content-Type', contentType || 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.send(buffer);
    }

    if (String(storageUrl).startsWith('local-kyc://')) {
      const safeName = path.basename(String(storageUrl).replace(/^local-kyc:\/\//i, ''));
      const fullPath = path.join('/opt/ai-call/kyc-docs', safeName);
      if (fs.existsSync(fullPath)) {
        const ext = path.extname(safeName).toLowerCase();
        const ct = ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        res.setHeader('Content-Type', ct);
        return res.send(fs.readFileSync(fullPath));
      }
    }

    return res.status(404).json({ error: 'Document file missing' });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to load KYC document' });
  }
});

export default router;
