/**
 * 28-Day TryVox Phone Number Auto-Renewal & Master Wallet Protection Cron
 *
 * - Runs every 6 hours.
 * - Day 28 (next_billing_date <= NOW()):
 *     * If customer has >= monthly_credits (default 249): auto-deducts credits & extends 28 days.
 *     * If customer has < monthly_credits: sets status = 'pending_renewal' (pauses number) and emails customer.
 * - Day 29 (24h grace period passed, BEFORE TryVox's 30-day cycle):
 *     * Releases the unpaid number via TryVox API (DELETE /v1/account/{auth_id}/numbers/{id})
 *       so TryVox NEVER auto-deducts monthly rental from the Master Wallet!
 */

import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { TryVoxService } from './tryvox-service';
import { emailService } from './email-service';

let timer: NodeJS.Timeout | null = null;

export async function runTryVoxNumberRenewalCheck() {
  try {
    const cfg = await TryVoxService.getMasterConfig();
    const defaultPrice = cfg.numberPriceCredits || 249;

    // 1. Process active TryVox numbers due for 28-day renewal
    const dueRes = await db.execute(sql`
      SELECT p.id, p.user_id, p.phone_number, p.twilio_sid, p.monthly_credits,
             u.email, u.name, u.role, u.credits
      FROM phone_numbers p
      INNER JOIN users u ON u.id = p.user_id
      WHERE p.twilio_sid LIKE 'tryvox_%'
        AND p.status = 'active'
        AND p.next_billing_date IS NOT NULL
        AND p.next_billing_date <= NOW()
    `);

    for (const row of (dueRes.rows || []) as any[]) {
      const isAdmin = row.role === 'admin' || row.role === 'super_admin';
      const cost = isAdmin ? 0 : (Number(row.monthly_credits) || defaultPrice);
      const userCredits = Number(row.credits || 0);

      if (isAdmin || userCredits >= cost) {
        if (cost > 0) {
          await db.execute(sql`
            UPDATE users SET credits = GREATEST(0, COALESCE(credits, 0) - ${cost}) WHERE id = ${row.user_id}
          `);
          await db.execute(sql`
            INSERT INTO credit_transactions (id, user_id, type, amount, description, reference, created_at)
            VALUES (${crypto.randomUUID()}, ${row.user_id}, 'purchase', ${-cost}, ${`Auto 28-day renewal for ${row.phone_number}`}, ${`phone-autorenew:${row.id}`}, NOW())
          `).catch(() => {});
        }
        await db.execute(sql`
          UPDATE phone_numbers SET next_billing_date = NOW() + INTERVAL '28 days' WHERE id = ${row.id}
        `);
        console.log(`🔄 [TryVox Renewal] Auto-renewed ${row.phone_number} for 28 days (${cost} credits)`);
      } else {
        // Insufficient credits -> mark pending_renewal (pauses number; 24h grace before releasing from TryVox)
        await db.execute(sql`
          UPDATE phone_numbers SET status = 'pending_renewal' WHERE id = ${row.id}
        `);
        console.log(`⏸️ [TryVox Renewal] Marked ${row.phone_number} pending_renewal (need ${cost} cr, user has ${userCredits})`);

        if (row.email) {
          const appUrl = (process.env.APP_URL || 'https://callingai.in').replace(/\/+$/, '');
          emailService.sendEmail(
            row.email,
            `⚠️ Phone Number ${row.phone_number} Pending Renewal (${cost} Credits)`,
            `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
              <h2 style="color:#d97706;margin-top:0;">Phone Number Renewal Required</h2>
              <p>Hi ${row.name || 'Customer'},</p>
              <p>Your 28-day rental period for <strong>${row.phone_number}</strong> has ended, and your wallet did not have enough credits (<strong>${cost} credits</strong> required).</p>
              <p>Your number is currently <strong>Pending Renewal</strong> and paused. Please top up credits and renew within <strong>24 hours</strong> so the number is not released.</p>
              <p style="margin-top:20px;"><a href="${appUrl}/app/phone-numbers" style="background:#4f46e5;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold;">Renew Number Now →</a></p>
            </div>`
          ).catch(() => {});
        }
      }
    }

    // 2. Protect Master TryVox Wallet: release pending_renewal numbers > 24 hours past due (before TryVox's 30-day auto-charge!)
    const expiredRes = await db.execute(sql`
      SELECT id, phone_number, twilio_sid
      FROM phone_numbers
      WHERE twilio_sid LIKE 'tryvox_%'
        AND status = 'pending_renewal'
        AND next_billing_date IS NOT NULL
        AND next_billing_date <= NOW() - INTERVAL '24 hours'
    `);

    for (const exp of (expiredRes.rows || []) as any[]) {
      const rel = await TryVoxService.releaseNumber(String(exp.twilio_sid));
      if (rel.success) {
        await db.execute(sql`UPDATE phone_numbers SET status = 'released' WHERE id = ${exp.id}`);
        console.log(`🛡️ [TryVox Wallet Protection] Released unpaid number ${exp.phone_number} before TryVox 30-day cycle.`);
      } else {
        console.warn(`⚠️ [TryVox Wallet Protection] Could not release ${exp.phone_number}:`, rel.error);
      }
    }
  } catch (err: any) {
    console.warn('⚠️ [TryVox Renewal Cron Error]:', err?.message);
  }
}

export function startTryVoxNumberRenewalCron() {
  if (timer) return;
  // First check 90s after boot, then every 6 hours
  setTimeout(() => runTryVoxNumberRenewalCheck(), 90 * 1000);
  timer = setInterval(() => runTryVoxNumberRenewalCheck(), 6 * 60 * 60 * 1000);
  console.log('📅 [TryVox Renewal Cron] 28-day number renewal & wallet protection active (every 6h)');
}
