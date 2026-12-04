/**
 * TryVox Telephony, Number Provisioning, SIP Trunks & Sub-Accounts Service
 * Documentation: https://docs.tryvox.io/
 */

import { sql } from 'drizzle-orm';
import { db } from '../db';

export interface TryVoxCallPayload {
  authId: string;
  authToken: string;
  from: string;
  to: string;
  answerUrl: string;
  hangupUrl?: string;
  ringTimeout?: number;
}

export interface TryVoxMasterConfig {
  enabled: boolean;
  authId: string;
  authToken: string;
  defaultTrunkId: string;
  numberPriceCredits: number;
}

export class TryVoxService {
  private static BASE_URL = 'https://api.tryvox.io/v1';

  private static authHeader(authId: string, authToken: string): string {
    return `Basic ${Buffer.from(`${authId.trim()}:${authToken.trim()}`).toString('base64')}`;
  }

  static async getMasterConfig(): Promise<TryVoxMasterConfig> {
    const res = await db.execute(sql`
      SELECT key, value FROM global_settings
      WHERE key IN (
        'tryvox_master_enabled',
        'tryvox_auth_id',
        'tryvox_auth_token',
        'tryvox_default_trunk_id',
        'tryvox_number_price_credits'
      )
    `);
    const map = new Map<string, any>();
    for (const row of (res.rows || []) as Array<{ key: string; value: any }>) {
      map.set(row.key, row.value);
    }
    const clean = (v: any) =>
      v === null || v === undefined ? '' : String(v).replace(/^"|"$/g, '').trim();

    const authId = clean(map.get('tryvox_auth_id')) || process.env.TRYVOX_AUTH_ID || '';
    const authToken = clean(map.get('tryvox_auth_token')) || process.env.TRYVOX_AUTH_TOKEN || '';
    const defaultTrunkId = clean(map.get('tryvox_default_trunk_id')) || '';
    const priceRaw = Number(clean(map.get('tryvox_number_price_credits')));
    const numberPriceCredits = Number.isFinite(priceRaw) && priceRaw >= 0 ? priceRaw : 249;
    const enabledRaw = map.get('tryvox_master_enabled');
    const enabled = enabledRaw === true || enabledRaw === 'true';

    return {
      enabled: Boolean(enabled && authId && authToken),
      authId,
      authToken,
      defaultTrunkId,
      numberPriceCredits,
    };
  }

  /**
   * Verify TryVox Account Credentials & fetch active numbers + trunks summary
   */
  static async verifyAccount(
    authId: string,
    authToken: string
  ): Promise<{ success: boolean; data?: any; trunks?: any[]; ownedNumbersCount?: number; error?: string }> {
    try {
      const id = authId.trim();
      const headers = {
        Authorization: this.authHeader(id, authToken),
        Accept: 'application/json',
      };

      const [numRes, trunkRes] = await Promise.all([
        fetch(`${this.BASE_URL}/account/${encodeURIComponent(id)}/numbers?status=active&per_page=50`, {
          headers,
          signal: AbortSignal.timeout(12000),
        }),
        fetch(`${this.BASE_URL}/account/${encodeURIComponent(id)}/trunks`, {
          headers,
          signal: AbortSignal.timeout(12000),
        }).catch(() => null),
      ]);

      if (!numRes.ok) {
        const errText = await numRes.text().catch(() => '');
        return { success: false, error: `TryVox API error [${numRes.status}]: ${errText.slice(0, 180)}` };
      }

      const numJson: any = await numRes.json().catch(() => ({}));
      const ownedList = Array.isArray(numJson?.data)
        ? numJson.data
        : Array.isArray(numJson?.numbers)
          ? numJson.numbers
          : [];

      let trunks: any[] = [];
      if (trunkRes && trunkRes.ok) {
        const tJson: any = await trunkRes.json().catch(() => ({}));
        trunks = Array.isArray(tJson?.data) ? tJson.data : Array.isArray(tJson?.trunks) ? tJson.trunks : [];
      }

      return {
        success: true,
        data: numJson,
        ownedNumbersCount: ownedList.length,
        trunks: trunks.map((t: any) => ({
          id: t.id || t.trunk_id,
          name: t.name || t.label || 'SIP Trunk',
          direction: t.direction || 'both',
          transport: t.transport || 'tcp',
        })),
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to connect to TryVox API' };
    }
  }

  /**
   * Search Available Phone Numbers in TryVox Inventory
   */
  static async searchInventory(
    country = 'IN',
    contains = '',
    perPage = 24
  ): Promise<{ success: boolean; numbers: any[]; error?: string }> {
    const cfg = await this.getMasterConfig();
    if (!cfg.authId || !cfg.authToken) {
      return { success: false, numbers: [], error: 'TryVox Master API credentials are not configured in Admin Settings.' };
    }

    try {
      const qs = new URLSearchParams({
        country: (country || 'IN').toUpperCase(),
        per_page: String(Math.min(Math.max(perPage, 5), 50)),
      });
      if (contains.trim()) {
        qs.set('contains', contains.trim());
      }

      const res = await fetch(
        `${this.BASE_URL}/account/${encodeURIComponent(cfg.authId)}/inventory/numbers?${qs.toString()}`,
        {
          headers: {
            Authorization: this.authHeader(cfg.authId, cfg.authToken),
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(15000),
        }
      );

      const json: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          numbers: [],
          error: json?.message || json?.error || `TryVox inventory returned HTTP ${res.status}`,
        };
      }

      const rawList: any[] = Array.isArray(json?.data)
        ? json.data
        : Array.isArray(json?.numbers)
          ? json.numbers
          : Array.isArray(json)
            ? json
            : [];

      const numbers = rawList.map((n: any) => ({
        e164: n.e164 || n.phone_number || n.number || '',
        country: n.country || country.toUpperCase(),
        region: n.region || n.city || n.locality || n.state || 'India',
        type: n.number_type || n.type || 'local',
        capabilities: n.capabilities || { voice: true, sms: false },
        monthlyRental: n.monthly_rental || n.monthly_fee || null,
        setupFee: n.setup_fee || null,
      })).filter((n) => Boolean(n.e164));

      return { success: true, numbers };
    } catch (err: any) {
      return { success: false, numbers: [], error: err?.message || 'Failed to search TryVox number inventory' };
    }
  }

