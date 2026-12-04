import crypto from 'crypto';
import { Router, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { authenticateToken, type AuthRequest } from '../middleware/auth';
import {
  getGlobalWhatsAppDefaults,
  getUserWhatsAppConfig,
  saveUserWhatsAppConfig,
  testWhatsAppConnection,
  sendWhatsAppMessage,
  getWhatsAppLogs,
} from '../services/whatsapp-api-service';

const router = Router();

// GET /api/whatsapp/config — returns current user's WhatsApp setup + masked token + global portal links
router.get('/config', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const [cfg, defaults] = await Promise.all([
      getUserWhatsAppConfig(userId),
      getGlobalWhatsAppDefaults(),
    ]);

    res.json({
      enabled: cfg.enabled,
      configured: cfg.configured,
      vendorUid: cfg.vendorUid,
      fromPhoneNumberId: cfg.fromPhoneNumberId,
      hasToken: Boolean(cfg.apiToken),
      maskedToken: cfg.apiToken
        ? `••••••••${cfg.apiToken.slice(-4)}`
        : '',
      baseUrl: cfg.customBaseUrl,
      effectiveBaseUrl: cfg.baseUrl,
      defaultBaseUrl: defaults.defaultBaseUrl,
      signupUrl: defaults.signupUrl,
      brandName: defaults.brandName,
      autoFollowupEnabled: cfg.autoFollowupEnabled,
      followupTemplateName: cfg.followupTemplateName,
      followupTemplateLanguage: cfg.followupTemplateLanguage,
      followupField1: cfg.followupField1,
      followupField2: cfg.followupField2,
      lastVerifiedAt: cfg.lastVerifiedAt,
    });
  } catch (err: any) {
    console.error('[WhatsApp Config GET]', err);
    res.status(500).json({ error: err?.message || 'Failed to load WhatsApp configuration' });
  }
});

// PUT /api/whatsapp/config — save current user's Vendor UID, Bearer Token, and Auto Follow-Up settings
router.put('/config', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const {
      enabled,
      baseUrl,
      vendorUid,
      apiToken,
      fromPhoneNumberId,
      autoFollowupEnabled,
      followupTemplateName,
      followupTemplateLanguage,
      followupField1,
      followupField2,
    } = req.body || {};

    const saved = await saveUserWhatsAppConfig(userId, {
      enabled,
      baseUrl,
      vendorUid,
      apiToken,
      fromPhoneNumberId,
      autoFollowupEnabled,
      followupTemplateName,
      followupTemplateLanguage,
      followupField1,
      followupField2,
    });

    res.json({
      success: true,
      configured: saved.configured,
      enabled: saved.enabled,
      vendorUid: saved.vendorUid,
      hasToken: Boolean(saved.apiToken),
      maskedToken: saved.apiToken ? `••••••••${saved.apiToken.slice(-4)}` : '',
      autoFollowupEnabled: saved.autoFollowupEnabled,
      followupTemplateName: saved.followupTemplateName,
      followupTemplateLanguage: saved.followupTemplateLanguage,
      followupField1: saved.followupField1,
      followupField2: saved.followupField2,
      lastVerifiedAt: saved.lastVerifiedAt,
    });
  } catch (err: any) {
    console.error('[WhatsApp Config PUT]', err);
    res.status(500).json({ error: err?.message || 'Failed to save WhatsApp configuration' });
  }
});

// POST /api/whatsapp/test — live test against {baseUrl}/api/{vendorUid}/contacts
router.post('/test', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { baseUrl, vendorUid, apiToken } = req.body || {};
    const result = await testWhatsAppConnection(userId, { baseUrl, vendorUid, apiToken });
    res.json(result);
  } catch (err: any) {
    console.error('[WhatsApp Test]', err);
    res.status(500).json({ connected: false, message: err?.message || 'Connection test failed' });
  }
});

// POST /api/whatsapp/send — send text, template, or media message via user's own WhatsApp API
router.post('/send', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const result = await sendWhatsAppMessage(userId, req.body || {});
    if (!result.success) {
      return res.status(400).json(result);
    }
    res.json(result);
  } catch (err: any) {
    console.error('[WhatsApp Send]', err);
    res.status(500).json({ success: false, error: err?.message || 'Failed to send WhatsApp message' });
  }
});

