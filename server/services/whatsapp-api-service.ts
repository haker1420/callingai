import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db';

export interface GlobalWhatsAppDefaults {
  defaultBaseUrl: string;
  signupUrl: string;
  brandName: string;
}

export interface UserWhatsAppConfig {
  userId: string;
  enabled: boolean;
  baseUrl: string;
  customBaseUrl: string;
  vendorUid: string;
  apiToken: string;
  fromPhoneNumberId: string;
  autoFollowupEnabled: boolean;
  followupTemplateName: string;
  followupTemplateLanguage: string;
  followupField1: string;
  followupField2: string;
  lastVerifiedAt: string | null;
  configured: boolean;
}

export interface SendWhatsAppPayload {
  phoneNumber: string;
  fromPhoneNumberId?: string;
  messageType: 'text' | 'template' | 'media';
  messageBody?: string;
  templateName?: string;
  templateLanguage?: string;
  field1?: string;
  field2?: string;
  field3?: string;
  field4?: string;
  headerImage?: string;
  headerVideo?: string;
  headerDocument?: string;
  headerDocumentName?: string;
  headerField1?: string;
  button0?: string;
  button1?: string;
  copyCode?: string;
  mediaType?: 'image' | 'video' | 'document' | 'audio';
  mediaUrl?: string;
  caption?: string;
  contactName?: string;
  callId?: string;
  source?: 'manual' | 'dialer' | 'call_detail' | 'auto_followup';
}

export function normalizeWhatsAppPhone(raw: string): string {
  return String(raw || '').replace(/[^\d]/g, '').trim();
}