  /**
   * Purchase a Phone Number from TryVox Inventory (requires approved KYC & master wallet balance)
   */
  static async purchaseNumber(
    e164: string,
    planCode: 'PAY_AS_YOU_GO' | 'UNLIMITED_CALLING' = 'PAY_AS_YOU_GO'
  ): Promise<{ success: boolean; data?: any; error?: string }> {
    const cfg = await this.getMasterConfig();
    if (!cfg.authId || !cfg.authToken) {
      return { success: false, error: 'TryVox Master API is not configured.' };
    }

    try {
      const res = await fetch(
        `${this.BASE_URL}/account/${encodeURIComponent(cfg.authId)}/numbers/purchase-from-inventory`,
        {
          method: 'POST',
          headers: {
            Authorization: this.authHeader(cfg.authId, cfg.authToken),
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ e164: e164.trim(), plan_code: planCode }),
          signal: AbortSignal.timeout(20000),
        }
      );

      const json: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          success: false,
          error: json?.message || json?.error || `TryVox purchase failed (HTTP ${res.status})`,
        };
      }

      // If a default TryVox Trunk ID is configured, attempt to assign the purchased number to that trunk
      const purchasedId = json?.data?.id || json?.id || json?.number_id;
      if (cfg.defaultTrunkId && purchasedId) {
        await fetch(
          `${this.BASE_URL}/account/${encodeURIComponent(cfg.authId)}/numbers/${encodeURIComponent(purchasedId)}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: this.authHeader(cfg.authId, cfg.authToken),
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ trunk_id: cfg.defaultTrunkId }),
            signal: AbortSignal.timeout(10000),
          }
        ).catch(() => {});
      }

      return { success: true, data: json?.data || json };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error purchasing TryVox number' };
    }
  }

  /**
   * List Owned Active Numbers on the Master TryVox Account
   */
  static async listOwnedNumbers(): Promise<{ success: boolean; numbers: any[]; error?: string }> {
    const cfg = await this.getMasterConfig();
    if (!cfg.authId || !cfg.authToken) {
      return { success: false, numbers: [], error: 'TryVox Master API is not configured.' };
    }
    try {
      const res = await fetch(
        `${this.BASE_URL}/account/${encodeURIComponent(cfg.authId)}/numbers?status=active&per_page=100`,
        {
          headers: {
            Authorization: this.authHeader(cfg.authId, cfg.authToken),
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(12000),
        }
      );
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, numbers: [], error: json?.message || `HTTP ${res.status}` };
      }
      const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.numbers) ? json.numbers : [];
      return { success: true, numbers: list };
    } catch (err: any) {
      return { success: false, numbers: [], error: err?.message || 'Failed to list TryVox numbers' };
    }
  }

  /**
   * Release / Cancel a TryVox Phone Number so TryVox stops billing the Master Wallet on day 30
   */
  static async releaseNumber(providerNumberId: string): Promise<{ success: boolean; error?: string }> {
    const cfg = await this.getMasterConfig();
    if (!cfg.authId || !cfg.authToken) {
      return { success: false, error: 'TryVox Master API not configured' };
    }
    try {
      const cleanId = providerNumberId.replace(/^tryvox_/i, '').trim();
      const res = await fetch(
        `${this.BASE_URL}/account/${encodeURIComponent(cfg.authId)}/numbers/${encodeURIComponent(cleanId)}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: this.authHeader(cfg.authId, cfg.authToken),
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(15000),
        }
      );
      if (res.ok || res.status === 404) {
        return { success: true };
      }
      const txt = await res.text().catch(() => '');
      return { success: false, error: `TryVox release HTTP ${res.status}: ${txt.slice(0, 140)}` };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to release TryVox number' };
    }
  }

  /**
   * Initiate Outbound Voice Call via TryVox REST API
   */
  static async makeCall(payload: TryVoxCallPayload): Promise<{ success: boolean; callId?: string; error?: string }> {
    try {
      const url = `${this.BASE_URL}/account/${payload.authId.trim()}/calls`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: this.authHeader(payload.authId, payload.authToken),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: payload.from,
          to: payload.to,
          answer_url: payload.answerUrl,
          hangup_url: payload.hangupUrl,
          ring_timeout: payload.ringTimeout || 30,
        }),
      });
      const result: any = await response.json().catch(() => ({}));
      if (response.ok) {
        return { success: true, callId: result.call_uuid || result.id };
      }
      return { success: false, error: result.message || `TryVox API call failed (${response.status})` };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error executing TryVox call request' };
    }
  }

  /**
   * Generate TryVox VoxML response to bridge audio or speak with AI
   */
  static generateVoxXml(options: { sayText?: string; streamUrl?: string }): string {
    if (options.streamUrl) {
      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
    <Connect>
        <Stream url="${options.streamUrl}" />
    </Connect>
</Response>`;
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
    <Say voice="woman">${options.sayText || 'Hello, connecting you to your AI agent.'}</Say>
</Response>`;
  }
}