// GET /api/whatsapp/logs — recent sent WhatsApp messages for the current user
router.get('/logs', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const limit = Number(req.query.limit) || 50;
    const logs = await getWhatsAppLogs(userId, limit);
    res.json({ logs });
  } catch (err: any) {
    console.error('[WhatsApp Logs]', err);
    res.status(500).json({ error: err?.message || 'Failed to fetch WhatsApp message logs' });
  }
});

// ─── Saved WhatsApp Templates (for Campaigns, IVR Press-1 Actions & Quick Send) ─
router.get('/templates', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const r = await db.execute(sql`
      SELECT id, user_id, name, template_type, template_name, template_language,
             body_text, media_url, media_type, is_active, created_at, updated_at
      FROM whatsapp_templates
      WHERE user_id = ${userId}
      ORDER BY created_at DESC
    `);
    res.json({ templates: r.rows || [] });
  } catch (err: any) {
    console.error('[WhatsApp Templates GET]', err);
    res.status(500).json({ error: err?.message || 'Failed to load WhatsApp templates' });
  }
});

router.post('/templates', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const {
      name,
      templateType = 'text',
      templateName = null,
      templateLanguage = 'en',
      bodyText = '',
      mediaUrl = null,
      mediaType = null,
    } = req.body || {};

    if (!String(name || '').trim()) {
      return res.status(400).json({ error: 'Template title is required.' });
    }
    if (templateType === 'template' && !String(templateName || '').trim()) {
      return res.status(400).json({ error: 'Approved WhatsApp Template Name is required for Template mode.' });
    }
    if (templateType === 'text' && !String(bodyText || '').trim()) {
      return res.status(400).json({ error: 'Message text is required.' });
    }
    if (templateType === 'media' && !String(mediaUrl || '').trim()) {
      return res.status(400).json({ error: 'Media URL is required for Media mode.' });
    }

    const id = `watpl_${crypto.randomBytes(8).toString('hex')}`;
    const r = await db.execute(sql`
      INSERT INTO whatsapp_templates (
        id, user_id, name, template_type, template_name, template_language,
        body_text, media_url, media_type, is_active, created_at, updated_at
      ) VALUES (
        ${id}, ${userId}, ${String(name).trim()}, ${String(templateType)},
        ${templateName ? String(templateName).trim() : null},
        ${String(templateLanguage || 'en').trim()},
        ${String(bodyText || '')},
        ${mediaUrl ? String(mediaUrl).trim() : null},
        ${mediaType ? String(mediaType).trim() : null},
        true, NOW(), NOW()
      )
      RETURNING *
    `);
    res.json({ success: true, template: r.rows?.[0] });
  } catch (err: any) {
    console.error('[WhatsApp Templates POST]', err);
    res.status(500).json({ error: err?.message || 'Failed to create WhatsApp template' });
  }
});

router.put('/templates/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { id } = req.params;
    const {
      name,
      templateType = 'text',
      templateName = null,
      templateLanguage = 'en',
      bodyText = '',
      mediaUrl = null,
      mediaType = null,
      isActive = true,
    } = req.body || {};

    const r = await db.execute(sql`
      UPDATE whatsapp_templates
      SET name = ${String(name || '').trim()},
          template_type = ${String(templateType)},
          template_name = ${templateName ? String(templateName).trim() : null},
          template_language = ${String(templateLanguage || 'en').trim()},
          body_text = ${String(bodyText || '')},
          media_url = ${mediaUrl ? String(mediaUrl).trim() : null},
          media_type = ${mediaType ? String(mediaType).trim() : null},
          is_active = ${Boolean(isActive)},
          updated_at = NOW()
      WHERE id = ${id} AND user_id = ${userId}
      RETURNING *
    `);
    if (!r.rows?.length) return res.status(404).json({ error: 'Template not found.' });
    res.json({ success: true, template: r.rows[0] });
  } catch (err: any) {
    console.error('[WhatsApp Templates PUT]', err);
    res.status(500).json({ error: err?.message || 'Failed to update WhatsApp template' });
  }
});

router.delete('/templates/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const { id } = req.params;
    await db.execute(sql`DELETE FROM whatsapp_templates WHERE id = ${id} AND user_id = ${userId}`);
    res.json({ success: true });
  } catch (err: any) {
    console.error('[WhatsApp Templates DELETE]', err);
    res.status(500).json({ error: err?.message || 'Failed to delete WhatsApp template' });
  }
});

export default router;