export function extractVendorUid(raw: string): { vendorUid: string; extractedBaseUrl?: string } {
  const trimmed = String(raw || '').trim();
  const urlMatch = trimmed.match(/^(https?:\/\/[^/]+)\/api\/([^/?#]+)/i);
  if (urlMatch) {
    return {
      extractedBaseUrl: urlMatch[1].replace(/\/+$/, ''),
      vendorUid: decodeURIComponent(urlMatch[2]).trim(),
    };
  }
  return { vendorUid: trimmed };
}

export async function getGlobalWhatsAppDefaults(): Promise<GlobalWhatsAppDefaults> {
  const result = await db.execute(sql`
    SELECT key, value FROM global_settings
    WHERE key IN ('whatsapp_api_base_url', 'whatsapp_api_signup_url', 'app_name')
  `);
  const map = new Map<string, any>();
  for (const row of (result.rows || []) as Array<{ key: string; value: any }>) {
    map.set(row.key, row.value);
  }
  const cleanStr = (v: any, fallback: string) => {
    if (v === null || v === undefined) return fallback;
    const s = String(v).replace(/^"|"$/g, '').trim();
    return s || fallback;
  };
  const defaultBaseUrl = cleanStr(map.get('whatsapp_api_base_url'), 'https://admin.zefood.in').replace(/\/+$/, '');
  const signupUrl = cleanStr(map.get('whatsapp_api_signup_url'), `${defaultBaseUrl}/auth/login`);
  const brandName = cleanStr(map.get('app_name'), 'CallingAI');
  return { defaultBaseUrl, signupUrl, brandName };
}

export async function getUserWhatsAppConfig(userId: string): Promise<UserWhatsAppConfig> {
  const defaults = await getGlobalWhatsAppDefaults();
  const result = await db.execute(sql`
    SELECT * FROM user_whatsapp_configs WHERE user_id = ${userId} LIMIT 1
  `);
  const row = (result.rows?.[0] || null) as any;
  const customBaseUrl = String(row?.base_url || '').trim().replace(/\/+$/, '');
  const baseUrl = customBaseUrl || defaults.defaultBaseUrl;
  const vendorUid = String(row?.vendor_uid || '').trim();
  const apiToken = String(row?.api_token || '').trim();
  return {
    userId,
    enabled: row ? Boolean(row.enabled) : true,
    baseUrl,
    customBaseUrl,
    vendorUid,
    apiToken,
    fromPhoneNumberId: String(row?.from_phone_number_id || '').trim(),
    autoFollowupEnabled: Boolean(row?.auto_followup_enabled),
    followupTemplateName: String(row?.followup_template_name || '').trim(),
    followupTemplateLanguage: String(row?.followup_template_language || 'en').trim() || 'en',
    followupField1: String(row?.followup_field_1 || '').trim(),
    followupField2: String(row?.followup_field_2 || '').trim(),
    lastVerifiedAt: row?.last_verified_at ? new Date(row.last_verified_at).toISOString() : null,
    configured: Boolean(vendorUid && apiToken),
  };
}

export async function saveUserWhatsAppConfig(
  userId: string,
  input: {
    enabled?: boolean;
    baseUrl?: string;
    vendorUid?: string;
    apiToken?: string;
    fromPhoneNumberId?: string;
    autoFollowupEnabled?: boolean;
    followupTemplateName?: string;
    followupTemplateLanguage?: string;
    followupField1?: string;
    followupField2?: string;
  }
): Promise<UserWhatsAppConfig> {
  const existing = await getUserWhatsAppConfig(userId);
  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : existing.enabled;
  const parsedVendor = input.vendorUid !== undefined ? extractVendorUid(input.vendorUid) : { vendorUid: existing.vendorUid };
  const customBaseUrl = input.baseUrl !== undefined
    ? String(input.baseUrl || '').trim().replace(/\/+$/, '')
    : (parsedVendor.extractedBaseUrl || existing.customBaseUrl);
  const vendorUid = parsedVendor.vendorUid;
  const fromPhoneNumberId = input.fromPhoneNumberId !== undefined
    ? String(input.fromPhoneNumberId || '').trim()
    : existing.fromPhoneNumberId;
  // Preserve existing token if client left it blank or sent masked placeholder
  const rawToken = input.apiToken !== undefined ? String(input.apiToken || '').trim() : '';
  const apiToken = rawToken && !rawToken.startsWith('••••') ? rawToken : existing.apiToken;

  const autoFollowupEnabled = input.autoFollowupEnabled !== undefined
    ? Boolean(input.autoFollowupEnabled)
    : existing.autoFollowupEnabled;
  const followupTemplateName = input.followupTemplateName !== undefined
    ? String(input.followupTemplateName || '').trim()
    : existing.followupTemplateName;
  const followupTemplateLanguage = input.followupTemplateLanguage !== undefined
    ? (String(input.followupTemplateLanguage || '').trim() || 'en')
    : existing.followupTemplateLanguage;
  const followupField1 = input.followupField1 !== undefined
    ? String(input.followupField1 || '').trim()
    : existing.followupField1;
  const followupField2 = input.followupField2 !== undefined
    ? String(input.followupField2 || '').trim()
    : existing.followupField2;

  await db.execute(sql`
    INSERT INTO user_whatsapp_configs (
      user_id, enabled, base_url, vendor_uid, api_token, from_phone_number_id,
      auto_followup_enabled, followup_template_name, followup_template_language,
      followup_field_1, followup_field_2, updated_at
    ) VALUES (
      ${userId}, ${enabled}, ${customBaseUrl || null}, ${vendorUid}, ${apiToken}, ${fromPhoneNumberId || null},
      ${autoFollowupEnabled}, ${followupTemplateName || null}, ${followupTemplateLanguage},
      ${followupField1 || null}, ${followupField2 || null}, NOW()
    )
    ON CONFLICT (user_id) DO UPDATE SET
      enabled = EXCLUDED.enabled,
      base_url = EXCLUDED.base_url,
      vendor_uid = EXCLUDED.vendor_uid,
      api_token = EXCLUDED.api_token,
      from_phone_number_id = EXCLUDED.from_phone_number_id,
      auto_followup_enabled = EXCLUDED.auto_followup_enabled,
      followup_template_name = EXCLUDED.followup_template_name,
      followup_template_language = EXCLUDED.followup_template_language,
      followup_field_1 = EXCLUDED.followup_field_1,
      followup_field_2 = EXCLUDED.followup_field_2,
      updated_at = NOW()
  `);

  return getUserWhatsAppConfig(userId);
}

export async function testWhatsAppConnection(
  userId: string,
  override?: { baseUrl?: string; vendorUid?: string; apiToken?: string }
): Promise<{ connected: boolean; message: string; contactsCount?: number }> {
  const cfg = await getUserWhatsAppConfig(userId);
  const parsedVendor = override?.vendorUid ? extractVendorUid(override.vendorUid) : { vendorUid: cfg.vendorUid };
  const baseUrl = (override?.baseUrl?.trim().replace(/\/+$/, '')) || parsedVendor.extractedBaseUrl || cfg.baseUrl;
  const vendorUid = parsedVendor.vendorUid;
  const rawToken = override?.apiToken?.trim() || '';
  const apiToken = rawToken && !rawToken.startsWith('••••') ? rawToken : cfg.apiToken;

  if (!vendorUid || !apiToken) {
    return { connected: false, message: 'Please enter both your Vendor UID and API Access Token first.' };
  }

  try {
    const url = `${baseUrl}/api/${encodeURIComponent(vendorUid)}/contacts`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(12000),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data?.result === 'failed') {
      const errMsg = data?.message || `API returned HTTP ${res.status}`;
      return { connected: false, message: errMsg };
    }

    await db.execute(sql`
      UPDATE user_whatsapp_configs SET last_verified_at = NOW(), updated_at = NOW() WHERE user_id = ${userId}
    `);

    const count = Array.isArray(data?.data?.data)
      ? data.data.data.length
      : Array.isArray(data?.data)
        ? data.data.length
        : undefined;

    return {
      connected: true,
      message: 'WhatsApp API connected successfully!',
      contactsCount: count,
    };
  } catch (err: any) {
    return {
      connected: false,
      message: err?.message || 'Could not reach WhatsApp API server.',
    };
  }
}

export async function sendWhatsAppMessage(
  userId: string,
  payload: SendWhatsAppPayload
): Promise<{ success: boolean; logId: string; wamid?: string; message?: string; error?: string }> {
  const cfg = await getUserWhatsAppConfig(userId);
  const phone = normalizeWhatsAppPhone(payload.phoneNumber);
  const logId = crypto.randomUUID();
  const source = payload.source || 'manual';

  if (!cfg.configured || !cfg.enabled) {
    return {
      success: false,
      logId,
      error: 'WhatsApp API is not configured or enabled. Open WhatsApp Setup first.',
    };
  }
  if (!phone || phone.length < 7) {
    return { success: false, logId, error: 'Please enter a valid phone number with country code (e.g. 919876543210).' };
  }

  let endpoint = '';
  let body: Record<string, any> = {};
  let preview = '';

  if (payload.messageType === 'template') {
    if (!payload.templateName?.trim()) {
      return { success: false, logId, error: 'Template name is required.' };
    }
    endpoint = `${cfg.baseUrl}/api/${encodeURIComponent(cfg.vendorUid)}/contact/send-template-message`;
    const fromPhoneId = (payload.fromPhoneNumberId || cfg.fromPhoneNumberId || '').trim();
    body = {
      ...(fromPhoneId ? { from_phone_number_id: fromPhoneId } : {}),
      phone_number: phone,
      template_name: payload.templateName.trim(),
      template_language: (payload.templateLanguage || 'en').trim(),
    };
    if (payload.field1) body.field_1 = payload.field1;
    if (payload.field2) body.field_2 = payload.field2;
    if (payload.field3) body.field_3 = payload.field3;
    if (payload.field4) body.field_4 = payload.field4;
    if (payload.headerImage) body.header_image = payload.headerImage;
    if (payload.headerVideo) body.header_video = payload.headerVideo;
    if (payload.headerDocument) body.header_document = payload.headerDocument;
    if (payload.headerDocumentName) body.header_document_name = payload.headerDocumentName;
    if (payload.headerField1) body.header_field_1 = payload.headerField1;
    if (payload.button0) body.button_0 = payload.button0;
    if (payload.button1) body.button_1 = payload.button1;
    if (payload.copyCode) body.copy_code = payload.copyCode;
    if (payload.contactName) {
      const parts = payload.contactName.trim().split(/\s+/);
      body.contact = {
        first_name: parts[0] || payload.contactName.trim(),
        ...(parts.length > 1 ? { last_name: parts.slice(1).join(' ') } : {}),
        language_code: (payload.templateLanguage || 'en').trim(),
      };
    }
    preview = `Template: ${body.template_name}${payload.field1 ? ` (${payload.field1})` : ''}`;
  } else if (payload.messageType === 'media') {
    if (!payload.mediaUrl?.trim() || !payload.mediaType) {
      return { success: false, logId, error: 'Media type and media URL are required.' };
    }
    endpoint = `${cfg.baseUrl}/api/${encodeURIComponent(cfg.vendorUid)}/contact/send-media-message`;
    body = {
      phone_number: phone,
      media_type: payload.mediaType,
      media_url: payload.mediaUrl.trim(),
      caption: payload.caption || '',
    };
    preview = `[${payload.mediaType.toUpperCase()}] ${payload.caption || payload.mediaUrl}`.slice(0, 240);
  } else {
    if (!payload.messageBody?.trim()) {
      return { success: false, logId, error: 'Message text is required.' };
    }
    endpoint = `${cfg.baseUrl}/api/${encodeURIComponent(cfg.vendorUid)}/contact/send-message`;
    body = {
      phone_number: phone,
      message_body: payload.messageBody.trim(),
    };
    preview = payload.messageBody.trim().slice(0, 240);
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });

    const data: any = await res.json().catch(() => ({}));
    const failed = !res.ok || data?.result === 'failed' || data?.status === 'failed';
    const wamid = data?.data?.wamid || data?.wamid || null;
    const errMsg = failed ? (data?.message || data?.error || `WhatsApp API returned HTTP ${res.status}`) : null;

    await db.execute(sql`
      INSERT INTO whatsapp_message_logs (
        id, user_id, call_id, phone_number, message_type, template_name,
        message_preview, status, external_wamid, error_message, source
      ) VALUES (
        ${logId}, ${userId}, ${payload.callId || null}, ${phone}, ${payload.messageType},
        ${payload.templateName || null}, ${preview}, ${failed ? 'failed' : 'sent'},
        ${wamid}, ${errMsg}, ${source}
      )
    `);

    if (failed) {
      return { success: false, logId, error: errMsg || 'Failed to send WhatsApp message.' };
    }
    return {
      success: true,
      logId,
      wamid: wamid || undefined,
      message: data?.message || 'WhatsApp message sent successfully!',
    };
  } catch (err: any) {
    const errMsg = err?.message || 'Network error calling WhatsApp API';
    await db.execute(sql`
      INSERT INTO whatsapp_message_logs (
        id, user_id, call_id, phone_number, message_type, template_name,
        message_preview, status, error_message, source
      ) VALUES (
        ${logId}, ${userId}, ${payload.callId || null}, ${phone}, ${payload.messageType},
        ${payload.templateName || null}, ${preview}, 'failed', ${errMsg}, ${source}
      )
    `).catch(() => {});
    return { success: false, logId, error: errMsg };
  }
}

export async function getWhatsAppLogs(userId: string, limit = 50) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const result = await db.execute(sql`
    SELECT id, call_id, phone_number, message_type, template_name, message_preview,
           status, external_wamid, error_message, source, created_at
    FROM whatsapp_message_logs
    WHERE user_id = ${userId}
    ORDER BY created_at DESC
    LIMIT ${safeLimit}
  `);
  return (result.rows || []) as any[];
}
