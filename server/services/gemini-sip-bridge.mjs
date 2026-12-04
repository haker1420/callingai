/**
 * TryVox SIP + RTP <-> Google Gemini Live Audio Bridge (Inbound + Outbound)
 *
 * - Listens on UDP/TCP port 5060 for TryVox SIP signaling (OPTIONS, REGISTER, INVITE, ACK, BYE, CANCEL)
 * - Places Outbound SIP INVITE calls with RFC 2617 MD5 Digest Auth (401/407) via local control API 127.0.0.1:5061
 * - Bridges real-time G.711 PCMU/PCMA RTP (10000-20000/udp) <-> Google Gemini Live API (gemini-3.8-live)
 * - Logs inbound & outbound calls + transcripts to PostgreSQL and deducts per-minute lifetime credits
 */

import dgram from 'dgram';
import net from 'net';
import http from 'http';
import crypto from 'crypto';
import dns from 'dns';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { createRequire } from 'module';

dns.setDefaultResultOrder('ipv4first');

const require = createRequire(import.meta.url);
const { Pool } = require('pg');
const WebSocket = require('ws');

// ─── Load .env ───────────────────────────────────────────────────────────────
function loadEnvFile() {
  for (const candidate of [path.join(process.cwd(), '.env'), '/opt/ai-call/.env']) {
    if (fs.existsSync(candidate)) {
      const lines = fs.readFileSync(candidate, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const k = trimmed.slice(0, eqIdx).trim();
        const v = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
        if (!process.env[k]) process.env[k] = v;
      }
      break;
    }
  }
}
loadEnvFile();

const SIP_PORT = Number(process.env.SIP_PORT || 5060);
const CONTROL_PORT = Number(process.env.SIP_CONTROL_PORT || 5061);
const PUBLIC_IP = (process.env.PUBLIC_IP || '87.232.72.220').trim();
const RTP_MIN_PORT = Number(process.env.RTP_MIN_PORT || 10000);
const RTP_MAX_PORT = Number(process.env.RTP_MAX_PORT || 20000);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

// ─── ITU-T G.711 u-law (PCMU) & A-law (PCMA) Codecs ─────────────────────────
const ULAW_DECODE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  let u = ~i & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let sample = ((mantissa << 3) + 0x84) << exponent;
  sample -= 0x84;
  ULAW_DECODE[i] = sign ? -sample : sample;
}

function linearToUlaw(sample) {
  const BIAS = 0x84;
  const CLIP = 32635;
  let sign = 0;
  if (sample < 0) {
    sign = 0x80;
    sample = -sample;
  }
  if (sample > CLIP) sample = CLIP;
  sample += BIAS;
  let exponent = 7;
  for (let expMask = 0x4000; (sample & expMask) === 0 && exponent > 0; expMask >>= 1) {
    exponent--;
  }
  const mantissa = (sample >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

const ALAW_DECODE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  let a = i ^ 0x55;
  const sign = a & 0x80;
  let t = (a & 0x0f) << 4;
  const seg = (a & 0x70) >> 4;
  if (seg === 0) t += 8;
  else if (seg === 1) t += 0x108;
  else t = (t + 0x108) << (seg - 1);
  ALAW_DECODE[i] = sign ? t : -t;
}

function linearToAlaw(sample) {
  let sign = 0;
  if (sample < 0) {
    sign = 0x80;
    sample = -sample - 1;
  }
  if (sample > 32767) sample = 32767;
  let companded;
  if (sample < 256) {
    companded = sample >> 4;
  } else {
    let seg = 1;
    let shifted = sample >> 8;
    while (shifted > 1 && seg < 7) {
      shifted >>= 1;
      seg++;
    }
    const mantissa = (sample >> (seg + 3)) & 0x0f;
    companded = (seg << 4) | mantissa;
  }
  return (companded ^ (sign ? 0x55 : 0xd5)) & 0xff;
}

function upsample8kTo16k(pcm8k) {
  const out = Buffer.alloc(pcm8k.length * 4);
  for (let i = 0; i < pcm8k.length; i++) {
    const cur = pcm8k[i];
    const next = i + 1 < pcm8k.length ? pcm8k[i + 1] : cur;
    const mid = (cur + next) >> 1;
    out.writeInt16LE(cur, i * 4);
    out.writeInt16LE(mid, i * 4 + 2);
  }
  return out;
}

function downsample24kTo8kG711(pcm24kBuf, codec) {
  const totalSamples = Math.floor(pcm24kBuf.length / 2);
  const outSamples = Math.floor(totalSamples / 3);
  const out = Buffer.alloc(outSamples);
  const encode = codec === 8 ? linearToAlaw : linearToUlaw;
  for (let i = 0; i < outSamples; i++) {
    const base = i * 6;
    const s0 = pcm24kBuf.readInt16LE(base);
    const s1 = pcm24kBuf.readInt16LE(base + 2);
    const s2 = pcm24kBuf.readInt16LE(base + 4);
    const avg = Math.round((s0 + s1 + s2) / 3);
    out[i] = encode(avg);
  }
  return out;
}

// ─── Hold & Transfer Music Engine (8kHz G.711 pre-encoded from callingai.mp3) ─
let HOLD_MUSIC_ULAW = null;
let HOLD_MUSIC_ALAW = null;

function loadHoldMusic() {
  const candidates = [
    '/opt/ai-call/assets/hold-music-8k.pcm',
    path.join(process.cwd(), 'assets', 'hold-music-8k.pcm'),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const pcmBuf = fs.readFileSync(filePath);
        const totalSamples = Math.floor(pcmBuf.length / 2);
        if (totalSamples > 1600) {
          const ulaw = Buffer.allocUnsafe(totalSamples);
          const alaw = Buffer.allocUnsafe(totalSamples);
          for (let i = 0; i < totalSamples; i++) {
            // Soft warm telephony gain (75%) to prevent G.711 clipping
            const s = Math.round(pcmBuf.readInt16LE(i * 2) * 0.75);
            ulaw[i] = linearToUlaw(s);
            alaw[i] = linearToAlaw(s);
          }
          HOLD_MUSIC_ULAW = ulaw;
          HOLD_MUSIC_ALAW = alaw;
          console.log(`🎵 [Hold Music] Loaded ${filePath} (${(totalSamples / 8000).toFixed(1)}s loop, ${(totalSamples / 1024).toFixed(0)} KB G.711)`);
          return;
        }
      }
    } catch (err) {
      console.warn(`⚠️ [Hold Music] Failed to load ${filePath}:`, err?.message);
    }
  }
  console.log('ℹ️ [Hold Music] No custom hold-music-8k.pcm found; transfers will use silence fallback.');
}
loadHoldMusic();

function getHoldMusicFrame(callCtx) {
  const buf = callCtx.codec === 8 ? HOLD_MUSIC_ALAW : HOLD_MUSIC_ULAW;
  const silenceByte = callCtx.codec === 8 ? 0xd5 : 0xff;
  if (!buf || buf.length < 160) {
    return Buffer.alloc(160, silenceByte);
  }
  const frame = Buffer.allocUnsafe(160);
  let offset = callCtx.holdMusicOffset || 0;
  if (offset + 160 <= buf.length) {
    buf.copy(frame, 0, offset, offset + 160);
    offset += 160;
    if (offset >= buf.length) offset = 0;
  } else {
    const firstPart = buf.length - offset;
    buf.copy(frame, 0, offset, buf.length);
    buf.copy(frame, firstPart, 0, 160 - firstPart);
    offset = 160 - firstPart;
  }
  callCtx.holdMusicOffset = offset;
  return frame;
}

function startTransferHoldMusic(legA) {
  if (!legA || !legA.rtpSock || !legA.remoteRtpIp || !legA.remoteRtpPort) return;
  if (!HOLD_MUSIC_ULAW && !HOLD_MUSIC_ALAW) return;
  if (legA.pacerTimer) {
    clearInterval(legA.pacerTimer);
    legA.pacerTimer = null;
  }
  legA.holdMusicOffset = 0;
  const callId = legA.callId;
  console.log(`🎵 [Hold Music] Playing transfer music to ${legA.callerNumber || legA.dialedNumber} while ringing target (Call-ID=${callId})`);
  legA.pacerTimer = setInterval(() => {
    if (!activeCalls.has(callId) || !legA.transferring || !legA.rtpSock || !legA.remoteRtpIp || !legA.remoteRtpPort) {
      if (legA.pacerTimer) {
        clearInterval(legA.pacerTimer);
        legA.pacerTimer = null;
      }
      return;
    }
    const frame = getHoldMusicFrame(legA);
    const hdr = Buffer.alloc(12);
    hdr[0] = 0x80;
    hdr[1] = legA.codec & 0x7f;
    legA.rtpSeq = (legA.rtpSeq + 1) & 0xffff;
    legA.rtpTimestamp = (legA.rtpTimestamp + 160) >>> 0;
    hdr.writeUInt16BE(legA.rtpSeq, 2);
    hdr.writeUInt32BE(legA.rtpTimestamp, 4);
    hdr.writeUInt32BE(legA.rtpSsrc, 8);
    legA.rtpSock.send(Buffer.concat([hdr, frame]), legA.remoteRtpPort, legA.remoteRtpIp, () => {});
  }, 20);
}

// ─── Dual-Track Call Recording (8kHz PCM -> 24kbps MP3 -> Cloudflare R2) + AI Summary ─
const MAX_RECORDING_TICKS = 30 * 60 * 50; // 30 min max at 50 ticks/sec

function recordInboundG711(callCtx, g711Buf, pt) {
  if (!callCtx || !g711Buf || g711Buf.length === 0) return;
  if (!callCtx.recInSamples) callCtx.recInSamples = [];
  if (callCtx.recInSamples.length > 1600) {
    callCtx.recInSamples = callCtx.recInSamples.slice(-800);
  }
  const decodeTable = pt === 8 ? ALAW_DECODE : ULAW_DECODE;
  for (let i = 0; i < g711Buf.length; i++) {
    callCtx.recInSamples.push(decodeTable[g711Buf[i]]);
  }
}

function recordMixedTick(callCtx, outG711Frame) {
  if (!callCtx || !outG711Frame || outG711Frame.length === 0) return;
  if (!callCtx.recPcmChunks) callCtx.recPcmChunks = [];
  if (callCtx.recPcmChunks.length >= MAX_RECORDING_TICKS) return;

  const decodeOut = callCtx.codec === 8 ? ALAW_DECODE : ULAW_DECODE;
  const inArr = callCtx.recInSamples || [];
  const takeIn = Math.min(outG711Frame.length, inArr.length);
  const inSlice = takeIn > 0 ? inArr.splice(0, takeIn) : [];

  const mixed = Buffer.allocUnsafe(outG711Frame.length * 2);
  const needTakeoverAudio = Boolean(callCtx.takeoverWs && callCtx.takeoverWs.readyState === WebSocket.OPEN);
  const inOnly = needTakeoverAudio ? Buffer.allocUnsafe(outG711Frame.length * 2) : null;
  for (let i = 0; i < outG711Frame.length; i++) {
    const outS = decodeOut[outG711Frame[i]];
    const inS = i < inSlice.length ? inSlice[i] : 0;
    let sum = inS + outS;
    if (sum > 32767) sum = 32767;
    else if (sum < -32768) sum = -32768;
    mixed.writeInt16LE(sum, i * 2);
    if (inOnly) inOnly.writeInt16LE(inS, i * 2);
  }
  callCtx.recPcmChunks.push(mixed);

  // Stream live audio to any connected Live Call Monitor / Takeover supervisors
  if (callCtx.monitorSockets && callCtx.monitorSockets.size > 0) {
    for (const mws of callCtx.monitorSockets) {
      if (mws.readyState === WebSocket.OPEN) {
        try {
          mws.send(mws === callCtx.takeoverWs && inOnly ? inOnly : mixed);
        } catch {}
      }
    }
  }
}

function encodePcm8kToMp3(pcmBuf) {
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', [
      '-hide_banner',
      '-loglevel', 'error',
      '-f', 's16le',
      '-ar', '8000',
      '-ac', '1',
      '-i', 'pipe:0',
      '-codec:a', 'libmp3lame',
      '-b:a', '24k',
      '-f', 'mp3',
      'pipe:1',
    ]);
    const outChunks = [];
    let errText = '';
    ff.stdout.on('data', (d) => outChunks.push(d));
    ff.stderr.on('data', (d) => { errText += d.toString(); });
    ff.on('error', (err) => reject(err));
    ff.on('close', (code) => {
      if (code === 0 && outChunks.length > 0) {
        resolve(Buffer.concat(outChunks));
      } else {
        reject(new Error(`ffmpeg exited ${code}: ${errText.slice(0, 200)}`));
      }
    });
    ff.stdin.write(pcmBuf);
    ff.stdin.end();
  });
}

async function getBridgeR2Config() {
  const res = await pool.query(
    `SELECT key, value FROM global_settings
     WHERE key IN ('r2_enabled', 'r2_account_id', 'r2_access_key_id', 'r2_secret_access_key', 'r2_bucket_name', 'r2_public_url')`
  );
  const map = new Map();
  for (const row of res.rows) map.set(row.key, row.value);
  const accountId = String(map.get('r2_account_id') || process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = String(map.get('r2_access_key_id') || process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(map.get('r2_secret_access_key') || process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = String(map.get('r2_bucket_name') || process.env.R2_BUCKET_NAME || '').trim();
  const publicUrl = String(map.get('r2_public_url') || process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const enabledRaw = map.get('r2_enabled');
  const enabled = enabledRaw === true || enabledRaw === 'true';
  return {
    enabled: Boolean(enabled && accountId && accessKeyId && secretAccessKey && bucketName),
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicUrl,
  };
}

async function uploadMp3ToR2(cfg, objectKey, mp3Buf) {
  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const cleanKey = objectKey.replace(/^\/+/, '');
  const encodedKey = cleanKey.split('/').map((s) => encodeURIComponent(s)).join('/');
  const canonicalUri = `/${encodeURIComponent(cfg.bucketName)}/${encodedKey}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const payloadHash = crypto.createHash('sha256').update(mp3Buf).digest('hex');

  const canonicalHeaders =
    `content-type:audio/mpeg\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = ['PUT', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n');

  const hmac = (k, d) => crypto.createHmac('sha256', k).update(d, 'utf8').digest();
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
  const authHeader = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${host}${canonicalUri}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'audio/mpeg',
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authHeader,
    },
    body: new Uint8Array(mp3Buf),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`R2 PUT ${res.status}: ${errText.slice(0, 160)}`);
  }
  return `r2://${cleanKey}`;
}

async function processCallRecordingAndInsights(callCtx, dbCallId, durationSec, existingTranscript) {
  const chunks = callCtx.recPcmChunks || [];
  callCtx.recPcmChunks = null;
  callCtx.recInSamples = null;

  let mp3Buf = null;
  let recordingUrl = null;

  if (chunks.length >= 25 && durationSec >= 1) {
    try {
      const pcmBuf = Buffer.concat(chunks);
      mp3Buf = await encodePcm8kToMp3(pcmBuf);
      const r2Cfg = await getBridgeR2Config();
      const userFolder = callCtx.user?.id || 'common';
      const objectKey = `recordings/${userFolder}/${dbCallId}.mp3`;

      if (r2Cfg.enabled) {
        try {
          recordingUrl = await uploadMp3ToR2(r2Cfg, objectKey, mp3Buf);
          console.log(`☁️ [R2 Recording] Uploaded ${objectKey} (${(mp3Buf.length / 1024).toFixed(1)} KB MP3)`);
        } catch (r2Err) {
          console.warn(`⚠️ [R2 Upload Failed -> Local Fallback] Call ${dbCallId}:`, r2Err?.message);
          const localDir = '/opt/ai-call/recordings';
          fs.mkdirSync(localDir, { recursive: true });
          fs.writeFileSync(path.join(localDir, `${dbCallId}.mp3`), mp3Buf);
          recordingUrl = `local://${dbCallId}.mp3`;
          console.log(`💾 [Local Recording Fallback] Saved ${dbCallId}.mp3 (${(mp3Buf.length / 1024).toFixed(1)} KB MP3)`);
        }
      } else {
        const localDir = '/opt/ai-call/recordings';
        fs.mkdirSync(localDir, { recursive: true });
        fs.writeFileSync(path.join(localDir, `${dbCallId}.mp3`), mp3Buf);
        recordingUrl = `local://${dbCallId}.mp3`;
        console.log(`💾 [Local Recording] Saved ${dbCallId}.mp3 (${(mp3Buf.length / 1024).toFixed(1)} KB MP3 — configure R2 in Admin Settings to offload to Cloudflare)`);
      }

      await pool.query('UPDATE calls SET recording_url = $1 WHERE id = $2', [recordingUrl, dbCallId]);
    } catch (recErr) {
      console.warn(`⚠️ [Recording Error] Call ${dbCallId}:`, recErr?.message);
    }
  }

  // Post-call AI Summary, Sentiment, Lead Score (+ Transcript for Human Dialer calls!)
  try {
    const geminiApiKey = callCtx.geminiApiKey || (await getAdminGeminiConfig())?.apiKey;
    if (!geminiApiKey) {
      console.warn(`⚠️ [AI Insights] Skipped for ${dbCallId}: no Gemini API key configured`);
      return;
    }
    if (!existingTranscript && (!mp3Buf || mp3Buf.length > 4 * 1024 * 1024)) return;

    const parts = [];
    if (existingTranscript && existingTranscript.trim().length > 10) {
      parts.push({
        text: `Analyze this phone call transcript and return STRICT JSON with keys: "summary" (2 concise sentences), "sentiment" ("positive" | "neutral" | "negative"), "classification" ("hot" | "warm" | "cold" | "lost" | "completed").\n\nTranscript:\n${existingTranscript.slice(0, 12000)}`,
      });
    } else if (mp3Buf) {
      parts.push({
        inlineData: {
          mimeType: 'audio/mpeg',
          data: mp3Buf.toString('base64'),
        },
      });
      parts.push({
        text: `Listen to this phone call recording and return STRICT JSON with keys: "transcript" (concise speaker-labeled transcript in original language/English), "summary" (2 concise sentences in English), "sentiment" ("positive" | "neutral" | "negative"), "classification" ("hot" | "warm" | "cold" | "lost" | "completed").`,
      });
    }

    const aiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(geminiApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
        }),
      }
    );
    if (!aiRes.ok) {
      const errBody = await aiRes.text().catch(() => '');
      console.warn(`⚠️ [AI Insights HTTP ${aiRes.status}] Call ${dbCallId}:`, errBody.slice(0, 260));
      return;
    }
    const aiData = await aiRes.json();
    const rawJson = aiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJson) return;
    const parsed = JSON.parse(rawJson);

    const summary = typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 1500) : null;
    const sentiment = ['positive', 'neutral', 'negative'].includes(String(parsed.sentiment || '').toLowerCase())
      ? String(parsed.sentiment).toLowerCase()
      : 'neutral';
    const classification = ['hot', 'warm', 'cold', 'lost', 'completed'].includes(String(parsed.classification || '').toLowerCase())
      ? String(parsed.classification).toLowerCase()
      : 'completed';
    const transcriptOut = !existingTranscript && typeof parsed.transcript === 'string' ? parsed.transcript.trim() : null;

    await pool.query(
      `UPDATE calls
       SET ai_summary = COALESCE($1, ai_summary),
           sentiment = COALESCE($2, sentiment),
           classification = COALESCE($3, classification),
           transcript = COALESCE(transcript, $4)
       WHERE id = $5`,
      [summary, sentiment, classification, transcriptOut, dbCallId]
    );
    console.log(`🧠 [AI Insights] Call ${dbCallId}: sentiment=${sentiment}, lead=${classification}`);
  } catch (aiErr) {
    console.warn(`⚠️ [AI Insights Error] Call ${dbCallId}:`, aiErr?.message);
  }

  // Optional Auto Post-Call WhatsApp Follow-Up (uses client's own WhatsApp API credentials)
  try {
    const userId = callCtx.user?.id;
    const rawPhone = callCtx.direction === 'outbound' ? callCtx.dialedNumber : callCtx.callerNumber;
    const cleanPhone = String(rawPhone || '').replace(/[^\d]/g, '');
    if (!userId || !cleanPhone || cleanPhone.length < 7 || durationSec < 1) return;

    const cfgRes = await pool.query(
      `SELECT enabled, base_url, vendor_uid, api_token, from_phone_number_id, auto_followup_enabled,
              followup_template_name, followup_template_language, followup_field_1, followup_field_2
       FROM user_whatsapp_configs
       WHERE user_id = $1 LIMIT 1`,
      [userId]
    );
    const wa = cfgRes.rows?.[0];
    if (!wa || !wa.enabled || !wa.auto_followup_enabled || !wa.vendor_uid || !wa.api_token || !wa.followup_template_name) {
      return;
    }

    let baseUrl = String(wa.base_url || '').trim().replace(/\/+$/, '');
    if (!baseUrl) {
      const defRes = await pool.query(`SELECT value FROM global_settings WHERE key = 'whatsapp_api_base_url' LIMIT 1`);
      const rawDef = defRes.rows?.[0]?.value;
      baseUrl = (rawDef ? String(rawDef).replace(/^"|"$/g, '').trim() : 'https://admin.zefood.in').replace(/\/+$/, '');
    }

    const callRow = await pool.query('SELECT ai_summary FROM calls WHERE id = $1 LIMIT 1', [dbCallId]);
    const aiSummary = String(callRow.rows?.[0]?.ai_summary || '').trim();
    const fillVars = (tpl) =>
      String(tpl || '')
        .replace(/\{name\}/gi, callCtx.contactName || 'Customer')
        .replace(/\{phone\}/gi, rawPhone || cleanPhone)
        .replace(/\{duration\}/gi, `${durationSec}s`)
        .replace(/\{summary\}/gi, aiSummary || 'Thank you for speaking with us.');

    const fromPhoneId = String(wa.from_phone_number_id || '').trim();
    const body = {
      ...(fromPhoneId ? { from_phone_number_id: fromPhoneId } : {}),
      phone_number: cleanPhone,
      template_name: String(wa.followup_template_name).trim(),
      template_language: String(wa.followup_template_language || 'en').trim() || 'en',
    };
    if (wa.followup_field_1) body.field_1 = fillVars(wa.followup_field_1);
    if (wa.followup_field_2) body.field_2 = fillVars(wa.followup_field_2);
    if (callCtx.contactName) body.contact = { first_name: callCtx.contactName };

    const waRes = await fetch(`${baseUrl}/api/${encodeURIComponent(wa.vendor_uid)}/contact/send-template-message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${wa.api_token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const waData = await waRes.json().catch(() => ({}));
    const failed = !waRes.ok || waData?.result === 'failed';
    const wamid = waData?.data?.wamid || waData?.wamid || null;
    const errMsg = failed ? (waData?.message || `HTTP ${waRes.status}`) : null;

    await pool.query(
      `INSERT INTO whatsapp_message_logs (
        id, user_id, call_id, phone_number, message_type, template_name,
        message_preview, status, external_wamid, error_message, source
      ) VALUES ($1, $2, $3, $4, 'template', $5, $6, $7, $8, $9, 'auto_followup')`,
      [
        crypto.randomUUID(),
        userId,
        dbCallId,
        cleanPhone,
        body.template_name,
        `Auto Follow-up: ${body.template_name}${body.field_1 ? ` (${body.field_1})` : ''}`.slice(0, 240),
        failed ? 'failed' : 'sent',
        wamid,
        errMsg,
      ]
    ).catch(() => {});

    if (failed) {
      console.warn(`⚠️ [WhatsApp Auto Follow-up] Failed for ${cleanPhone}:`, errMsg);
    } else {
      console.log(`💬 [WhatsApp Auto Follow-up] Sent template "${body.template_name}" to ${cleanPhone}`);
    }
  } catch (waErr) {
    console.warn(`⚠️ [WhatsApp Auto Follow-up Error] Call ${dbCallId}:`, waErr?.message);
  }
}

// ─── SIP Parser & Formatter ──────────────────────────────────────────────────
function parseSipMessage(raw) {
  const sepIdx = raw.indexOf('\r\n\r\n');
  const headerPart = sepIdx >= 0 ? raw.slice(0, sepIdx) : raw;
  const body = sepIdx >= 0 ? raw.slice(sepIdx + 4) : '';
  const lines = headerPart.split('\r\n');
  const firstLine = lines[0] || '';

  const isResponse = firstLine.startsWith('SIP/2.0 ');
  let method = '';
  let requestUri = '';
  let statusCode = 0;
  let reasonPhrase = '';

  if (isResponse) {
    const parts = firstLine.split(' ');
    statusCode = parseInt(parts[1], 10) || 0;
    reasonPhrase = parts.slice(2).join(' ');
  } else {
    const parts = firstLine.split(' ');
    method = (parts[0] || '').toUpperCase();
    requestUri = parts[1] || '';
  }

  const headers = {};
  const viaList = [];
  const recordRoutes = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    if (name === 'via' || name === 'v') viaList.push(val);
    else if (name === 'record-route') recordRoutes.push(val);
    else headers[name] = val;
  }

  const getH = (full, short) => headers[full] || (short ? headers[short] : undefined) || '';

  return {
    isResponse,
    method,
    requestUri,
    statusCode,
    reasonPhrase,
    headers,
    viaList,
    recordRoutes,
    from: getH('from', 'f'),
    to: getH('to', 't'),
    callId: getH('call-id', 'i'),
    cseq: getH('cseq'),
    contact: getH('contact', 'm'),
    wwwAuth: getH('www-authenticate'),
    proxyAuth: getH('proxy-authenticate'),
    body,
  };
}

function extractSipUser(headerOrUri) {
  if (!headerOrUri) return '';
  const match = headerOrUri.match(/sips?:([^@;>\s]+)@/i);
  return match && match[1] ? match[1].trim() : '';
}

function extractUriFromAngle(headerVal) {
  if (!headerVal) return '';
  const m = headerVal.match(/<([^>]+)>/);
  return m ? m[1].trim() : headerVal.split(';')[0].trim();
}

function normalizeDigits(str) {
  return (str || '').replace(/\D/g, '');
}

function ensureToTag(toHeader, tag) {
  if (/;tag=/i.test(toHeader)) return toHeader;
  return `${toHeader};tag=${tag}`;
}

function buildSipResponse(req, statusCode, reasonText, extraHeaders = [], body = '') {
  const lines = [`SIP/2.0 ${statusCode} ${reasonText}`];
  for (const v of req.viaList) lines.push(`Via: ${v}`);
  for (const rr of req.recordRoutes) lines.push(`Record-Route: ${rr}`);
  lines.push(`From: ${req.from}`);
  const toVal = statusCode >= 180 ? ensureToTag(req.to, req._localTag || crypto.randomBytes(6).toString('hex')) : req.to;
  lines.push(`To: ${toVal}`);
  lines.push(`Call-ID: ${req.callId}`);
  lines.push(`CSeq: ${req.cseq}`);
  lines.push('User-Agent: Gemini-SIP-Bridge/1.0');
  for (const h of extraHeaders) lines.push(h);
  const bodyBuf = Buffer.from(body, 'utf8');
  lines.push(`Content-Length: ${bodyBuf.length}`);
  return Buffer.concat([Buffer.from(lines.join('\r\n') + '\r\n\r\n', 'utf8'), bodyBuf]);
}

function parseSdp(sdp) {
  let remoteIp = null;
  let remotePort = 0;
  let codecs = [];
  for (const line of sdp.split(/\r?\n/)) {
    if (line.startsWith('c=IN IP4 ')) {
      remoteIp = line.slice('c=IN IP4 '.length).trim().split('/')[0];
    } else if (line.startsWith('m=audio ')) {
      const parts = line.trim().split(/\s+/);
      remotePort = parseInt(parts[1], 10) || 0;
      codecs = parts.slice(3).map(x => parseInt(x, 10)).filter(n => !isNaN(n));
    }
  }
  const chosenCodec = codecs.includes(0) ? 0 : (codecs.includes(8) ? 8 : 0);
  return { remoteIp, remotePort, codecs, chosenCodec };
}

function buildSdp(localIp, localRtpPort, codec = null) {
  const sessionId = Math.floor(Date.now() / 1000);
  if (codec === null) {
    // Offer both PCMU (0) and PCMA (8) for outbound calls
    return [
      'v=0',
      `o=gemini-sip ${sessionId} ${sessionId} IN IP4 ${localIp}`,
      's=Gemini AI Voice Call',
      `c=IN IP4 ${localIp}`,
      't=0 0',
      `m=audio ${localRtpPort} RTP/AVP 0 8 101`,
      'a=rtpmap:0 PCMU/8000',
      'a=rtpmap:8 PCMA/8000',
      'a=rtpmap:101 telephone-event/8000',
      'a=fmtp:101 0-16',
      'a=ptime:20',
      'a=sendrecv',
      '',
    ].join('\r\n');
  }
  const rtpmap = codec === 8 ? 'a=rtpmap:8 PCMA/8000' : 'a=rtpmap:0 PCMU/8000';
  return [
    'v=0',
    `o=gemini-sip ${sessionId} ${sessionId} IN IP4 ${localIp}`,
    's=Gemini AI Voice Call',
    `c=IN IP4 ${localIp}`,
    't=0 0',
    `m=audio ${localRtpPort} RTP/AVP ${codec} 101`,
    rtpmap,
    'a=rtpmap:101 telephone-event/8000',
    'a=fmtp:101 0-16',
    'a=ptime:20',
    'a=sendrecv',
    '',
  ].join('\r\n');
}

// ─── MD5 Digest Auth (RFC 2617) ──────────────────────────────────────────────
function md5(str) {
  return crypto.createHash('md5').update(str).digest('hex');
}

function parseAuthChallenge(header) {
  const params = {};
  const regex = /(\w+)=(?:"([^"]*)"|([^,\s]*))/g;
  let m;
  while ((m = regex.exec(header)) !== null) {
    params[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : m[3];
  }
  return params;
}

function buildDigestHeader(challengeHeader, username, password, method, uri) {
  const p = parseAuthChallenge(challengeHeader);
  const realm = p.realm || '';
  const nonce = p.nonce || '';
  const qop = p.qop ? p.qop.split(',')[0].trim() : '';
  const opaque = p.opaque;

  const ha1 = md5(`${username}:${realm}:${password}`);
  const ha2 = md5(`${method}:${uri}`);
  let response;
  let extra = '';

  if (qop === 'auth') {
    const nc = '00000001';
    const cnonce = crypto.randomBytes(8).toString('hex');
    response = md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`);
    extra = `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
  } else {
    response = md5(`${ha1}:${nonce}:${ha2}`);
  }

  const opaquePart = opaque ? `, opaque="${opaque}"` : '';
  return `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}", algorithm=MD5${extra}${opaquePart}`;
}

// ─── Port Allocator for RTP ─────────────────────────────────────────────────
let nextRtpPort = RTP_MIN_PORT;
function allocateRtpSocket() {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const tryBind = () => {
      if (attempts++ > 100) return reject(new Error('No free RTP UDP ports available'));
      const port = nextRtpPort;
      nextRtpPort += 2;
      if (nextRtpPort >= RTP_MAX_PORT) nextRtpPort = RTP_MIN_PORT;

      const sock = dgram.createSocket('udp4');
      sock.once('error', () => {
        try { sock.close(); } catch {}
        tryBind();
      });
      sock.bind(port, '0.0.0.0', () => {
        sock.removeAllListeners('error');
        resolve({ sock, port });
      });
    };
    tryBind();
  });
}

// ─── DB Helpers ─────────────────────────────────────────────────────────────
async function getAdminGeminiConfig() {
  const res = await pool.query(
    `SELECT key, value FROM global_settings
     WHERE key IN (
       'gemini_api_key', 'default_gemini_model', 'gemini_per_minute_rate',
       'low_audio_rate', 'low_stt_provider', 'low_stt_model', 'low_stt_api_key',
       'low_llm_provider', 'low_llm_model', 'low_llm_api_key',
       'low_tts_provider', 'low_tts_model', 'low_tts_api_key',
       'gemini_standard_model', 'gemini_standard_rate',
       'gemini_hd_model', 'gemini_hd_rate',
       'human_dialer_rate', 'ivr_broadcast_rate'
     )`
  );
  const cfg = {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: 'gemini-3.1-flash-live-preview',
    ratePerMinute: 1.5,
    lowRate: 1.0,
    lowSttProvider: 'gemini',
    lowSttModel: 'gemini-3.5-flash-lite',
    lowSttApiKey: '',
    lowLlmProvider: 'gemini',
    lowLlmModel: 'gemini-3.5-flash-lite',
    lowLlmApiKey: '',
    lowTtsProvider: 'gemini',
    lowTtsModel: 'gemini-3.8-flash-lite-tts',
    lowTtsApiKey: '',
    standardModel: 'gemini-3.1-flash-live-preview',
    standardRate: 1.5,
    hdModel: 'gemini-3.8-live',
    hdRate: 2.0,
    humanDialerRate: 1.0,
    ivrBroadcastRate: 1.0,
  };
  for (const r of res.rows) {
    const val = typeof r.value === 'string' ? r.value.replace(/^"|"$/g, '').trim() : r.value;
    if (r.key === 'gemini_api_key' && val) cfg.apiKey = String(val);
    if (r.key === 'default_gemini_model' && val) cfg.model = String(val);
    if (r.key === 'gemini_per_minute_rate' && val) {
      const parsed = parseFloat(String(val));
      if (!isNaN(parsed) && parsed > 0) cfg.ratePerMinute = parsed;
    }
    if (r.key === 'low_audio_rate' && val !== null && val !== undefined) {
      const parsed = parseFloat(String(val));
      if (!isNaN(parsed) && parsed > 0) cfg.lowRate = parsed;
    }
    if (r.key === 'low_stt_provider' && val) cfg.lowSttProvider = String(val).toLowerCase();
    if (r.key === 'low_stt_model' && val) cfg.lowSttModel = String(val);
    if (r.key === 'low_stt_api_key' && val) cfg.lowSttApiKey = String(val);
    if (r.key === 'low_llm_provider' && val) cfg.lowLlmProvider = String(val).toLowerCase();
    if (r.key === 'low_llm_model' && val) cfg.lowLlmModel = String(val);
    if (r.key === 'low_llm_api_key' && val) cfg.lowLlmApiKey = String(val);
    if (r.key === 'low_tts_provider' && val) cfg.lowTtsProvider = String(val).toLowerCase();
    if (r.key === 'low_tts_model' && val) cfg.lowTtsModel = String(val);
    if (r.key === 'low_tts_api_key' && val) cfg.lowTtsApiKey = String(val);
    if (r.key === 'gemini_standard_model' && val) cfg.standardModel = String(val);
    if (r.key === 'gemini_standard_rate' && val !== null && val !== undefined) {
      const parsed = parseFloat(String(val));
      if (!isNaN(parsed) && parsed > 0) cfg.standardRate = parsed;
    }
    if (r.key === 'gemini_hd_model' && val) cfg.hdModel = String(val);
    if (r.key === 'gemini_hd_rate' && val !== null && val !== undefined) {
      const parsed = parseFloat(String(val));
      if (!isNaN(parsed) && parsed > 0) cfg.hdRate = parsed;
    }
    if (r.key === 'human_dialer_rate' && val !== null && val !== undefined) {
      const parsed = parseFloat(String(val));
      if (!isNaN(parsed) && parsed > 0) cfg.humanDialerRate = parsed;
    }
    if (r.key === 'ivr_broadcast_rate' && val !== null && val !== undefined) {
      const parsed = parseFloat(String(val));
      if (!isNaN(parsed) && parsed > 0) cfg.ivrBroadcastRate = parsed;
    }
  }
  return cfg;
}

/**
 * Determine the exact Voice AI engine & credit rate per minute for an agent:
 * - Low Cost (Admin-configured STT + LLM + TTS pipeline): 1 credit / min
 * - Standard / Mid Audio (Gemini 2.5 Native Audio): 1.5 credits / min
 * - High Audio / HD Accuracy (Gemini 3.8 Live Audio): 2 credits / min
 */
function resolveAgentAudioTier(agentRow, geminiCfg) {
  const raw = String(agentRow?.llm_model || '').trim().toLowerCase();
  const isLow =
    raw === 'low' ||
    raw === 'economy' ||
    raw === 'low_cost' ||
    raw === 'low-cost-pipeline' ||
    raw.includes('low-cost');

  if (isLow) {
    return {
      tier: 'low',
      tierLabel: 'Low Cost Audio',
      model: 'low-cost-pipeline',
      ratePerMinute: geminiCfg.lowRate,
      lowConfig: {
        sttProvider: geminiCfg.lowSttProvider,
        sttModel: geminiCfg.lowSttModel,
        sttApiKey: geminiCfg.lowSttApiKey || geminiCfg.apiKey,
        llmProvider: geminiCfg.lowLlmProvider,
        llmModel: geminiCfg.lowLlmModel,
        llmApiKey: geminiCfg.lowLlmApiKey || geminiCfg.apiKey,
        ttsProvider: geminiCfg.lowTtsProvider,
        ttsModel: geminiCfg.lowTtsModel,
        ttsApiKey: geminiCfg.lowTtsApiKey || geminiCfg.apiKey,
      },
    };
  }

  const isHd =
    raw === 'hd' ||
    raw === 'high' ||
    raw === 'high_audio' ||
    raw === geminiCfg.hdModel.toLowerCase() ||
    raw.includes('3.8') ||
    raw.includes('3.1-flash-live');

  if (isHd) {
    return {
      tier: 'hd',
      tierLabel: 'High Audio (HD)',
      model: geminiCfg.hdModel,
      ratePerMinute: geminiCfg.hdRate,
      lowConfig: null,
    };
  }
  return {
    tier: 'standard',
    tierLabel: 'Standard Audio',
    model: geminiCfg.standardModel,
    ratePerMinute: geminiCfg.standardRate,
    lowConfig: null,
  };
}

// ─── Developer API Helpers: SSRF Check, Template Vars, Custom Tools, Webhooks ─
function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' || host === '0.0.0.0' || host === '::1' || host === '[::1]' ||
      host.endsWith('.local') || host.endsWith('.internal') ||
      /^127\./.test(host) || /^10\./.test(host) || /^169\.254\./.test(host) ||
      /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) return false;
    return true;
  } catch {
    return false;
  }
}

function applyTemplateVariables(text, contactName, variables) {
  if (!text) return '';
  let out = String(text);
  if (contactName) {
    out = out.replace(/\{\{\s*(first_name|name|contact_name)\s*\}\}/gi, String(contactName));
  }
  if (variables && typeof variables === 'object') {
    for (const [k, v] of Object.entries(variables)) {
      if (v === undefined || v === null) continue;
      const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`\\{\\{\\s*${escaped}\\s*\\}\\}`, 'gi'), String(v));
    }
  }
  return out;
}

async function loadCustomWebhookTools(userId, agentId) {
  if (!userId) return [];
  try {
    const res = await pool.query(
      `SELECT id, name, description, method, url, headers, parameters
       FROM agent_webhook_tools
       WHERE user_id = $1 AND is_active = true AND (agent_id IS NULL OR agent_id = $2)
       ORDER BY created_at ASC`,
      [userId, agentId || '']
    );
    return res.rows || [];
  } catch (err) {
    console.warn('⚠️ [Custom Tools] Load warning:', err?.message);
    return [];
  }
}

function dispatchDeveloperWebhooks(userId, eventName, data, extraWebhookUrl = null) {
  setImmediate(async () => {
    try {
      const targets = [];
      if (userId) {
        const res = await pool.query(
          `SELECT id, url, secret, events FROM developer_webhooks
           WHERE user_id = $1 AND is_active = true`,
          [userId]
        );
        for (const row of res.rows) {
          if (Array.isArray(row.events) && row.events.length > 0 && !row.events.includes(eventName)) continue;
          targets.push({ id: row.id, url: row.url, secret: row.secret || '' });
        }
      }
      if (extraWebhookUrl && isSafeExternalUrl(extraWebhookUrl)) {
        if (!targets.some((t) => t.url === extraWebhookUrl)) {
          targets.push({ id: null, url: extraWebhookUrl, secret: '' });
        }
      }
      if (targets.length === 0) return;

      const timestamp = Math.floor(Date.now() / 1000).toString();
      const bodyObj = {
        id: `evt_${crypto.randomBytes(10).toString('hex')}`,
        event: eventName,
        timestamp: new Date().toISOString(),
        data,
      };
      const bodyStr = JSON.stringify(bodyObj);

      await Promise.all(
        targets.map(async (t) => {
          if (!isSafeExternalUrl(t.url)) return;
          const sig = crypto
            .createHmac('sha256', t.secret || 'unsigned')
            .update(`${timestamp}.${bodyStr}`)
            .digest('hex');
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 8000);
          try {
            const resp = await fetch(t.url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'User-Agent': 'CallEsego-Webhooks/1.0',
                'X-Webhook-Event': eventName,
                'X-Webhook-Timestamp': timestamp,
                'X-Webhook-Signature': `sha256=${sig}`,
              },
              body: bodyStr,
              signal: ctrl.signal,
            });
            if (t.id) {
              pool.query(
                'UPDATE developer_webhooks SET last_status_code = $1, last_error = $2, last_triggered_at = NOW() WHERE id = $3',
                [resp.status, resp.ok ? null : `HTTP ${resp.status}`, t.id]
              ).catch(() => {});
            }
          } catch (err) {
            if (t.id) {
              pool.query(
                'UPDATE developer_webhooks SET last_status_code = NULL, last_error = $1, last_triggered_at = NOW() WHERE id = $2',
                [err?.name === 'AbortError' ? 'Timeout (8s)' : (err?.message || 'Error'), t.id]
              ).catch(() => {});
            }
          } finally {
            clearTimeout(timer);
          }
        })
      );
    } catch (err) {
      console.warn('⚠️ [Developer Webhook] Dispatch error:', err?.message);
    }
  });
}

// ─── In-Memory Inbound DID & Gateway Allowlist (Blocks SIP Scanner Bots!) ───
let allowedDidCache = {
  fullDigits: new Set(),
  last10Digits: new Set(),
  gatewayUsernames: new Set(),
  loadedAt: 0,
};
let blockedScannerCount = 0;

async function refreshAllowedInboundCache() {
  try {
    const [numsRes, gwsRes] = await Promise.all([
      pool.query('SELECT phone_number FROM user_sip_phone_numbers WHERE is_active = true'),
      pool.query('SELECT username FROM user_sip_gateways WHERE is_active = true'),
    ]);
    const fullDigits = new Set();
    const last10Digits = new Set();
    const gatewayUsernames = new Set();

    for (const r of numsRes.rows) {
      const d = normalizeDigits(r.phone_number);
      if (d.length >= 7) {
        fullDigits.add(d);
        if (d.length >= 10) last10Digits.add(d.slice(-10));
      }
    }
    for (const g of gwsRes.rows) {
      const u = String(g.username || '').trim().toLowerCase();
      if (u.length >= 3) gatewayUsernames.add(u);
    }

    allowedDidCache = { fullDigits, last10Digits, gatewayUsernames, loadedAt: Date.now() };
  } catch (err) {
    console.warn('⚠️ [SIP Allowlist] Cache refresh warning:', err?.message);
  }
}

function isAllowedInboundTarget(reqUriUser, toUser) {
  if (allowedDidCache.loadedAt === 0) return true; // allow until first cache load completes
  const candidates = [reqUriUser, toUser].filter(Boolean);
  for (const raw of candidates) {
    const lower = String(raw).trim().toLowerCase();
    if (allowedDidCache.gatewayUsernames.has(lower)) return true;
    const d = normalizeDigits(raw);
    if (d.length >= 7) {
      if (allowedDidCache.fullDigits.has(d)) return true;
      if (d.length >= 10 && allowedDidCache.last10Digits.has(d.slice(-10))) return true;
    }
  }
  return false;
}

async function resolveInboundRoute(reqUriUser, toUser = '') {
  const candidates = [toUser, reqUriUser].filter(Boolean);
  const numRes = await pool.query('SELECT * FROM user_sip_phone_numbers WHERE is_active = true');
  let matchedNum = null;

  // 1. Exact DID phone number match (full digits or last 10 digits)
  for (const raw of candidates) {
    const digits = normalizeDigits(raw);
    const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
    if (digits.length < 7) continue;
    for (const row of numRes.rows) {
      const rowDigits = normalizeDigits(row.phone_number);
      const rowLast10 = rowDigits.length >= 10 ? rowDigits.slice(-10) : rowDigits;
      if (rowDigits === digits || (last10.length >= 10 && rowLast10 === last10)) {
        matchedNum = row;
        break;
      }
    }
    if (matchedNum) break;
  }

  // 2. If TryVox addressed our registered SIP gateway username (e.g. somnath8001), match that gateway's number
  if (!matchedNum) {
    const lowerCandidates = candidates.map((c) => String(c).trim().toLowerCase()).filter(Boolean);
    if (lowerCandidates.length > 0) {
      const gwRes = await pool.query(
        'SELECT id, user_id FROM user_sip_gateways WHERE LOWER(username) = ANY($1::text[]) AND is_active = true LIMIT 1',
        [lowerCandidates]
      );
      if (gwRes.rows[0]) {
        const gwId = gwRes.rows[0].id;
        const gwUserId = gwRes.rows[0].user_id;
        matchedNum =
          numRes.rows.find((r) => r.gateway_id === gwId) ||
          numRes.rows.find((r) => r.user_id === gwUserId) ||
          null;
      }
    }
  }

  // NEVER catch-all unknown numbers — prevents internet SIP toll-fraud scanners from opening Gemini sessions!
  if (!matchedNum) return null;

  const userRes = await pool.query('SELECT id, email, role, credits FROM users WHERE id = $1 LIMIT 1', [matchedNum.user_id]);
  const user = userRes.rows[0] || null;

  let agent = null;
  if (matchedNum.agent_id) {
    const agRes = await pool.query('SELECT * FROM agents WHERE id = $1 LIMIT 1', [matchedNum.agent_id]);
    agent = agRes.rows[0] || null;
  }
  if (!agent && user) {
    const agRes = await pool.query('SELECT * FROM agents WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [user.id]);
    agent = agRes.rows[0] || null;
  }

  return { phoneRow: matchedNum, user, agent };
}

async function finalizeCallInDb(callCtx) {
  if (callCtx.finalized || callCtx.isTransferLeg) return;
  callCtx.finalized = true;

  const endedAt = new Date();
  const baseStart = callCtx.answeredAt || callCtx.startedAt;
  const durationSec = callCtx.answeredAt
    ? Math.max(0, Math.round((endedAt.getTime() - baseStart.getTime()) / 1000))
    : 0;

  // Stop AI minute billing at the moment the call was transferred to a human (if transferred)
  const aiEndTime = callCtx.aiEndedAt && callCtx.aiEndedAt < endedAt ? callCtx.aiEndedAt : endedAt;
  const aiDurationSec = callCtx.answeredAt
    ? Math.max(0, Math.round((aiEndTime.getTime() - baseStart.getTime()) / 1000))
    : 0;

  const ratePerMinute = Number(callCtx.ratePerMinute) > 0 ? Number(callCtx.ratePerMinute) : 1;
  // Billing rule (Admin-controlled rates from global_settings):
  // - Human Dialer & IVR Broadcast calls: bill full connected call duration (>= 1s => ceil(durationSec/60) * rate)
  // - AI calls: bill AI duration ceil(aiDurationSec / 60) * ratePerMinute (Low / Standard / HD).
  const billableSec = (callCtx.isHumanDialer || callCtx.isIvrCall) ? durationSec : aiDurationSec;
  const billedMinutes = billableSec >= 1 ? Math.ceil(billableSec / 60) : 0;
  const creditsUsed = callCtx.user?.role === 'admin'
    ? 0
    : Number((billedMinutes * ratePerMinute).toFixed(2));

  const transcriptText = callCtx.transcriptLines.join('\n') || null;
  const finalStatus = callCtx.finalStatus || (callCtx.answeredAt ? 'completed' : 'failed');
  const dbCallId = callCtx.dbCallId || crypto.randomUUID();
  const targetPhone = callCtx.direction === 'outbound' ? callCtx.dialedNumber : callCtx.callerNumber;

  try {
    await pool.query(
      `INSERT INTO calls (
        id, user_id, agent_id, incoming_agent_id, phone_number, from_number, to_number,
        status, call_direction, duration, transcript, started_at, ended_at,
        was_transferred, transferred_to, transferred_at,
        engine_type, credits_used, metadata, employee_id
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13,
        $14, $15, $16,
        'gemini-sip', $17, $18::jsonb, $19
      )`,
      [
        dbCallId,
        callCtx.user?.id || null,
        callCtx.agent?.id || null,
        null, // incoming_agent_id references deprecated legacy incoming_agents table; agent_id holds the real agent ID
        targetPhone,
        callCtx.callerNumber || null,
        callCtx.dialedNumber || null,
        finalStatus,
        callCtx.direction,
        durationSec,
        transcriptText,
        callCtx.startedAt,
        endedAt,
        Boolean(callCtx.transferredTo),
        callCtx.transferredTo || null,
        callCtx.aiEndedAt || null,
        creditsUsed,
        JSON.stringify({
          sipCallId: callCtx.callId,
          geminiModel: callCtx.geminiModel,
          audioTier: callCtx.audioTier || 'standard',
          audioTierLabel: callCtx.audioTierLabel || 'Standard Audio',
          ratePerMinute,
          aiDurationSec,
          billedMinutes,
          geminiVoice: callCtx.voiceName,
          provider: 'tryvox-sip',
          endReason: callCtx.endReason || 'ended',
          contactName: callCtx.contactName || null,
          employeeId: callCtx.employeeId || null,
          employeeName: callCtx.employeeName || null,
          variables: callCtx.variables || null,
          rtpInPackets: callCtx.rtpInPackets || 0,
          geminiAudioOutBytes: callCtx.geminiAudioOutBytes || 0,
          transferredTo: callCtx.transferredTo || null,
          bookedAppointments: callCtx.bookedAppointmentIds || [],
        }),
        callCtx.employeeId || null,
      ]
    );

    if (callCtx.bookedAppointmentIds && callCtx.bookedAppointmentIds.length > 0) {
      await pool.query(
        'UPDATE appointments SET call_id = $1 WHERE id = ANY($2::varchar[])',
        [dbCallId, callCtx.bookedAppointmentIds]
      ).catch(() => {});
    }

    if (creditsUsed > 0 && callCtx.user?.id) {
      await pool.query(
        'UPDATE users SET credits = GREATEST(0, ROUND((COALESCE(credits, 0) - $1)::numeric, 2)::double precision) WHERE id = $2',
        [creditsUsed, callCtx.user.id]
      );

      // Record exact usage transaction in wallet ledger so customer sees every deduction in Billing History
      const dirLabel = callCtx.direction === 'inbound' ? 'Inbound' : 'Outbound';
      const callKind = callCtx.isIvrCall ? 'IVR Broadcast' : (callCtx.isHumanDialer ? 'Human Call' : 'AI Call');
      const tierTag = `${callCtx.audioTierLabel || (callCtx.isIvrCall ? 'IVR Broadcast' : callCtx.isHumanDialer ? 'Human Dialer' : 'Standard Audio')} ${ratePerMinute}x`;
      const txDesc = `${dirLabel} ${callKind} ${targetPhone || ''} (${billedMinutes} min • ${tierTag})`.trim();
      await pool.query(
        `INSERT INTO credit_transactions (id, user_id, type, amount, description, reference, created_at)
         VALUES ($1, $2, 'usage', $3, $4, $5, NOW())
         ON CONFLICT DO NOTHING`,
        [
          crypto.randomUUID(),
          callCtx.user.id,
          -creditsUsed,
          txDesc,
          `call:${dbCallId}`,
        ]
      ).catch((txErr) => {
        console.warn('⚠️ [Billing Ledger] Failed to insert credit_transactions row:', txErr.message);
      });

      console.log(`💳 [Billing] Deducted ${creditsUsed} min(s) from ${callCtx.user.email} (${aiDurationSec}s AI / ${durationSec}s total • ${tierTag})`);
    }

    // Update IVR campaign call result + Smart Auto-Retry / DND Opt-Out
    if (callCtx.isIvrCall && callCtx.campaignCallId) {
      let effectiveStatus = callCtx.amdDetected ? 'voicemail' : finalStatus;
      let retryScheduled = false;

      if (
        callCtx.campaignId &&
        ['no-answer', 'busy', 'failed', 'voicemail'].includes(effectiveStatus)
      ) {
        try {
          const campMeta = await pool.query(
            `SELECT c.max_retries, c.retry_delay_minutes, cc.retry_count
             FROM ivr_campaigns c
             JOIN ivr_campaign_calls cc ON cc.campaign_id = c.id
             WHERE c.id = $1 AND cc.id = $2
             LIMIT 1`,
            [callCtx.campaignId, callCtx.campaignCallId]
          );
          const row = campMeta.rows[0];
          const maxR = Number(row?.max_retries) || 0;
          const curR = Number(row?.retry_count) || 0;
          const delayMin = Math.max(1, Number(row?.retry_delay_minutes) || 15);
          if (curR < maxR) {
            retryScheduled = true;
            await pool.query(
              `UPDATE ivr_campaign_calls
               SET status = 'retry_pending',
                   retry_count = retry_count + 1,
                   next_retry_at = NOW() + ($1 || ' minutes')::interval,
                   amd_result = COALESCE($2, amd_result),
                   duration_sec = duration_sec + $3,
                   credits_used = credits_used + $4,
                   call_id = $5,
                   updated_at = NOW()
               WHERE id = $6`,
              [
                String(delayMin),
                callCtx.amdDetected ? 'voicemail_or_unreachable' : null,
                durationSec,
                creditsUsed,
                dbCallId,
                callCtx.campaignCallId,
              ]
            );
            console.log(`🔁 [Smart Retry] Scheduled retry #${curR + 1}/${maxR} for ${callCtx.dialedNumber} in ${delayMin} min(s)`);
          }
        } catch (reErr) {
          console.warn('⚠️ [Smart Retry Err]:', reErr.message);
        }
      }

      if (!retryScheduled) {
        await pool.query(
          `UPDATE ivr_campaign_calls
           SET status = $1,
               dtmf_pressed = COALESCE($2, dtmf_pressed),
               action_taken = COALESCE($3, action_taken),
               amd_result = COALESCE($4, amd_result),
               duration_sec = duration_sec + $5,
               credits_used = credits_used + $6,
               call_id = $7,
               updated_at = NOW()
           WHERE id = $8`,
          [
            effectiveStatus,
            callCtx.dtmfPressed || null,
            callCtx.ivrActionTaken || null,
            callCtx.amdDetected ? 'voicemail_or_unreachable' : null,
            durationSec,
            creditsUsed,
            dbCallId,
            callCtx.campaignCallId,
          ]
        ).catch((e) => console.error('❌ [IVR Call Update Err]:', e.message));
      }

      // Auto-add to DND blocklist if caller opted out (e.g. pressed 9)
      if (callCtx.ivrActionTaken === 'opt_out' && callCtx.user?.id && callCtx.dialedNumber) {
        pool.query(
          `INSERT INTO dnd_blocklist (id, user_id, phone_number, reason, created_at)
           VALUES ($1, $2, $3, 'IVR Opt-Out (Pressed ' || COALESCE($4, '9') || ')', NOW())
           ON CONFLICT (user_id, phone_number) DO NOTHING`,
          [crypto.randomUUID(), callCtx.user.id, callCtx.dialedNumber, callCtx.dtmfPressed || '9']
        ).catch(() => {});
      }

      if (callCtx.campaignId) {
        await pool.query(
          `UPDATE ivr_campaigns
           SET completed_contacts = (
             SELECT COUNT(*)::int FROM ivr_campaign_calls
             WHERE campaign_id = $1 AND status IN ('completed','failed','no-answer','busy','voicemail','dnd_skipped')
           )
           WHERE id = $1`,
          [callCtx.campaignId]
        ).catch(() => {});
      }
    }

    // Dispatch signed post-call developer webhooks
    const webhookEvent = finalStatus === 'completed' ? 'call.completed' : 'call.failed';
    dispatchDeveloperWebhooks(
      callCtx.user?.id,
      webhookEvent,
      {
        callId: dbCallId,
        sipCallId: callCtx.callId,
        agentId: callCtx.agent?.id || null,
        agentName: callCtx.agent?.name || null,
        direction: callCtx.direction,
        from: callCtx.callerNumber || null,
        to: callCtx.dialedNumber || null,
        contactName: callCtx.contactName || null,
        status: finalStatus,
        endReason: callCtx.endReason || 'ended',
        durationSeconds: durationSec,
        aiDurationSeconds: aiDurationSec,
        minutesDeducted: creditsUsed,
        audioTier: callCtx.audioTier || 'standard',
        ratePerMinute,
        wasTransferred: Boolean(callCtx.transferredTo),
        transferredTo: callCtx.transferredTo || null,
        bookedAppointments: callCtx.bookedAppointmentIds || [],
        variables: callCtx.variables || null,
        transcript: transcriptText,
        startedAt: callCtx.startedAt,
        answeredAt: callCtx.answeredAt,
        endedAt,
      },
      callCtx.webhookUrl || null
    );

    console.log(`📝 [Call Logged] [${callCtx.direction.toUpperCase()}] ${callCtx.callerNumber} -> ${callCtx.dialedNumber} | ${finalStatus} | ${durationSec}s (AI: ${aiDurationSec}s) | Mins Deducted: ${creditsUsed}`);

    // Encode dual-track MP3 -> upload to Cloudflare R2 -> generate AI Summary & Lead Score (non-blocking)
    processCallRecordingAndInsights(callCtx, dbCallId, durationSec, transcriptText).catch(() => {});
  } catch (err) {
    console.error('❌ [Call Log DB Error]:', err.message);
  }
}

// ─── Shared Gemini Live + RTP Audio Bridge Starter ──────────────────────────
const activeCalls = new Map(); // callId -> callCtx

function hangupSipLeg(ctx) {
  if (!ctx) return;
  try {
    if (ctx.direction === 'outbound') {
      if (ctx.answeredAt) sendOutboundBye(ctx);
      else sendOutboundCancel(ctx);
    } else if (ctx.direction === 'inbound' && ctx.answeredAt) {
      sendInboundBye(ctx);
    }
  } catch {}
}

function cleanupCall(callId, reason = 'ended', statusOverride = null) {
  const ctx = activeCalls.get(callId);
  if (!ctx) return;
  activeCalls.delete(callId);
  ctx.endReason = reason;
  if (statusOverride) ctx.finalStatus = statusOverride;
  console.log(`📴 [SIP Call End] [${ctx.direction.toUpperCase()}${ctx.isTransferLeg ? ':TRANSFER' : ''}] Call-ID=${callId} (${reason})`);

  if (ctx.ringTimeoutTimer) clearTimeout(ctx.ringTimeoutTimer);
  if (ctx.pacerTimer) clearInterval(ctx.pacerTimer);
  if (ctx.maxDurationTimer) clearTimeout(ctx.maxDurationTimer);
  if (ctx.endCallTimer) clearTimeout(ctx.endCallTimer);
  if (ctx.ws) {
    try { ctx.ws.close(); } catch {}
    ctx.ws = null;
  }
  if (ctx.humanWs) {
    try {
      if (ctx.humanWs.readyState === WebSocket.OPEN) {
        ctx.humanWs.send(JSON.stringify({
          type: 'status',
          status: 'ended',
          reason,
          finalStatus: ctx.finalStatus || (ctx.answeredAt ? 'completed' : 'failed'),
        }));
      }
      ctx.humanWs.close();
    } catch {}
    ctx.humanWs = null;
  }
  if (ctx.monitorSockets && ctx.monitorSockets.size > 0) {
    for (const mws of ctx.monitorSockets) {
      try {
        if (mws.readyState === WebSocket.OPEN) {
          mws.send(JSON.stringify({ type: 'status', status: 'ended', reason }));
        }
        mws.close();
      } catch {}
    }
    ctx.monitorSockets.clear();
    ctx.takeoverWs = null;
  }
  if (ctx.rtpSock) {
    try { ctx.rtpSock.close(); } catch {}
    ctx.rtpSock = null;
  }

  // If paired with a transfer leg, hang up the peer leg too
  if (ctx.peerCallId && activeCalls.has(ctx.peerCallId)) {
    const peer = activeCalls.get(ctx.peerCallId);
    peer.peerCallId = null;
    hangupSipLeg(peer);
    cleanupCall(peer.callId, `peer-${reason}`, 'completed');
  }

  finalizeCallInDb(ctx).catch(() => {});
}

// ─── Date/Time Normalizers & Flow Loader ────────────────────────────────────
function getTodayIsoIST() {
  const nowIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return nowIst.toISOString().slice(0, 10);
}

function normalizeDateForPg(rawDate) {
  const s = String(rawDate || '').trim();
  const isoMatch = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const dmyMatch = s.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return getTodayIsoIST();
}

function normalizeTimeForPg(rawTime) {
  const s = String(rawTime || '').trim().toUpperCase();
  const m12 = s.match(/(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*(AM|PM)/);
  if (m12) {
    let h = parseInt(m12[1], 10);
    const min = (m12[2] || '00').padStart(2, '0');
    const sec = (m12[3] || '00').padStart(2, '0');
    const ampm = m12[4];
    if (ampm === 'PM' && h < 12) h += 12;
    if (ampm === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${min}:${sec}`;
  }
  const m24 = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m24) {
    const h = Math.min(23, Math.max(0, parseInt(m24[1], 10)));
    const min = m24[2].padStart(2, '0');
    const sec = (m24[3] || '00').padStart(2, '0');
    return `${String(h).padStart(2, '0')}:${min}:${sec}`;
  }
  return '10:00:00';
}

async function loadAgentFlow(agentRow, explicitFlowId = null) {
  if (!agentRow && !explicitFlowId) {
    return { flowId: null, flowPrompt: '', flowFirstMessage: '', flowTransferNumber: '' };
  }
  try {
    const targetFlowId = explicitFlowId || agentRow?.flow_id || '';
    const res = targetFlowId
      ? await pool.query(
          'SELECT id, name, nodes, compiled_system_prompt, compiled_first_message FROM flows WHERE id = $1 LIMIT 1',
          [targetFlowId]
        )
      : await pool.query(
          'SELECT id, name, nodes, compiled_system_prompt, compiled_first_message FROM flows WHERE agent_id = $1 ORDER BY updated_at DESC LIMIT 1',
          [agentRow.id]
        );
    const flow = res.rows[0];
    if (!flow) return { flowId: null, flowPrompt: '', flowFirstMessage: '', flowTransferNumber: '' };

    let flowPrompt = (flow.compiled_system_prompt || '').trim();
    let flowFirstMessage = (flow.compiled_first_message || '').trim();
    let flowTransferNumber = '';

    if (Array.isArray(flow.nodes) && flow.nodes.length > 0) {
      const steps = flow.nodes.map((n, idx) => {
        const d = n?.data || {};
        const cfg = d.config || {};
        const t = d.type || n?.type || 'step';
        const label = d.label || `Step ${idx + 1}`;
        const detail = cfg.message || cfg.question || cfg.prompt || cfg.endMessage || cfg.description || '';
        if (!flowFirstMessage && t === 'message' && cfg.message) {
          flowFirstMessage = String(cfg.message).trim();
        }
        if (t === 'transfer') {
          const tn = cfg.phoneNumber || cfg.transferNumber || '';
          if (tn && !flowTransferNumber) flowTransferNumber = String(tn).trim();
        }
        return `${idx + 1}. [${t.toUpperCase()}] ${label}${detail ? `: ${detail}` : ''}`;
      });
      if (!flowPrompt) {
        flowPrompt = `Follow this conversation workflow ("${flow.name}") step by step:\n${steps.join('\n')}`;
      }
    }

    return { flowId: flow.id, flowPrompt, flowFirstMessage, flowTransferNumber };
  } catch (err) {
    console.warn('⚠️ [Flow Loader] Could not load linked flow:', err?.message);
    return { flowId: null, flowPrompt: '', flowFirstMessage: '', flowTransferNumber: '' };
  }
}

function transcodeG711(payload, fromCodec, toCodec) {
  if (fromCodec === toCodec) return payload;
  const dec = fromCodec === 8 ? ALAW_DECODE : ULAW_DECODE;
  const enc = toCodec === 8 ? linearToAlaw : linearToUlaw;
  const out = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) {
    out[i] = enc(dec[payload[i]]);
  }
  return out;
}

function sendInboundBye(callCtx) {
  if (!callCtx.inboundReq) return;
  const req = callCtx.inboundReq;
  const byeUri = req.contact ? extractUriFromAngle(req.contact) : extractUriFromAngle(req.from);
  if (!byeUri) return;
  const isTcp = callCtx.inboundTransport === 'TCP';
  const branch = 'z9hG4bK' + crypto.randomBytes(8).toString('hex');
  const fromHeader = ensureToTag(req.to, callCtx.localTag);
  const toHeader = req.from;
  const lines = [
    `BYE ${byeUri} SIP/2.0`,
    `Via: SIP/2.0/${isTcp ? 'TCP' : 'UDP'} ${PUBLIC_IP}:${SIP_PORT};rport;branch=${branch}`,
    'Max-Forwards: 70',
  ];
  for (const route of (callCtx.inboundRouteSet || [])) {
    lines.push(`Route: ${route}`);
  }
  lines.push(
    `From: ${fromHeader}`,
    `To: ${toHeader}`,
    `Call-ID: ${callCtx.callId}`,
    `CSeq: 101 BYE`,
    'User-Agent: Gemini-SIP-Bridge/1.0',
    'Content-Length: 0',
    '',
    ''
  );
  const payload = Buffer.from(lines.join('\r\n'), 'utf8');

  if (isTcp) {
    if (callCtx.inboundSocket && !callCtx.inboundSocket.destroyed && callCtx.inboundSocket.writable) {
      try {
        callCtx.inboundSocket.write(payload);
        return;
      } catch {}
    }
    if (callCtx.inboundRemoteIp) {
      const targetPort = callCtx.inboundRemotePort || 5060;
      const sock = net.createConnection({ host: callCtx.inboundRemoteIp, port: targetPort }, () => {
        sock.write(payload);
        setTimeout(() => { try { sock.end(); } catch {} }, 1500);
      });
      sock.on('error', () => {});
    }
    return;
  }

  if (!callCtx.inboundRemoteIp) return;
  udpServer.send(payload, callCtx.inboundRemotePort || 5060, callCtx.inboundRemoteIp, () => {});
}

function waitForAudioDrain(callCtx, maxWaitMs = 4200, tailMs = 750) {
  return new Promise((resolve) => {
    const start = Date.now();
    let emptySince = null;
    const iv = setInterval(() => {
      if (!activeCalls.has(callCtx.callId)) {
        clearInterval(iv);
        return resolve();
      }
      const elapsed = Date.now() - start;
      if (elapsed >= maxWaitMs) {
        clearInterval(iv);
        return resolve();
      }
      if (!callCtx.outG711Queue || callCtx.outG711Queue.length === 0) {
        if (!emptySince) emptySince = Date.now();
        if (Date.now() - emptySince >= tailMs) {
          clearInterval(iv);
          return resolve();
        }
      } else {
        emptySince = null;
      }
    }, 150);
  });
}

function bridgeTransferRtp(legA, legB) {
  if (!legA.rtpSock || !legB.rtpSock) return;
  if (legA.pacerTimer) { clearInterval(legA.pacerTimer); legA.pacerTimer = null; }
  if (legB.pacerTimer) { clearInterval(legB.pacerTimer); legB.pacerTimer = null; }

  legA.rtpSock.removeAllListeners('message');
  legB.rtpSock.removeAllListeners('message');

  const forwardRtp = (fromLeg, toLeg) => (packet, rinfo) => {
    if (!activeCalls.has(fromLeg.callId) || !activeCalls.has(toLeg.callId)) return;
    if (packet.length <= 12) return;
    if (rinfo.address !== fromLeg.remoteRtpIp || rinfo.port !== fromLeg.remoteRtpPort) {
      fromLeg.remoteRtpIp = rinfo.address;
      fromLeg.remoteRtpPort = rinfo.port;
    }
    if (!toLeg.remoteRtpIp || !toLeg.remoteRtpPort || !toLeg.rtpSock) return;

    const pt = packet[1] & 0x7f;
    if (pt !== 0 && pt !== 8) return;
    const csrcCount = packet[0] & 0x0f;
    const hasExt = (packet[0] & 0x10) !== 0;
    let headerLen = 12 + csrcCount * 4;
    if (hasExt && packet.length >= headerLen + 4) {
      headerLen += 4 + packet.readUInt16BE(headerLen + 2) * 4;
    }
    if (packet.length <= headerLen) return;

    const rawPayload = packet.subarray(headerLen);
    const outPayload = transcodeG711(rawPayload, pt, toLeg.codec);

    const hdr = Buffer.alloc(12);
    hdr[0] = 0x80;
    hdr[1] = toLeg.codec & 0x7f;
    toLeg.rtpSeq = (toLeg.rtpSeq + 1) & 0xffff;
    toLeg.rtpTimestamp = (toLeg.rtpTimestamp + outPayload.length) >>> 0;
    hdr.writeUInt16BE(toLeg.rtpSeq, 2);
    hdr.writeUInt32BE(toLeg.rtpTimestamp, 4);
    hdr.writeUInt32BE(toLeg.rtpSsrc, 8);

    toLeg.rtpSock.send(Buffer.concat([hdr, outPayload]), toLeg.remoteRtpPort, toLeg.remoteRtpIp, () => {});
  };

  legA.rtpSock.on('message', forwardRtp(legA, legB));
  legB.rtpSock.on('message', forwardRtp(legB, legA));
  console.log(`🔀 [HUMAN TRANSFER BRIDGED] Caller(${legA.callId}) <-> Human(${legB.dialedNumber}, ${legB.callId})`);
}

async function initiateHumanTransfer(legA, targetRaw) {
  const cleanTarget = String(targetRaw || '').trim().replace(/[^\d+]/g, '');
  if (!cleanTarget || normalizeDigits(cleanTarget).length < 7) {
    throw new Error('Invalid transfer phone number.');
  }

  // Load TryVox gateway for this user (from legA.gw or DB)
  let gwRow = legA.gw;
  if (!gwRow && legA.user?.id) {
    const gRes = await pool.query(
      'SELECT * FROM user_sip_gateways WHERE user_id = $1 ORDER BY is_active DESC, created_at ASC LIMIT 1',
      [legA.user.id]
    );
    gwRow = gRes.rows[0];
  }
  if (!gwRow || !gwRow.proxy || !gwRow.username || !gwRow.password) {
    throw new Error('No TryVox SIP gateway available for call transfer.');
  }

  let callerIdClean = legA.callerIdClean || '';
  if (!callerIdClean && legA.user?.id) {
    const pRes = await pool.query(
      'SELECT phone_number FROM user_sip_phone_numbers WHERE user_id = $1 AND is_active = true ORDER BY created_at ASC LIMIT 1',
      [legA.user.id]
    );
    callerIdClean = (pRes.rows[0]?.phone_number || '').trim().replace(/[^\d+]/g, '');
  }
  if (!callerIdClean) callerIdClean = legA.dialedNumber || gwRow.username;

  const { host: proxyHost, port: proxyPort } = parseProxyHostPort(gwRow.proxy);
  const proxyIp = await new Promise((resolve, reject) => {
    dns.lookup(proxyHost, { family: 4 }, (err, addr) =>
      err || !addr ? reject(new Error(`Could not resolve SIP host ${proxyHost}`)) : resolve(addr)
    );
  });

  const { sock: rtpSockB, port: localRtpPortB } = await allocateRtpSocket();
  const legBCallId = `xfer-${crypto.randomBytes(10).toString('hex')}@${PUBLIC_IP}`;
  const localTagB = crypto.randomBytes(6).toString('hex');
  const fromUser = gwRow.caller_id_in_from ? callerIdClean : gwRow.username;
  const requestUri = `sip:${cleanTarget}@${proxyHost}`;

  const legB = {
    direction: 'outbound',
    isTransferLeg: true,
    peerCallId: legA.callId,
    callId: legBCallId,
    localTag: localTagB,
    cseq: 0,
    lastBranch: '',
    authAttempts: 0,
    gw: gwRow,
    proxyHost,
    proxyIp,
    proxyPort,
    requestUri,
    callerIdClean,
    contactUser: gwRow.username,
    fromHeader: `<sip:${fromUser}@${proxyHost}>;tag=${localTagB}`,
    toHeader: `<sip:${cleanTarget}@${proxyHost}>`,
    remoteToHeader: null,
    remoteContactUri: null,
    callerNumber: callerIdClean,
    dialedNumber: cleanTarget,
    user: legA.user,
    agent: legA.agent,
    codec: 0,
    remoteRtpIp: null,
    remoteRtpPort: 0,
    localRtpPort: localRtpPortB,
    rtpSock: rtpSockB,
    ws: null,
    wsReady: false,
    outG711Queue: [],
    outG711Offset: 0,
    inPcmBuffer: [],
    inPcmBytes: 0,
    rtpSeq: Math.floor(Math.random() * 65535),
    rtpTimestamp: Math.floor(Math.random() * 0xffffffff) >>> 0,
    rtpSsrc: crypto.randomBytes(4).readUInt32BE(0),
    startedAt: new Date(),
    answeredAt: null,
    status: 'dialing',
    transcriptLines: [],
    finalized: false,
    pacerTimer: null,
    maxDurationTimer: null,
    ringTimeoutTimer: null,
  };

  legA.peerCallId = legBCallId;
  legA.transferredTo = cleanTarget;
  legA.transferring = true;
  // Freeze AI billing clock at handoff so human-to-human call time is NOT billed as AI minutes
  if (!legA.aiEndedAt) {
    legA.aiEndedAt = new Date();
  }
  // Replace balance-based AI auto-cut timer with a generous 30-min human call safety cap
  if (legA.maxDurationTimer) {
    clearTimeout(legA.maxDurationTimer);
    legA.maxDurationTimer = setTimeout(() => {
      hangupSipLeg(legA);
      cleanupCall(legA.callId, 'max-duration', 'completed');
    }, 30 * 60 * 1000);
  }

  // Close Gemini WS or Human Dialer WS cleanly without hanging up Leg A!
  if (legA.ws) {
    try { legA.ws.close(); } catch {}
    legA.ws = null;
  }
  if (legA.humanWs) {
    try {
      if (legA.humanWs.readyState === WebSocket.OPEN) {
        legA.humanWs.send(JSON.stringify({
          type: 'status',
          status: 'transferred',
          transferredTo: cleanTarget,
        }));
      }
      legA.humanWs.close();
    } catch {}
    legA.humanWs = null;
  }

  activeCalls.set(legBCallId, legB);

  legB.ringTimeoutTimer = setTimeout(() => {
    if (activeCalls.has(legBCallId) && !legB.answeredAt) {
      console.warn(`⏰ [HUMAN TRANSFER] No answer from ${cleanTarget} after 35s`);
      sendOutboundCancel(legB);
      cleanupCall(legBCallId, 'transfer-no-answer', 'no-answer');
    }
  }, 35_000);

  console.log(`🔀 [HUMAN TRANSFER] Dialing human ${cleanTarget} from ${callerIdClean} for Call-ID=${legA.callId}`);
  startTransferHoldMusic(legA);
  sendOutboundInvitePacket(legB);
}

async function executeGeminiToolCall(callCtx, fc) {
  const name = fc?.name || '';
  const args = fc?.args || {};
  console.log(`🛠️ [Gemini Tool Call] ${name} args=${JSON.stringify(args)} Call-ID=${callCtx.callId}`);

  if (name === 'book_appointment') {
    try {
      const contactName = String(args.contactName || args.name || args.full_name || callCtx.contactName || 'Caller').trim();
      const fallbackPhone = callCtx.direction === 'outbound' ? callCtx.dialedNumber : callCtx.callerNumber;
      const contactPhone = String(args.contactPhone || args.phone || args.phone_number || fallbackPhone || 'Unknown').trim();
      const contactEmail = args.contactEmail || args.email ? String(args.contactEmail || args.email).trim() : null;
      const apptDate = normalizeDateForPg(args.appointmentDate || args.date);
      const apptTime = normalizeTimeForPg(args.appointmentTime || args.time);
      const serviceName = String(args.serviceName || args.service || args.service_type || 'Consultation').trim();
      const notes = args.notes ? String(args.notes).trim() : `Booked via live Gemini AI call (${callCtx.agent?.name || 'AI Agent'})`;
      const duration = Number(args.duration) > 0 ? Math.min(240, Math.round(Number(args.duration))) : 30;
      const apptId = crypto.randomUUID();

      await pool.query(
        `INSERT INTO appointments (
          id, user_id, call_id, flow_id, contact_name, contact_phone, contact_email,
          appointment_date, appointment_time, duration, service_name, notes, status, metadata, created_at, updated_at
        ) VALUES (
          $1, $2, NULL, $3, $4, $5, $6,
          $7::date, $8::time, $9, $10, $11, 'scheduled', $12::jsonb, NOW(), NOW()
        )`,
        [
          apptId,
          callCtx.user?.id,
          callCtx.flowId || callCtx.agent?.flow_id || null,
          contactName,
          contactPhone,
          contactEmail,
          apptDate,
          apptTime,
          duration,
          serviceName,
          notes,
          JSON.stringify({
            bookedBy: 'gemini-live-sip',
            agentId: callCtx.agent?.id || null,
            agentName: callCtx.agent?.name || null,
            sipCallId: callCtx.callId,
            callDirection: callCtx.direction,
          }),
        ]
      );

      if (!callCtx.bookedAppointmentIds) callCtx.bookedAppointmentIds = [];
      callCtx.bookedAppointmentIds.push(apptId);
      console.log(`📅 [Appointment Booked] id=${apptId} | ${contactName} (${contactPhone}) | ${apptDate} ${apptTime} | ${serviceName}`);

      dispatchDeveloperWebhooks(
        callCtx.user?.id,
        'appointment.booked',
        {
          appointmentId: apptId,
          callId: callCtx.dbCallId || callCtx.callId,
          sipCallId: callCtx.callId,
          direction: callCtx.direction,
          contactName,
          contactPhone,
          contactEmail,
          appointmentDate: apptDate,
          appointmentTime: apptTime,
          serviceName,
          notes,
          variables: callCtx.variables || null,
        },
        callCtx.webhookUrl || null
      );

      return {
        success: true,
        appointmentId: apptId,
        contactName,
        contactPhone,
        appointmentDate: apptDate,
        appointmentTime: apptTime,
        serviceName,
        message: `Appointment successfully booked for ${contactName} on ${apptDate} at ${apptTime} for ${serviceName}. Confirm these details clearly to the caller.`,
      };
    } catch (err) {
      console.error('❌ [Appointment Booking DB Error]:', err?.message);
      return {
        success: false,
        error: err?.message || 'Failed to save appointment in database',
      };
    }
  }

  if (name === 'end_call') {
    const reason = String(args.reason || 'conversation-complete');
    if (!callCtx.endingSoon) {
      callCtx.endingSoon = true;
      console.log(`📞 [AI End Call] Scheduled graceful hangup for Call-ID=${callCtx.callId} (${reason})`);
      // Wait briefly for Gemini to finish speaking goodbye audio, then send SIP BYE
      setTimeout(async () => {
        await waitForAudioDrain(callCtx, 4200, 800);
        if (activeCalls.has(callCtx.callId)) {
          hangupSipLeg(callCtx);
          cleanupCall(callCtx.callId, `ai-end-call:${reason}`, 'completed');
        }
      }, 600);
    }
    return {
      success: true,
      message: 'Call will disconnect now after your brief goodbye.',
    };
  }

  if (name === 'transfer_call') {
    const targetNumber = String(
      args.phoneNumber || args.transferNumber || callCtx.transferNumberOverride || callCtx.flowTransferNumber || callCtx.agent?.transfer_phone_number || ''
    ).trim();

    if (!targetNumber) {
      return {
        success: false,
        error: 'No human transfer phone number is configured for this agent or flow.',
      };
    }

    if (!callCtx.transferring) {
      callCtx.transferring = true;
      console.log(`🔀 [AI Transfer Call] Scheduled human transfer to ${targetNumber} for Call-ID=${callCtx.callId}`);
      setTimeout(async () => {
        await waitForAudioDrain(callCtx, 3200, 500);
        if (!activeCalls.has(callCtx.callId)) return;
        try {
          await initiateHumanTransfer(callCtx, targetNumber);
        } catch (xferErr) {
          console.error('❌ [Human Transfer Error]:', xferErr?.message);
          hangupSipLeg(callCtx);
          cleanupCall(callCtx.callId, 'transfer-failed', 'completed');
        }
      }, 500);
    }

    return {
      success: true,
      targetNumber,
      message: `Transferring caller to human agent (${targetNumber}) now. Say one short sentence asking them to hold.`,
    };
  }

  if (name === 'send_whatsapp') {
    try {
      const userId = callCtx.user?.id;
      if (!userId) {
        return { success: false, error: 'Account not found for WhatsApp sending.' };
      }
      const cfgRes = await pool.query(
        `SELECT enabled, base_url, vendor_uid, api_token, from_phone_number_id,
                followup_template_name, followup_template_language
         FROM user_whatsapp_configs WHERE user_id = $1 LIMIT 1`,
        [userId]
      );
      const wa = cfgRes.rows?.[0];
      if (!wa || !wa.enabled || !wa.vendor_uid || !wa.api_token) {
        return {
          success: false,
          error: 'WhatsApp API is not connected in the client panel. Let the caller know you will share the details shortly.',
        };
      }

      const rawPhone = String(
        args?.phoneNumber ||
        (callCtx.direction === 'outbound' ? callCtx.dialedNumber : callCtx.callerNumber) ||
        ''
      ).replace(/[^\d]/g, '');
      if (!rawPhone || rawPhone.length < 7) {
        return { success: false, error: 'Valid recipient phone number with country code is required.' };
      }

      let baseUrl = String(wa.base_url || '').trim().replace(/\/+$/, '');
      if (!baseUrl) {
        const defRes = await pool.query(`SELECT value FROM global_settings WHERE key = 'whatsapp_api_base_url' LIMIT 1`);
        const rawDef = defRes.rows?.[0]?.value;
        baseUrl = (rawDef ? String(rawDef).replace(/^"|"$/g, '').trim() : 'https://admin.zefood.in').replace(/\/+$/, '');
      }

      const msgType = String(args?.messageType || (args?.mediaUrl ? 'media' : args?.templateName ? 'template' : 'text')).toLowerCase();
      const fromPhoneId = String(wa.from_phone_number_id || '').trim();
      let endpoint = '';
      let body = {};
      let preview = '';
      let tplUsed = null;

      if (msgType === 'media' && args?.mediaUrl) {
        endpoint = `${baseUrl}/api/${encodeURIComponent(wa.vendor_uid)}/contact/send-media-message`;
        body = {
          ...(fromPhoneId ? { from_phone_number_id: fromPhoneId } : {}),
          phone_number: rawPhone,
          media_type: ['image', 'video', 'document', 'audio'].includes(String(args.mediaType || '').toLowerCase())
            ? String(args.mediaType).toLowerCase()
            : 'document',
          media_url: String(args.mediaUrl).trim(),
          caption: String(args.caption || args.messageBody || '').trim(),
        };
        preview = `[MID-CALL ${body.media_type.toUpperCase()}] ${body.caption || body.media_url}`.slice(0, 240);
      } else if (msgType === 'template' || (!args?.messageBody && wa.followup_template_name)) {
        tplUsed = String(args?.templateName || wa.followup_template_name || '').trim();
        if (!tplUsed) {
          return { success: false, error: 'No WhatsApp template name provided or configured.' };
        }
        endpoint = `${baseUrl}/api/${encodeURIComponent(wa.vendor_uid)}/contact/send-template-message`;
        body = {
          ...(fromPhoneId ? { from_phone_number_id: fromPhoneId } : {}),
          phone_number: rawPhone,
          template_name: tplUsed,
          template_language: String(args?.templateLanguage || wa.followup_template_language || 'en').trim() || 'en',
        };
        if (args?.field1 || callCtx.contactName) body.field_1 = String(args?.field1 || callCtx.contactName);
        if (args?.field2 || args?.messageBody) body.field_2 = String(args?.field2 || args?.messageBody);
        preview = `[MID-CALL TEMPLATE] ${tplUsed}${body.field_1 ? ` (${body.field_1})` : ''}`.slice(0, 240);
      } else {
        const textMsg = String(args?.messageBody || '').trim();
        if (!textMsg) {
          return { success: false, error: 'Message body is required for text WhatsApp message.' };
        }
        endpoint = `${baseUrl}/api/${encodeURIComponent(wa.vendor_uid)}/contact/send-message`;
        body = {
          ...(fromPhoneId ? { from_phone_number_id: fromPhoneId } : {}),
          phone_number: rawPhone,
          message_body: textMsg,
        };
        preview = `[MID-CALL] ${textMsg}`.slice(0, 240);
      }

      const waRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${wa.api_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      });
      const waData = await waRes.json().catch(() => ({}));
      const failed = !waRes.ok || waData?.result === 'failed';
      const wamid = waData?.data?.wamid || waData?.wamid || null;
      const errMsg = failed ? (waData?.message || `HTTP ${waRes.status}`) : null;

      await pool.query(
        `INSERT INTO whatsapp_message_logs (
          id, user_id, call_id, phone_number, message_type, template_name,
          message_preview, status, external_wamid, error_message, source
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ai_mid_call')`,
        [
          crypto.randomUUID(),
          userId,
          callCtx.dbCallId || null,
          rawPhone,
          msgType === 'media' ? 'media' : tplUsed ? 'template' : 'text',
          tplUsed,
          preview,
          failed ? 'failed' : 'sent',
          wamid,
          errMsg,
        ]
      ).catch(() => {});

      if (failed) {
        console.warn(`⚠️ [AI Mid-Call WhatsApp] Failed for ${rawPhone}:`, errMsg);
        return { success: false, error: errMsg || 'WhatsApp API could not deliver the message.' };
      }
      console.log(`💬 [AI Mid-Call WhatsApp] Sent to ${rawPhone} during live call ${callCtx.callId}`);
      return {
        success: true,
        phoneNumber: rawPhone,
        message: 'WhatsApp message sent successfully right now. Confirm to the caller that it has been sent to their WhatsApp.',
      };
    } catch (waToolErr) {
      console.warn(`⚠️ [AI Mid-Call WhatsApp Error]:`, waToolErr?.message);
      return { success: false, error: waToolErr?.message || 'WhatsApp tool error' };
    }
  }

  // Execute user-configured Live Mid-Call Custom HTTP Webhook Tool
  const customTool = (callCtx.customTools || []).find((t) => t.name === name);
  if (customTool) {
    if (!isSafeExternalUrl(customTool.url)) {
      return { success: false, error: 'Custom tool URL is blocked for security reasons.' };
    }
    const reqHeaders = {
      'User-Agent': 'CallEsego-LiveTools/1.0',
      'X-Tool-Name': customTool.name,
    };
    if (customTool.headers && typeof customTool.headers === 'object') {
      for (const [k, v] of Object.entries(customTool.headers)) {
        if (k && v !== undefined && v !== null) reqHeaders[String(k)] = String(v);
      }
    }

    let targetUrl = customTool.url;
    const fetchOpts = {
      method: customTool.method === 'GET' ? 'GET' : 'POST',
      headers: reqHeaders,
    };
    if (customTool.method === 'GET') {
      const u = new URL(targetUrl);
      for (const [k, v] of Object.entries(args || {})) {
        if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
      }
      targetUrl = u.toString();
    } else {
      reqHeaders['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify({
        toolName: customTool.name,
        arguments: args || {},
        call: {
          callId: callCtx.dbCallId || callCtx.callId,
          sipCallId: callCtx.callId,
          direction: callCtx.direction,
          callerNumber: callCtx.callerNumber,
          dialedNumber: callCtx.dialedNumber,
          contactName: callCtx.contactName || null,
          agentId: callCtx.agent?.id || null,
          variables: callCtx.variables || null,
        },
      });
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6500);
    fetchOpts.signal = ctrl.signal;
    try {
      const resp = await fetch(targetUrl, fetchOpts);
      const rawText = await resp.text().catch(() => '');
      let parsed = rawText;
      try { parsed = JSON.parse(rawText); } catch {}
      pool.query(
        'UPDATE agent_webhook_tools SET last_status_code = $1, last_called_at = NOW() WHERE id = $2',
        [resp.status, customTool.id]
      ).catch(() => {});
      console.log(`🌐 [Custom Live Tool] ${customTool.name} -> HTTP ${resp.status} (Call-ID=${callCtx.callId})`);
      return {
        success: resp.ok,
        statusCode: resp.status,
        data: typeof parsed === 'string' ? parsed.slice(0, 1500) : parsed,
      };
    } catch (err) {
      console.warn(`⚠️ [Custom Live Tool] ${customTool.name} failed:`, err?.message);
      return {
        success: false,
        error: err?.name === 'AbortError' ? 'External API timed out (6.5s)' : (err?.message || 'External API error'),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return { success: false, error: `Unknown tool: ${name}` };
}

// ─── Low-Cost Modular Pipeline (Admin-Configured STT + LLM + TTS, 1 credit/min) ─
function buildWavFromPcm16(pcmBuf, sampleRate = 16000) {
  const header = Buffer.alloc(44);
  const dataSize = pcmBuf.length;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBuf]);
}

function resamplePcm16To8kG711(pcmBuf, srcRate, codec) {
  const encode = codec === 8 ? linearToAlaw : linearToUlaw;
  const totalInSamples = Math.floor(pcmBuf.length / 2);
  if (totalInSamples <= 0) return Buffer.alloc(0);
  if (srcRate === 24000) return downsample24kTo8kG711(pcmBuf, codec);
  const ratio = srcRate / 8000;
  const outSamples = Math.floor(totalInSamples / ratio);
  const out = Buffer.alloc(outSamples);
  for (let i = 0; i < outSamples; i++) {
    const idx = Math.min(totalInSamples - 1, Math.floor(i * ratio));
    out[i] = encode(pcmBuf.readInt16LE(idx * 2));
  }
  return out;
}

function extractWavPcmAndRate(wavBuf) {
  if (wavBuf.length < 44 || wavBuf.toString('ascii', 0, 4) !== 'RIFF') {
    return { pcm: wavBuf, sampleRate: 24000 };
  }
  const sampleRate = wavBuf.readUInt32LE(24) || 22050;
  let offset = 12;
  while (offset + 8 <= wavBuf.length) {
    const id = wavBuf.toString('ascii', offset, offset + 4);
    const sz = wavBuf.readUInt32LE(offset + 4);
    if (id === 'data') {
      return { pcm: wavBuf.subarray(offset + 8, offset + 8 + sz), sampleRate };
    }
    offset += 8 + sz;
  }
  return { pcm: wavBuf.subarray(44), sampleRate };
}

function mapSarvamLangCode(lang) {
  const l = String(lang || 'en').toLowerCase().slice(0, 2);
  const map = { hi: 'hi-IN', bn: 'bn-IN', ta: 'ta-IN', te: 'te-IN', kn: 'kn-IN', ml: 'ml-IN', mr: 'mr-IN', gu: 'gu-IN', pa: 'pa-IN', or: 'od-IN', en: 'en-IN' };
  return map[l] || 'en-IN';
}

async function runLowCostStt(pcm16kBuf, lang, lowCfg, fallbackGeminiKey) {
  const wavBuf = buildWavFromPcm16(pcm16kBuf, 16000);
  const provider = lowCfg.sttProvider || 'gemini';
  const model = lowCfg.sttModel || 'gemini-3.5-flash-lite';
  const apiKey = lowCfg.sttApiKey || fallbackGeminiKey;
  if (!apiKey) throw new Error('STT API key not configured');

  if (provider === 'deepgram') {
    const url = `https://api.deepgram.com/v1/listen?model=${encodeURIComponent(model)}&language=${encodeURIComponent(lang || 'en')}&smart_format=true`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'audio/wav' },
      body: wavBuf,
    });
    const json = await res.json();
    return String(json?.results?.channels?.[0]?.alternatives?.[0]?.transcript || '').trim();
  }

  if (provider === 'sarvam') {
    const fd = new FormData();
    fd.append('file', new Blob([wavBuf], { type: 'audio/wav' }), 'speech.wav');
    fd.append('model', model || 'saarika:v2.5');
    fd.append('language_code', mapSarvamLangCode(lang));
    const res = await fetch('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: { 'api-subscription-key': apiKey },
      body: fd,
    });
    const json = await res.json();
    return String(json?.transcript || '').trim();
  }

  if (provider === 'groq' || provider === 'openai') {
    const endpoint = provider === 'groq'
      ? 'https://api.groq.com/openai/v1/audio/transcriptions'
      : 'https://api.openai.com/v1/audio/transcriptions';
    const fd = new FormData();
    fd.append('file', new Blob([wavBuf], { type: 'audio/wav' }), 'speech.wav');
    fd.append('model', model || (provider === 'groq' ? 'whisper-large-v3-turbo' : 'whisper-1'));
    if (lang) fd.append('language', String(lang).slice(0, 2));
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: fd,
    });
    const json = await res.json();
    return String(json?.text || '').trim();
  }

  // Default: Google Gemini Flash STT (uses existing Admin Gemini API key)
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'audio/wav', data: wavBuf.toString('base64') } },
          { text: `Transcribe this phone caller audio verbatim in its spoken language (hint: ${lang || 'en'}). Return ONLY the spoken words. If silence or background noise only, reply exactly EMPTY.` },
        ],
      }],
      generationConfig: { temperature: 0, maxOutputTokens: 160 },
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    console.error(`❌ [Low-Cost STT] Gemini ${model} HTTP ${res.status}:`, json?.error?.message || JSON.stringify(json).slice(0, 200));
    return '';
  }
  const text = String(json?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
  if (!text || text.toUpperCase() === 'EMPTY') return '';
  return text;
}

async function runLowCostLlm(systemInstruction, history, geminiTools, callCtx, lowCfg, fallbackGeminiKey) {
  const provider = lowCfg.llmProvider || 'gemini';
  const model = lowCfg.llmModel || 'gemini-3.5-flash-lite';
  const apiKey = lowCfg.llmApiKey || fallbackGeminiKey;
  if (!apiKey) throw new Error('LLM API key not configured');

  // OpenAI / Groq / OpenRouter Chat Completions with full tool-calling loop
  if (provider === 'openai' || provider === 'groq' || provider === 'openrouter') {
    const endpoint = provider === 'groq'
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : provider === 'openrouter'
        ? 'https://openrouter.ai/api/v1/chat/completions'
        : 'https://api.openai.com/v1/chat/completions';

    const decls = geminiTools?.[0]?.functionDeclarations || [];
    const oaTools = decls.map((d) => ({
      type: 'function',
      function: {
        name: d.name,
        description: d.description,
        parameters: d.parameters
          ? {
              type: 'object',
              properties: Object.fromEntries(
                Object.entries(d.parameters.properties || {}).map(([k, v]) => [
                  k,
                  { type: String(v.type || 'string').toLowerCase(), description: v.description || k },
                ])
              ),
              required: d.parameters.required || [],
            }
          : { type: 'object', properties: {} },
      },
    }));

    const messages = [
      { role: 'system', content: systemInstruction },
      ...history.map((h) => ({ role: h.role === 'model' ? 'assistant' : 'user', content: h.text })),
    ];

    for (let step = 0; step < 3; step++) {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, tools: oaTools, temperature: 0.5, max_tokens: 220 }),
      });
      const json = await res.json();
      const msg = json?.choices?.[0]?.message;
      if (!msg) break;
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        messages.push(msg);
        for (const tc of msg.tool_calls) {
          let parsedArgs = {};
          try { parsedArgs = JSON.parse(tc.function?.arguments || '{}'); } catch {}
          const toolResult = await executeGeminiToolCall(callCtx, { name: tc.function?.name, args: parsedArgs });
          messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(toolResult) });
        }
        continue;
      }
      return String(msg.content || '').trim();
    }
    return '';
  }

  // Default: Google Gemini text LLM with native tool-calling loop
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const contents = history.map((h) => ({ role: h.role, parts: [{ text: h.text }] }));

  for (let step = 0; step < 3; step++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        tools: geminiTools,
        generationConfig: { temperature: 0.5, maxOutputTokens: 220 },
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      console.error(`❌ [Low-Cost LLM] Gemini ${model} HTTP ${res.status}:`, json?.error?.message || JSON.stringify(json).slice(0, 200));
      return '';
    }
    const parts = json?.candidates?.[0]?.content?.parts || [];
    const fnCalls = parts.filter((p) => p.functionCall).map((p) => p.functionCall);
    if (fnCalls.length > 0) {
      contents.push({ role: 'model', parts });
      const fnRespParts = [];
      for (const fc of fnCalls) {
        const result = await executeGeminiToolCall(callCtx, fc);
        fnRespParts.push({ functionResponse: { name: fc.name, response: result } });
      }
      contents.push({ role: 'user', parts: fnRespParts });
      continue;
    }
    return parts.map((p) => p.text || '').join(' ').trim();
  }
  return '';
}

async function runLowCostTts(replyText, voiceName, lang, codec, lowCfg, fallbackGeminiKey) {
  const cleanText = String(replyText || '').replace(/[*_#`]/g, '').trim();
  if (!cleanText) return Buffer.alloc(0);
  const provider = lowCfg.ttsProvider || 'gemini';
  const model = lowCfg.ttsModel || 'gemini-3.8-flash-lite-tts';
  const apiKey = lowCfg.ttsApiKey || fallbackGeminiKey;
  if (!apiKey) throw new Error('TTS API key not configured');

  if (provider === 'deepgram') {
    const dgModel = model.startsWith('aura') ? model : 'aura-2-thalia-en';
    const url = `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(dgModel)}&encoding=linear16&sample_rate=8000&container=none`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cleanText }),
    });
    const pcm8k = Buffer.from(await res.arrayBuffer());
    return resamplePcm16To8kG711(pcm8k, 8000, codec);
  }

  if (provider === 'sarvam') {
    const res = await fetch('https://api.sarvam.ai/text-to-speech', {
      method: 'POST',
      headers: { 'api-subscription-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inputs: [cleanText.slice(0, 480)],
        target_language_code: mapSarvamLangCode(lang),
        speaker: 'anushka',
        model: model || 'bulbul:v2',
        speech_sample_rate: 8000,
      }),
    });
    const json = await res.json();
    const b64 = json?.audios?.[0];
    if (!b64) return Buffer.alloc(0);
    const { pcm, sampleRate } = extractWavPcmAndRate(Buffer.from(b64, 'base64'));
    return resamplePcm16To8kG711(pcm, sampleRate, codec);
  }

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model || 'tts-1',
        voice: 'alloy',
        input: cleanText,
        response_format: 'pcm',
      }),
    });
    const pcm24k = Buffer.from(await res.arrayBuffer());
    return downsample24kTo8kG711(pcm24k, codec);
  }

  // Default: Google Gemini TTS (24kHz PCM16 -> 8kHz G.711)
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: cleanText }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceName || 'Kore' } } },
      },
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    console.error(`❌ [Low-Cost TTS] Gemini ${model} HTTP ${res.status}:`, json?.error?.message || JSON.stringify(json).slice(0, 200));
    return Buffer.alloc(0);
  }
  const parts = json?.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p) => p?.inlineData?.data);
  if (!audioPart) return Buffer.alloc(0);
  const pcmBuf = Buffer.from(audioPart.inlineData.data, 'base64');
  const rateMatch = String(audioPart.inlineData.mimeType || '').match(/rate=(\d+)/i);
  const sr = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
  return resamplePcm16To8kG711(pcmBuf, sr, codec);
}

function attachLowCostSttLlmTtsPipeline(callCtx, geminiApiKey, systemInstructionText, geminiTools, onSetupComplete) {
  const { callId, rtpSock, agent, voiceName, lowConfig } = callCtx;
  console.log(`⚡ [Low-Cost Pipeline] Started Call-ID=${callId} | STT=${lowConfig.sttProvider}/${lowConfig.sttModel} | LLM=${lowConfig.llmProvider}/${lowConfig.llmModel} | TTS=${lowConfig.ttsProvider}/${lowConfig.ttsModel}`);

  const conversationHistory = [];
  let speechChunks = [];
  let speechBytes = 0;
  let speaking = false;
  let lastVoiceAt = 0;
  let processingTurn = false;

  const speakText = async (text) => {
    if (!text || !activeCalls.has(callId) || callCtx.transferring) return;
    callCtx.transcriptLines.push(`AI: ${text}`);
    try {
      const g711 = await runLowCostTts(text, voiceName, agent.language, callCtx.codec, lowConfig, geminiApiKey);
      if (g711.length > 0 && activeCalls.has(callId) && !callCtx.transferring) {
        callCtx.geminiAudioOutBytes = (callCtx.geminiAudioOutBytes || 0) + g711.length;
        callCtx.outG711Queue.push(g711);
      }
    } catch (ttsErr) {
      console.error(`❌ [Low-Cost TTS Error] Call-ID=${callId}:`, ttsErr?.message);
    }
  };

  const processUtterance = async (pcm16kBuf) => {
    if (processingTurn || !activeCalls.has(callId) || callCtx.transferring) return;
    processingTurn = true;
    try {
      const transcript = await runLowCostStt(pcm16kBuf, agent.language, lowConfig, geminiApiKey);
      if (!transcript || transcript.length < 2) return;
      console.log(`🗣️ [Low-Cost STT] "${transcript}" (Call-ID=${callId})`);
      callCtx.transcriptLines.push(`Human: ${transcript}`);
      conversationHistory.push({ role: 'user', text: transcript });

      const aiReply = await runLowCostLlm(systemInstructionText, conversationHistory, geminiTools, callCtx, lowConfig, geminiApiKey);
      if (aiReply) {
        conversationHistory.push({ role: 'model', text: aiReply });
        await speakText(aiReply);
      }
    } catch (err) {
      console.error(`❌ [Low-Cost Turn Error] Call-ID=${callId}:`, err?.message);
    } finally {
      processingTurn = false;
    }
  };

  // RTP Receiver + Energy VAD
  rtpSock.on('message', (packet, rinfo) => {
    if (packet.length <= 12 || callCtx.transferring) return;
    if (rinfo.address !== callCtx.remoteRtpIp || rinfo.port !== callCtx.remoteRtpPort) {
      callCtx.remoteRtpIp = rinfo.address;
      callCtx.remoteRtpPort = rinfo.port;
    }
    const pt = packet[1] & 0x7f;
    if (pt !== 0 && pt !== 8) return;
    const csrcCount = packet[0] & 0x0f;
    const hasExt = (packet[0] & 0x10) !== 0;
    let headerLen = 12 + csrcCount * 4;
    if (hasExt && packet.length >= headerLen + 4) {
      headerLen += 4 + packet.readUInt16BE(headerLen + 2) * 4;
    }
    if (packet.length <= headerLen) return;

    const payload = packet.subarray(headerLen);
    recordInboundG711(callCtx, payload, pt);
    if (callCtx.humanTakenOver) return;
    const decoder = pt === 8 ? ALAW_DECODE : ULAW_DECODE;
    const pcm8k = new Int16Array(payload.length);
    let energySum = 0;
    for (let i = 0; i < payload.length; i++) {
      const s = decoder[payload[i]];
      pcm8k[i] = s;
      energySum += s * s;
    }
    const rms = Math.sqrt(energySum / Math.max(1, payload.length));
    const pcm16k = upsample8kTo16k(pcm8k);

    callCtx.rtpInPackets = (callCtx.rtpInPackets || 0) + 1;
    const now = Date.now();

    if (rms > 520) {
      // Barge-in: clear queued AI audio if caller interrupts loudly
      if (rms > 1400 && callCtx.outG711Queue.length > 0 && !callCtx.endingSoon) {
        callCtx.outG711Queue = [];
        callCtx.outG711Offset = 0;
      }
      speaking = true;
      lastVoiceAt = now;
      speechChunks.push(pcm16k);
      speechBytes += pcm16k.length;
    } else if (speaking) {
      speechChunks.push(pcm16k);
      speechBytes += pcm16k.length;
      if (now - lastVoiceAt >= 700 || speechBytes >= 16000 * 2 * 10) {
        const merged = Buffer.concat(speechChunks, speechBytes);
        speechChunks = [];
        speechBytes = 0;
        speaking = false;
        if (merged.length >= 16000 * 2 * 0.4) {
          processUtterance(merged);
        }
      }
    }
  });

  // RTP Sender Pacer (20ms / 160 bytes)
  const silenceByte = callCtx.codec === 8 ? 0xd5 : 0xff;
  callCtx.pacerTimer = setInterval(() => {
    if (!activeCalls.has(callId) || !callCtx.remoteRtpIp || !callCtx.remoteRtpPort) return;
    const payload = Buffer.alloc(160, silenceByte);
    let written = 0;
    while (written < 160 && callCtx.outG711Queue.length > 0) {
      const head = callCtx.outG711Queue[0];
      const avail = head.length - callCtx.outG711Offset;
      const take = Math.min(160 - written, avail);
      head.copy(payload, written, callCtx.outG711Offset, callCtx.outG711Offset + take);
      written += take;
      callCtx.outG711Offset += take;
      if (callCtx.outG711Offset >= head.length) {
        callCtx.outG711Queue.shift();
        callCtx.outG711Offset = 0;
      }
    }
    const rtpHeader = Buffer.alloc(12);
    rtpHeader[0] = 0x80;
    rtpHeader[1] = callCtx.codec & 0x7f;
    callCtx.rtpSeq = (callCtx.rtpSeq + 1) & 0xffff;
    callCtx.rtpTimestamp = (callCtx.rtpTimestamp + 160) >>> 0;
    rtpHeader.writeUInt16BE(callCtx.rtpSeq, 2);
    rtpHeader.writeUInt32BE(callCtx.rtpTimestamp, 4);
    rtpHeader.writeUInt32BE(callCtx.rtpSsrc, 8);
    recordMixedTick(callCtx, payload);
    rtpSock.send(Buffer.concat([rtpHeader, payload]), callCtx.remoteRtpPort, callCtx.remoteRtpIp, () => {});
  }, 20);

  // Max duration / balance auto-cut timer (same safeguard as Gemini Live)
  const agentCapSec = Number(agent?.max_duration_seconds) > 0 ? Math.min(30 * 60, Number(agent.max_duration_seconds)) : 30 * 60;
  let maxDurationSec = agentCapSec;
  let hitBalanceCap = false;
  if (callCtx.user && callCtx.user.role !== 'admin') {
    const availableCredits = Math.max(0, Number(callCtx.user.credits) || 0);
    const rate = Number(callCtx.ratePerMinute) > 0 ? Number(callCtx.ratePerMinute) : 1;
    const balanceCapSec = Math.max(1, Math.floor(availableCredits / rate)) * 60;
    if (balanceCapSec < maxDurationSec) {
      maxDurationSec = balanceCapSec;
      hitBalanceCap = true;
    }
  }
  callCtx.maxDurationTimer = setTimeout(() => {
    hangupSipLeg(callCtx);
    cleanupCall(callId, hitBalanceCap ? 'balance-limit' : 'max-duration', 'completed');
  }, maxDurationSec * 1000);

  if (onSetupComplete) onSetupComplete();

  // Speak greeting right after connect
  const rawFirstMessage = (callCtx.firstMessageOverride || callCtx.flowFirstMessage || agent.first_message || '').trim();
  if (rawFirstMessage) {
    const greeting = applyTemplateVariables(rawFirstMessage, callCtx.contactName, callCtx.variables);
    setTimeout(() => {
      conversationHistory.push({ role: 'model', text: greeting });
      speakText(greeting);
    }, 450);
  }
}

function attachMediaAndGemini(callCtx, geminiApiKey, onSetupComplete) {
  const { callId, rtpSock, agent, geminiModel, voiceName } = callCtx;
  const todayIst = getTodayIsoIST();
  const defaultTransfer = callCtx.transferNumberOverride || callCtx.flowTransferNumber || agent.transfer_phone_number || '';

  const sysParts = [];
  if (callCtx.customPrompt) {
    sysParts.push(applyTemplateVariables(callCtx.customPrompt, callCtx.contactName, callCtx.variables));
  } else if (callCtx.flowPrompt) {
    sysParts.push(applyTemplateVariables(callCtx.flowPrompt, callCtx.contactName, callCtx.variables));
  }
  if (agent.system_prompt) {
    sysParts.push(applyTemplateVariables(agent.system_prompt, callCtx.contactName, callCtx.variables));
  }
  if (agent.voice_tone) sysParts.push(`Speak in a ${agent.voice_tone} tone.`);
  if (agent.personality) sysParts.push(`Your personality is ${agent.personality}.`);
  if (agent.language) sysParts.push(`Primary conversation language: ${agent.language}.`);
  if (callCtx.contactName) sysParts.push(`The person you are calling is named ${callCtx.contactName}.`);
  if (callCtx.variables && typeof callCtx.variables === 'object' && Object.keys(callCtx.variables).length > 0) {
    const varLines = Object.entries(callCtx.variables)
      .map(([k, v]) => `- ${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join('\n');
    sysParts.push(`CALL CONTEXT VARIABLES (provided by client backend):\n${varLines}`);
  }
  const customToolList = Array.isArray(callCtx.customTools) ? callCtx.customTools : [];
  const customToolDeclarations = customToolList.map((t) => {
    const properties = {};
    const required = [];
    if (Array.isArray(t.parameters)) {
      for (const p of t.parameters) {
        if (!p?.name) continue;
        properties[p.name] = {
          type: ['STRING', 'NUMBER', 'BOOLEAN'].includes(String(p.type || '').toUpperCase())
            ? String(p.type).toUpperCase()
            : 'STRING',
          description: p.description || p.name,
        };
        if (p.required) required.push(p.name);
      }
    }
    const decl = {
      name: t.name,
      description: t.description || `Call external API tool ${t.name}`,
    };
    if (Object.keys(properties).length > 0) {
      decl.parameters = {
        type: 'OBJECT',
        properties,
        ...(required.length > 0 ? { required } : {}),
      };
    }
    return decl;
  });

  sysParts.push(
    `Current date (Asia/Kolkata IST): ${todayIst}.`,
    `Caller phone number on file: ${callCtx.direction === 'outbound' ? callCtx.dialedNumber : callCtx.callerNumber}.`,
    defaultTransfer ? `Human transfer phone number configured: ${defaultTransfer}.` : '',
    `IMPORTANT TOOL RULES:`,
    `1. APPOINTMENT BOOKING: Whenever the caller agrees to book an appointment and you have their name, date, and time (and optional service/phone), you MUST call the "book_appointment" function tool FIRST before confirming the booking. Convert relative dates like "today" or "tomorrow" to YYYY-MM-DD based on ${todayIst}.`,
    `2. HUMAN CALL TRANSFER: Whenever the caller asks to speak to a human/live agent/manager, or the workflow reaches a Transfer step, say a short hold message and IMMEDIATELY call the "transfer_call" function tool.`,
    `3. ENDING THE CALL: As soon as the conversation is finished, the caller says goodbye/bye/thank you that's all, or asks you to end/cut the call, say a brief polite goodbye and IMMEDIATELY call the "end_call" function tool so the phone disconnects automatically.`,
    `4. MID-CALL WHATSAPP: Whenever the caller asks you to send details, a brochure, payment link, address, or confirmation on WhatsApp during the call, IMMEDIATELY call the "send_whatsapp" function tool and then confirm once it succeeds.`,
    customToolList.length > 0
      ? `5. CUSTOM LIVE API TOOLS AVAILABLE: ${customToolList.map((t) => `"${t.name}" (${t.description})`).join('; ')}. Call these whenever relevant to fetch or update live client backend data.`
      : '',
    `You are on a live telephone call. Keep spoken replies natural, clear, and concise.`
  );
  const systemInstructionText = sysParts.filter(Boolean).join('\n\n');

  const geminiTools = [
    {
      functionDeclarations: [
        {
          name: 'book_appointment',
          description: 'Save a confirmed appointment into the database. Call this as soon as you have the caller name, preferred date, and preferred time.',
          parameters: {
            type: 'OBJECT',
            properties: {
              contactName: { type: 'STRING', description: 'Full name of the person booking the appointment' },
              contactPhone: { type: 'STRING', description: 'Phone number of the caller (with country code if given)' },
              contactEmail: { type: 'STRING', description: 'Email address if provided' },
              appointmentDate: { type: 'STRING', description: `Appointment date in YYYY-MM-DD format (today is ${todayIst})` },
              appointmentTime: { type: 'STRING', description: 'Appointment time in 24-hour HH:MM format (e.g. 14:30) or AM/PM format (e.g. 2:30 PM)' },
              serviceName: { type: 'STRING', description: 'Service type or purpose of appointment (e.g. Consultation, Demo, Support)' },
              notes: { type: 'STRING', description: 'Any extra notes from the caller' },
            },
            required: ['contactName', 'appointmentDate', 'appointmentTime'],
          },
        },
        {
          name: 'transfer_call',
          description: 'Transfer the live phone call to a human agent. Call this immediately when the caller requests a human or a workflow transfer step is reached.',
          parameters: {
            type: 'OBJECT',
            properties: {
              phoneNumber: { type: 'STRING', description: 'Optional destination phone number in E.164 format; omit to use the configured default human transfer number' },
              reason: { type: 'STRING', description: 'Brief reason for transferring to a human' },
            },
          },
        },
        {
          name: 'end_call',
          description: 'Hang up and disconnect the phone call immediately after saying goodbye or when the caller asks to end the call.',
          parameters: {
            type: 'OBJECT',
            properties: {
              reason: { type: 'STRING', description: 'Brief reason for ending the call (e.g. goodbye, appointment_booked, caller_requested)' },
            },
          },
        },
        {
          name: 'send_whatsapp',
          description: 'Send a WhatsApp message (text, brochure/media, or template) to the caller right now while still on the phone call.',
          parameters: {
            type: 'OBJECT',
            properties: {
              messageType: { type: 'STRING', description: 'One of: text, template, media' },
              messageBody: { type: 'STRING', description: 'Text message content to send to the caller on WhatsApp' },
              templateName: { type: 'STRING', description: 'Optional approved WhatsApp template name (omit to use default template)' },
              field1: { type: 'STRING', description: 'Optional template variable 1' },
              field2: { type: 'STRING', description: 'Optional template variable 2' },
              mediaType: { type: 'STRING', description: 'Optional media type if sending a file: document, image, video' },
              mediaUrl: { type: 'STRING', description: 'Optional public HTTPS URL of brochure/image/PDF to send' },
              caption: { type: 'STRING', description: 'Optional caption for media' },
              phoneNumber: { type: 'STRING', description: 'Optional WhatsApp number with country code if different from the caller number' },
            },
          },
        },
        ...customToolDeclarations,
      ],
    },
  ];

  // Route Low-Cost tier (1 credit/min) to Admin-configured STT + LLM + TTS modular pipeline
  if (callCtx.audioTier === 'low' && callCtx.lowConfig) {
    return attachLowCostSttLlmTtsPipeline(callCtx, geminiApiKey, systemInstructionText, geminiTools, onSetupComplete);
  }

  const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(geminiApiKey)}`;
  const ws = new WebSocket(wsUrl);
  callCtx.ws = ws;

  // RTP Receiver (Phone -> Gemini 16kHz PCM)
  rtpSock.on('message', (packet, rinfo) => {
    if (packet.length <= 12) return;
    if (rinfo.address !== callCtx.remoteRtpIp || rinfo.port !== callCtx.remoteRtpPort) {
      callCtx.remoteRtpIp = rinfo.address;
      callCtx.remoteRtpPort = rinfo.port;
    }

    const pt = packet[1] & 0x7f;
    if (pt !== 0 && pt !== 8) return;

    const csrcCount = packet[0] & 0x0f;
    const hasExt = (packet[0] & 0x10) !== 0;
    let headerLen = 12 + csrcCount * 4;
    if (hasExt && packet.length >= headerLen + 4) {
      headerLen += 4 + packet.readUInt16BE(headerLen + 2) * 4;
    }
    if (packet.length <= headerLen) return;

    const payload = packet.subarray(headerLen);
    recordInboundG711(callCtx, payload, pt);
    if (callCtx.humanTakenOver) return;
    const decoder = pt === 8 ? ALAW_DECODE : ULAW_DECODE;
    const pcm8k = new Int16Array(payload.length);
    for (let i = 0; i < payload.length; i++) {
      pcm8k[i] = decoder[payload[i]];
    }
    const pcm16k = upsample8kTo16k(pcm8k);

    callCtx.rtpInPackets = (callCtx.rtpInPackets || 0) + 1;
    if (callCtx.rtpInPackets === 1) {
      console.log(`🎙️ [RTP IN] First audio packet received from ${rinfo.address}:${rinfo.port} (pt=${pt}, len=${payload.length}) for Call-ID=${callId}`);
    }

    callCtx.inPcmBuffer.push(pcm16k);
    callCtx.inPcmBytes += pcm16k.length;

    if (callCtx.inPcmBytes >= 3200 && callCtx.wsReady && ws.readyState === WebSocket.OPEN) {
      const merged = Buffer.concat(callCtx.inPcmBuffer, callCtx.inPcmBytes);
      callCtx.inPcmBuffer = [];
      callCtx.inPcmBytes = 0;
      try {
        ws.send(JSON.stringify({
          realtimeInput: {
            audio: {
              mimeType: 'audio/pcm;rate=16000',
              data: merged.toString('base64'),
            },
          },
        }));
      } catch {}
    }
  });

  // RTP Sender Pacer (Gemini 24kHz -> 8kHz G.711, 20ms / 160 bytes)
  const silenceByte = callCtx.codec === 8 ? 0xd5 : 0xff;
  callCtx.pacerTimer = setInterval(() => {
    if (!activeCalls.has(callId) || !callCtx.remoteRtpIp || !callCtx.remoteRtpPort) return;

    const payload = Buffer.alloc(160, silenceByte);
    let written = 0;

    while (written < 160 && callCtx.outG711Queue.length > 0) {
      const head = callCtx.outG711Queue[0];
      const avail = head.length - callCtx.outG711Offset;
      const take = Math.min(160 - written, avail);
      head.copy(payload, written, callCtx.outG711Offset, callCtx.outG711Offset + take);
      written += take;
      callCtx.outG711Offset += take;
      if (callCtx.outG711Offset >= head.length) {
        callCtx.outG711Queue.shift();
        callCtx.outG711Offset = 0;
      }
    }

    const rtpHeader = Buffer.alloc(12);
    rtpHeader[0] = 0x80;
    rtpHeader[1] = callCtx.codec & 0x7f;
    callCtx.rtpSeq = (callCtx.rtpSeq + 1) & 0xffff;
    callCtx.rtpTimestamp = (callCtx.rtpTimestamp + 160) >>> 0;
    rtpHeader.writeUInt16BE(callCtx.rtpSeq, 2);
    rtpHeader.writeUInt32BE(callCtx.rtpTimestamp, 4);
    rtpHeader.writeUInt32BE(callCtx.rtpSsrc, 8);
    recordMixedTick(callCtx, payload);

    rtpSock.send(Buffer.concat([rtpHeader, payload]), callCtx.remoteRtpPort, callCtx.remoteRtpIp, () => {});
  }, 20);

  // Compute exact max call duration (auto-cut mid-call when customer runs out of paid minutes)
  const agentCapSec = Number(agent?.max_duration_seconds) > 0
    ? Math.min(30 * 60, Number(agent.max_duration_seconds))
    : 30 * 60;
  let maxDurationSec = agentCapSec;
  let hitBalanceCap = false;

  if (callCtx.user && callCtx.user.role !== 'admin') {
    const availableCredits = Math.max(0, Number(callCtx.user.credits) || 0);
    const rate = Number(callCtx.ratePerMinute) > 0 ? Number(callCtx.ratePerMinute) : 1;
    const affordableFullMinutes = Math.floor(availableCredits / rate);
    const balanceCapSec = Math.max(1, affordableFullMinutes) * 60;
    if (balanceCapSec < maxDurationSec) {
      maxDurationSec = balanceCapSec;
      hitBalanceCap = true;
    }
  }

  callCtx.maxDurationTimer = setTimeout(() => {
    if (hitBalanceCap) {
      console.warn(`⏱️ [Billing Auto-Cut] Ending Call-ID=${callId} at ${maxDurationSec}s (balance=${callCtx.user?.credits} min, rate=${callCtx.ratePerMinute}x)`);
    }
    hangupSipLeg(callCtx);
    cleanupCall(callId, hitBalanceCap ? 'balance-limit' : 'max-duration', 'completed');
  }, maxDurationSec * 1000);

  ws.on('open', () => {
    console.log(`🤖 [Gemini Live] Connected WS for [${callCtx.direction.toUpperCase()}] Call-ID=${callId} (model=${geminiModel}, voice=${voiceName}, tools=3)`);
    ws.send(JSON.stringify({
      setup: {
        model: `models/${geminiModel}`,
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
        systemInstruction: {
          parts: [{ text: systemInstructionText }],
        },
        tools: geminiTools,
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      },
    }));
  });

  ws.on('message', async (rawData) => {
    try {
      const msgObj = JSON.parse(rawData.toString());

      if (msgObj.setupComplete) {
        callCtx.wsReady = true;
        if (onSetupComplete) onSetupComplete();

        const rawFirstMessage = (callCtx.firstMessageOverride || callCtx.flowFirstMessage || agent.first_message || '').trim();
        if (rawFirstMessage) {
          setTimeout(() => {
            if (ws.readyState === WebSocket.OPEN) {
              const greeting = applyTemplateVariables(rawFirstMessage, callCtx.contactName, callCtx.variables);
              ws.send(JSON.stringify({
                clientContent: {
                  turns: [
                    {
                      role: 'user',
                      parts: [
                        {
                          text: `The call just connected. Greet the person naturally right now by saying: "${greeting}"`,
                        },
                      ],
                    },
                  ],
                  turnComplete: true,
                },
              }));
            }
          }, 350);
        }
        return;
      }

      // Handle Gemini Live Function Tool Calls (book_appointment, transfer_call, end_call)
      if (msgObj.toolCall?.functionCalls && Array.isArray(msgObj.toolCall.functionCalls)) {
        const functionResponses = [];
        for (const fc of msgObj.toolCall.functionCalls) {
          const result = await executeGeminiToolCall(callCtx, fc);
          functionResponses.push({
            id: fc.id,
            name: fc.name,
            response: result,
          });
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            toolResponse: { functionResponses },
          }));
        }
        return;
      }

      const sc = msgObj.serverContent;
      if (!sc) return;

      if (sc.interrupted) {
        callCtx.outG711Queue = [];
        callCtx.outG711Offset = 0;
      }

      if (sc.inputTranscription?.text) {
        const chunk = sc.inputTranscription.text;
        const lastIdx = callCtx.transcriptLines.length - 1;
        if (lastIdx >= 0 && callCtx.transcriptLines[lastIdx].startsWith('Human: ')) {
          callCtx.transcriptLines[lastIdx] += chunk;
        } else {
          callCtx.transcriptLines.push(`Human: ${chunk.trimStart()}`);
        }
      }
      if (sc.outputTranscription?.text) {
        const chunk = sc.outputTranscription.text;
        const lastIdx = callCtx.transcriptLines.length - 1;
        if (lastIdx >= 0 && callCtx.transcriptLines[lastIdx].startsWith('AI: ')) {
          callCtx.transcriptLines[lastIdx] += chunk;
        } else {
          callCtx.transcriptLines.push(`AI: ${chunk.trimStart()}`);
        }
      }

      const parts = sc.modelTurn?.parts || [];
      for (const part of parts) {
        if (part?.inlineData?.data) {
          const pcm24k = Buffer.from(part.inlineData.data, 'base64');
          const g711 = downsample24kTo8kG711(pcm24k, callCtx.codec);
          if (g711.length > 0) {
            callCtx.geminiAudioOutBytes = (callCtx.geminiAudioOutBytes || 0) + g711.length;
            callCtx.outG711Queue.push(g711);
          }
        }
      }
    } catch (parseErr) {
      console.warn('[Gemini Live] Message parse warning:', parseErr.message);
    }
  });

  ws.on('close', (code, reason) => {
    console.log(`🔌 [Gemini Live] WS closed for Call-ID=${callId}: code=${code} reason=${reason.toString()}`);
    // Do NOT hang up Leg A if we intentionally closed Gemini WS to transfer or takeover to a human!
    if (callCtx.transferring || callCtx.humanTakenOver) return;
    if (callCtx.direction === 'inbound' && !callCtx.okPacket && callCtx.inboundSendReply && callCtx.inboundReq) {
      callCtx.inboundSendReply(buildSipResponse(callCtx.inboundReq, 503, 'Service Unavailable'));
    } else if (callCtx.answeredAt) {
      hangupSipLeg(callCtx);
    }
    cleanupCall(callId, `gemini-ws-close-${code}`);
  });

  ws.on('error', (err) => {
    console.error(`❌ [Gemini Live] WS error for Call-ID=${callId}:`, err.message);
    if (callCtx.transferring || callCtx.humanTakenOver) return;
    if (callCtx.direction === 'inbound' && !callCtx.okPacket && callCtx.inboundSendReply && callCtx.inboundReq) {
      callCtx.inboundSendReply(buildSipResponse(callCtx.inboundReq, 503, 'Service Unavailable'));
    }
    cleanupCall(callId, 'gemini-ws-error');
  });
}

// ─── Handle Incoming SIP INVITE ─────────────────────────────────────────────
async function handleInvite(msg, sendReply, rinfo = null) {
  const callId = msg.callId;
  if (!callId) return;

  if (activeCalls.has(callId)) {
    const existing = activeCalls.get(callId);
    if (existing.okPacket) sendReply(existing.okPacket);
    return;
  }

  const reqUriUser = extractSipUser(msg.requestUri);
  const toUser = extractSipUser(msg.to);
  const dialedUser = toUser || reqUriUser;
  const callerUser = extractSipUser(msg.from) || 'unknown';

  // Immediately drop internet SIP scanner bots in RAM (zero DB queries, zero Gemini WS, zero reply)
  if (!isAllowedInboundTarget(reqUriUser, toUser)) {
    blockedScannerCount += 1;
    if (blockedScannerCount === 1 || blockedScannerCount % 25 === 0) {
      console.log(`🛡️ [SIP Firewall] Silently dropped ${blockedScannerCount} unauthorized scanner INVITE(s) (latest: From=${callerUser} To=${dialedUser} Src=${rinfo?.address || '?'})`);
    }
    return;
  }

  console.log(`📞 [SIP INBOUND INVITE ${rinfo?.transport || 'UDP'}] From=${callerUser} To=${dialedUser} Call-ID=${callId} Src=${rinfo?.address || '?'}`);

  sendReply(buildSipResponse(msg, 100, 'Trying'));

  try {
    const [route, geminiCfg] = await Promise.all([
      resolveInboundRoute(reqUriUser, toUser),
      getAdminGeminiConfig(),
    ]);

    if (!route || !route.agent) {
      console.warn(`⚠️ [SIP INVITE] No agent configured for dialed number: ${dialedUser}`);
      sendReply(buildSipResponse(msg, 404, 'Not Found'));
      return;
    }

    if (!geminiCfg.apiKey) {
      console.error('❌ [SIP INVITE] Admin Gemini API key is not configured!');
      sendReply(buildSipResponse(msg, 503, 'Service Unavailable'));
      return;
    }

    const audioTierInfo = resolveAgentAudioTier(route.agent, geminiCfg);
    const userBalance = Number(route.user?.credits) || 0;
    if (route.user && route.user.role !== 'admin' && userBalance < audioTierInfo.ratePerMinute) {
      console.warn(`💳 [SIP INVITE] User ${route.user.email} has ${userBalance} min (needs >= ${audioTierInfo.ratePerMinute} min for ${audioTierInfo.tierLabel}).`);
      sendReply(buildSipResponse(msg, 402, 'Payment Required'));
      return;
    }

    const sdpInfo = parseSdp(msg.body);
    if (!sdpInfo.remoteIp || !sdpInfo.remotePort) {
      sendReply(buildSipResponse(msg, 488, 'Not Acceptable Here'));
      return;
    }

    const { sock: rtpSock, port: localRtpPort } = await allocateRtpSocket();
    const localTag = crypto.randomBytes(6).toString('hex');
    msg._localTag = localTag;

    const voiceName = (route.agent.openai_voice || route.agent.eleven_labs_voice_id || 'Kore').trim();
    const geminiModel = audioTierInfo.model;
    // If agent is connected to an external Pre-Call Context Webhook, run in pure External DB / System Prompt mode
    // (never let an old CallingAI template workflow override the client's external database prompt or greeting)
    const [{ flowId: loadedFlowId, flowPrompt, flowFirstMessage, flowTransferNumber }, customTools] = await Promise.all([
      route.agent.pre_call_webhook_url
        ? Promise.resolve({ flowId: null, flowPrompt: '', flowFirstMessage: '', flowTransferNumber: '' })
        : loadAgentFlow(route.agent),
      loadCustomWebhookTools(route.user?.id, route.agent?.id),
    ]);

    const isTcp = (rinfo?.transport === 'TCP') || /^SIP\/2\.0\/TCP/i.test(msg.viaList?.[0] || '');
    const contactSuffix = isTcp ? ';transport=tcp' : '';
    const cleanRemoteIp = rinfo?.address ? String(rinfo.address).replace(/^::ffff:/i, '') : null;

    const callCtx = {
      dbCallId: crypto.randomUUID(),
      direction: 'inbound',
      callId,
      localTag,
      callerNumber: callerUser,
      dialedNumber: route.phoneRow.phone_number || dialedUser,
      user: route.user,
      agent: route.agent,
      customTools,
      flowId: loadedFlowId,
      flowPrompt,
      flowFirstMessage,
      flowTransferNumber,
      inboundTransport: isTcp ? 'TCP' : 'UDP',
      inboundSocket: isTcp ? (rinfo?.socket || null) : null,
      inboundRemoteIp: cleanRemoteIp,
      inboundRemotePort: rinfo?.port || 5060,
      inboundRouteSet: buildRouteSetFromRecordRoutes(msg.recordRoutes),
      geminiModel,
      audioTier: audioTierInfo.tier,
      audioTierLabel: audioTierInfo.tierLabel,
      lowConfig: audioTierInfo.lowConfig || null,
      voiceName,
      ratePerMinute: audioTierInfo.ratePerMinute,
      codec: sdpInfo.chosenCodec,
      remoteRtpIp: sdpInfo.remoteIp,
      remoteRtpPort: sdpInfo.remotePort,
      localRtpPort,
      rtpSock,
      ws: null,
      wsReady: false,
      outG711Queue: [],
      outG711Offset: 0,
      inPcmBuffer: [],
      inPcmBytes: 0,
      rtpSeq: Math.floor(Math.random() * 65535),
      rtpTimestamp: Math.floor(Math.random() * 0xffffffff) >>> 0,
      rtpSsrc: crypto.randomBytes(4).readUInt32BE(0),
      startedAt: new Date(),
      answeredAt: null,
      transcriptLines: [],
      finalized: false,
      okPacket: null,
      inboundReq: msg,
      inboundSendReply: sendReply,
      pacerTimer: null,
      maxDurationTimer: null,
    };

    const contactUser = (route.phoneRow.phone_number || dialedUser || 'ai').replace(/[^\d+a-zA-Z_-]/g, '') || 'ai';
    activeCalls.set(callId, callCtx);
    sendReply(buildSipResponse(msg, 180, 'Ringing', [`Contact: <sip:${contactUser}@${PUBLIC_IP}:${SIP_PORT}${contactSuffix}>`]));

    // Inbound Pre-Call Context Webhook: query external backend (e.g. Firestore/CRM) by caller phone before AI speaks
    if (route.agent?.pre_call_webhook_url) {
      try {
        const preUrl = String(route.agent.pre_call_webhook_url).trim();
        const preBody = JSON.stringify({
          event: 'call.inbound.pre_call',
          callId: callCtx.dbCallId,
          sipCallId: callId,
          from: callerUser,
          callerNumber: callerUser,
          to: callCtx.dialedNumber,
          dialedNumber: callCtx.dialedNumber,
          agentId: route.agent.id,
          agentName: route.agent.name,
          timestamp: new Date().toISOString(),
        });
        const preHeaders = {
          'Content-Type': 'application/json',
          'User-Agent': 'CallingAI-PreCall/1.0',
          'X-Webhook-Event': 'call.inbound.pre_call',
        };
        if (route.agent.pre_call_webhook_secret) {
          const ts = Math.floor(Date.now() / 1000).toString();
          const sig = crypto
            .createHmac('sha256', String(route.agent.pre_call_webhook_secret))
            .update(`${ts}.${preBody}`)
            .digest('hex');
          preHeaders['X-Webhook-Timestamp'] = ts;
          preHeaders['X-Webhook-Signature'] = `sha256=${sig}`;
        }
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2500);
        const preRes = await fetch(preUrl, {
          method: 'POST',
          headers: preHeaders,
          body: preBody,
          signal: ctrl.signal,
        }).finally(() => clearTimeout(t));
        if (preRes.ok) {
          const preJson = await preRes.json().catch(() => null);
          if (preJson && typeof preJson === 'object') {
            const incomingVars =
              preJson.variables && typeof preJson.variables === 'object'
                ? preJson.variables
                : preJson;
            callCtx.variables = { ...(callCtx.variables || {}), ...incomingVars };
            if (preJson.contactName || incomingVars.customer_name || incomingVars.name) {
              callCtx.contactName = String(preJson.contactName || incomingVars.customer_name || incomingVars.name);
            }
            if (preJson.transferNumber || preJson.transferTo) {
              callCtx.transferNumberOverride = String(preJson.transferNumber || preJson.transferTo).trim();
            }
            if (preJson.firstMessage) {
              callCtx.firstMessageOverride = String(preJson.firstMessage).trim();
            }
            if (preJson.systemPrompt || preJson.customPrompt) {
              callCtx.customPrompt = String(preJson.systemPrompt || preJson.customPrompt).trim();
            }
            console.log(`🔗 [Inbound Pre-Call Webhook] Enriched caller ${callerUser} with ${Object.keys(incomingVars).length} field(s)`);
          }
        } else {
          console.warn(`⚠️ [Inbound Pre-Call Webhook] HTTP ${preRes.status} from ${preUrl}`);
        }
      } catch (preErr) {
        console.warn(`⚠️ [Inbound Pre-Call Webhook] Skipped (${preErr?.message || 'timeout'})`);
      }
    }

    attachMediaAndGemini(callCtx, geminiCfg.apiKey, () => {
      callCtx.answeredAt = new Date();
      console.log(`✅ [Gemini Live] Setup complete -> Answering SIP [${callCtx.inboundTransport}] Call-ID=${callId} on RTP port ${localRtpPort} (CustomTools=${customTools.length})`);
      dispatchDeveloperWebhooks(callCtx.user?.id, 'call.answered', {
        callId: callCtx.dbCallId,
        sipCallId: callId,
        direction: 'inbound',
        from: callerUser,
        to: callCtx.dialedNumber,
        agentId: route.agent.id,
        agentName: route.agent.name,
        audioTier: audioTierInfo.tier,
        ratePerMinute: audioTierInfo.ratePerMinute,
      });
      const answerSdp = buildSdp(PUBLIC_IP, localRtpPort, callCtx.codec);
      const okPacket = buildSipResponse(
        msg,
        200,
        'OK',
        [
          `Contact: <sip:${contactUser}@${PUBLIC_IP}:${SIP_PORT}${contactSuffix}>`,
          'Content-Type: application/sdp',
        ],
        answerSdp
      );
      callCtx.okPacket = okPacket;
      sendReply(okPacket);
    });
  } catch (err) {
    console.error(`❌ [SIP INVITE Error] Call-ID=${callId}:`, err);
    sendReply(buildSipResponse(msg, 500, 'Server Internal Error'));
    cleanupCall(callId, 'invite-error', 'failed');
  }
}

// ─── Outbound SIP INVITE Caller (TryVox SIP Trunk -> PSTN Phone) ────────────
function sendOutboundInvitePacket(callCtx, authHeader = null) {
  callCtx.cseq += 1;
  callCtx.lastBranch = 'z9hG4bK' + crypto.randomBytes(8).toString('hex');
  const sdp = buildSdp(PUBLIC_IP, callCtx.localRtpPort, null);
  const sdpBuf = Buffer.from(sdp, 'utf8');

  const lines = [
    `INVITE ${callCtx.requestUri} SIP/2.0`,
    `Via: SIP/2.0/UDP ${PUBLIC_IP}:${SIP_PORT};rport;branch=${callCtx.lastBranch}`,
    'Max-Forwards: 70',
    `From: ${callCtx.fromHeader}`,
    `To: ${callCtx.toHeader}`,
    `Call-ID: ${callCtx.callId}`,
    `CSeq: ${callCtx.cseq} INVITE`,
    `Contact: <sip:${callCtx.contactUser}@${PUBLIC_IP}:${SIP_PORT}>`,
    `P-Asserted-Identity: <sip:${callCtx.callerIdClean}@${callCtx.proxyHost}>`,
    'Allow: INVITE, ACK, CANCEL, OPTIONS, BYE',
    'User-Agent: Gemini-SIP-Bridge/1.0',
    'Content-Type: application/sdp',
  ];
  if (authHeader) lines.push(authHeader);
  lines.push(`Content-Length: ${sdpBuf.length}`);

  const packet = Buffer.concat([Buffer.from(lines.join('\r\n') + '\r\n\r\n', 'utf8'), sdpBuf]);
  udpServer.send(packet, callCtx.proxyPort, callCtx.proxyIp, (err) => {
    if (err) console.error(`❌ [SIP OUTBOUND] Send INVITE error:`, err.message);
  });
}

function buildRouteSetFromRecordRoutes(recordRoutes) {
  const items = [];
  for (const rr of recordRoutes || []) {
    const matches = rr.match(/(?:[^,<]*<[^>]+>[^,]*)|[^,]+/g) || [];
    for (const part of matches) {
      const trimmed = part.trim();
      if (trimmed) items.push(trimmed);
    }
  }
  return items.reverse();
}

function sendOutboundAck(callCtx, responseMsg, isFinal200 = false) {
  const ackUri = (isFinal200 && responseMsg.contact)
    ? extractUriFromAngle(responseMsg.contact)
    : callCtx.requestUri;
  const branch = isFinal200
    ? 'z9hG4bK' + crypto.randomBytes(8).toString('hex')
    : callCtx.lastBranch;
  const cseqNum = parseInt(responseMsg.cseq, 10) || callCtx.cseq;

  const routeSet = isFinal200
    ? (callCtx.routeSet && callCtx.routeSet.length > 0
        ? callCtx.routeSet
        : buildRouteSetFromRecordRoutes(responseMsg.recordRoutes))
    : [];

  const lines = [
    `ACK ${ackUri} SIP/2.0`,
    `Via: SIP/2.0/UDP ${PUBLIC_IP}:${SIP_PORT};rport;branch=${branch}`,
    'Max-Forwards: 70',
  ];
  for (const route of routeSet) {
    lines.push(`Route: ${route}`);
  }
  lines.push(
    `From: ${callCtx.fromHeader}`,
    `To: ${responseMsg.to || callCtx.toHeader}`,
    `Call-ID: ${callCtx.callId}`,
    `CSeq: ${cseqNum} ACK`,
    `Contact: <sip:${callCtx.contactUser}@${PUBLIC_IP}:${SIP_PORT}>`,
    'User-Agent: Gemini-SIP-Bridge/1.0',
    'Content-Length: 0',
    '',
    ''
  );

  if (isFinal200) {
    console.log(`🤝 [SIP OUTBOUND ACK] URI=${ackUri} Routes=${routeSet.length} CSeq=${cseqNum} Call-ID=${callCtx.callId}`);
  }
  udpServer.send(Buffer.from(lines.join('\r\n'), 'utf8'), callCtx.proxyPort, callCtx.proxyIp, () => {});
}

function sendOutboundCancel(callCtx) {
  const lines = [
    `CANCEL ${callCtx.requestUri} SIP/2.0`,
    `Via: SIP/2.0/UDP ${PUBLIC_IP}:${SIP_PORT};rport;branch=${callCtx.lastBranch}`,
    'Max-Forwards: 70',
    `From: ${callCtx.fromHeader}`,
    `To: ${callCtx.toHeader}`,
    `Call-ID: ${callCtx.callId}`,
    `CSeq: ${callCtx.cseq} CANCEL`,
    'User-Agent: Gemini-SIP-Bridge/1.0',
    'Content-Length: 0',
    '',
    '',
  ];
  udpServer.send(Buffer.from(lines.join('\r\n'), 'utf8'), callCtx.proxyPort, callCtx.proxyIp, () => {});
}

function sendOutboundBye(callCtx) {
  if (!callCtx.proxyIp || !callCtx.remoteToHeader) return;
  callCtx.cseq += 1;
  const byeUri = callCtx.remoteContactUri || callCtx.requestUri;
  const branch = 'z9hG4bK' + crypto.randomBytes(8).toString('hex');
  const lines = [
    `BYE ${byeUri} SIP/2.0`,
    `Via: SIP/2.0/UDP ${PUBLIC_IP}:${SIP_PORT};rport;branch=${branch}`,
    'Max-Forwards: 70',
  ];
  for (const route of (callCtx.routeSet || [])) {
    lines.push(`Route: ${route}`);
  }
  lines.push(
    `From: ${callCtx.fromHeader}`,
    `To: ${callCtx.remoteToHeader}`,
    `Call-ID: ${callCtx.callId}`,
    `CSeq: ${callCtx.cseq} BYE`,
    'User-Agent: Gemini-SIP-Bridge/1.0',
    'Content-Length: 0',
    '',
    ''
  );
  udpServer.send(Buffer.from(lines.join('\r\n'), 'utf8'), callCtx.proxyPort, callCtx.proxyIp, () => {});
}

function parseProxyHostPort(rawProxy) {
  let cleaned = String(rawProxy || '').trim();
  cleaned = cleaned.replace(/^sips?:/i, '').replace(/^\/+/, '');
  cleaned = cleaned.split(';')[0].split('/')[0].trim();
  const [host, portStr] = cleaned.split(':');
  return { host: (host || '').trim(), port: parseInt(portStr, 10) || 5060 };
}

async function initiateOutboundCall({
  userId,
  agentId,
  phoneNumberId,
  flowId,
  toNumber,
  contactName,
  variables,
  customPrompt,
  firstMessageOverride,
  webhookUrl,
  transferNumber,
}) {
  const cleanDest = String(toNumber || '').trim().replace(/[^\d+]/g, '');
  if (!cleanDest || normalizeDigits(cleanDest).length < 7) {
    throw new Error('Please enter a valid destination phone number (e.g. +919876543210).');
  }

  const userRes = await pool.query('SELECT id, email, role, credits FROM users WHERE id = $1 LIMIT 1', [userId]);
  const user = userRes.rows[0];
  if (!user) throw new Error('User not found.');

  // Load user's TryVox SIP phone number & gateway
  let phoneRow;
  if (phoneNumberId) {
    const pRes = await pool.query(
      'SELECT * FROM user_sip_phone_numbers WHERE id = $1 AND user_id = $2 LIMIT 1',
      [phoneNumberId, userId]
    );
    phoneRow = pRes.rows[0];
  } else {
    const pRes = await pool.query(
      'SELECT * FROM user_sip_phone_numbers WHERE user_id = $1 AND is_active = true ORDER BY created_at ASC LIMIT 1',
      [userId]
    );
    phoneRow = pRes.rows[0];
  }
  if (!phoneRow) throw new Error('No TryVox SIP phone number configured. Add one in Phone Numbers first.');

  let gwRow;
  if (phoneRow.gateway_id) {
    const gRes = await pool.query('SELECT * FROM user_sip_gateways WHERE id = $1 LIMIT 1', [phoneRow.gateway_id]);
    gwRow = gRes.rows[0];
  } else {
    const gRes = await pool.query('SELECT * FROM user_sip_gateways WHERE user_id = $1 ORDER BY is_active DESC, created_at ASC LIMIT 1', [userId]);
    gwRow = gRes.rows[0];
  }
  if (!gwRow || !gwRow.proxy || !gwRow.username || !gwRow.password) {
    throw new Error('No TryVox SIP gateway credentials found for this phone number.');
  }

  // Load Gemini AI Agent
  const targetAgentId = agentId || phoneRow.agent_id;
  let agentRow;
  if (targetAgentId) {
    const aRes = await pool.query('SELECT * FROM agents WHERE id = $1 AND user_id = $2 LIMIT 1', [targetAgentId, userId]);
    agentRow = aRes.rows[0];
  } else {
    const aRes = await pool.query('SELECT * FROM agents WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [userId]);
    agentRow = aRes.rows[0];
  }
  if (!agentRow) throw new Error('No AI Agent found. Create a Gemini AI Agent first.');

  const geminiCfg = await getAdminGeminiConfig();
  if (!geminiCfg.apiKey) {
    throw new Error('Admin Gemini API key is not configured in Admin Panel → Settings.');
  }

  const audioTierInfo = resolveAgentAudioTier(agentRow, geminiCfg);
  const userBalance = Number(user.credits) || 0;
  if (user.role !== 'admin' && userBalance < audioTierInfo.ratePerMinute) {
    throw new Error(
      `Insufficient AI calling minutes (${userBalance} min available). ${audioTierInfo.tierLabel} requires at least ${audioTierInfo.ratePerMinute} min per minute to place a call.`
    );
  }

  const { host: proxyHost, port: proxyPort } = parseProxyHostPort(gwRow.proxy);
  const proxyIp = await new Promise((resolve, reject) => {
    dns.lookup(proxyHost, { family: 4 }, (err, addr) => (err || !addr) ? reject(new Error(`Could not resolve SIP host ${proxyHost}`)) : resolve(addr));
  });

  const { sock: rtpSock, port: localRtpPort } = await allocateRtpSocket();

  const callId = `out-${crypto.randomBytes(10).toString('hex')}@${PUBLIC_IP}`;
  const localTag = crypto.randomBytes(6).toString('hex');
  const callerIdClean = phoneRow.phone_number.trim().replace(/[^\d+]/g, '');
  const fromUser = gwRow.caller_id_in_from ? callerIdClean : gwRow.username;
  const requestUri = `sip:${cleanDest}@${proxyHost}`;

  const voiceName = (agentRow.openai_voice || agentRow.eleven_labs_voice_id || 'Kore').trim();
  const geminiModel = audioTierInfo.model;
  const [{ flowId: loadedFlowId, flowPrompt, flowFirstMessage, flowTransferNumber }, customTools] = await Promise.all([
    loadAgentFlow(agentRow, flowId || null),
    loadCustomWebhookTools(user.id, agentRow.id),
  ]);
  const dbCallId = crypto.randomUUID();

  const callCtx = {
    dbCallId,
    direction: 'outbound',
    callId,
    localTag,
    cseq: 0,
    lastBranch: '',
    authAttempts: 0,
    gw: gwRow,
    proxyHost,
    proxyIp,
    proxyPort,
    requestUri,
    callerIdClean,
    contactUser: gwRow.username,
    fromHeader: `<sip:${fromUser}@${proxyHost}>;tag=${localTag}`,
    toHeader: `<sip:${cleanDest}@${proxyHost}>`,
    remoteToHeader: null,
    remoteContactUri: null,
    callerNumber: callerIdClean,
    dialedNumber: cleanDest,
    contactName: contactName || null,
    variables: variables && typeof variables === 'object' ? variables : null,
    customPrompt: customPrompt || null,
    firstMessageOverride: firstMessageOverride || null,
    webhookUrl: webhookUrl || null,
    customTools,
    user,
    agent: agentRow,
    flowId: loadedFlowId,
    flowPrompt,
    flowFirstMessage,
    flowTransferNumber,
    transferNumberOverride: transferNumber ? String(transferNumber).trim() : null,
    geminiApiKey: geminiCfg.apiKey,
    geminiModel,
    audioTier: audioTierInfo.tier,
    audioTierLabel: audioTierInfo.tierLabel,
    lowConfig: audioTierInfo.lowConfig || null,
    voiceName,
    ratePerMinute: audioTierInfo.ratePerMinute,
    codec: 0,
    remoteRtpIp: null,
    remoteRtpPort: 0,
    localRtpPort,
    rtpSock,
    ws: null,
    wsReady: false,
    outG711Queue: [],
    outG711Offset: 0,
    inPcmBuffer: [],
    inPcmBytes: 0,
    rtpSeq: Math.floor(Math.random() * 65535),
    rtpTimestamp: Math.floor(Math.random() * 0xffffffff) >>> 0,
    rtpSsrc: crypto.randomBytes(4).readUInt32BE(0),
    startedAt: new Date(),
    answeredAt: null,
    status: 'dialing',
    transcriptLines: [],
    finalized: false,
    pacerTimer: null,
    maxDurationTimer: null,
    ringTimeoutTimer: null,
  };

  activeCalls.set(callId, callCtx);

  // Ring timeout: cancel after 45 seconds if unanswered
  callCtx.ringTimeoutTimer = setTimeout(() => {
    if (activeCalls.has(callId) && !callCtx.answeredAt) {
      console.log(`⏰ [SIP OUTBOUND] Ring timeout for ${cleanDest} (Call-ID=${callId})`);
      sendOutboundCancel(callCtx);
      cleanupCall(callId, 'no-answer', 'no-answer');
    }
  }, 45_000);

  console.log(`📤 [SIP OUTBOUND INVITE] ${callerIdClean} -> ${cleanDest} via ${gwRow.proxy} (${gwRow.username}) | Agent: ${agentRow.name} (${voiceName}) | ${audioTierInfo.tierLabel} (${audioTierInfo.ratePerMinute}x) | CustomTools=${customTools.length}`);
  sendOutboundInvitePacket(callCtx);

  dispatchDeveloperWebhooks(
    user.id,
    'call.started',
    {
      callId: dbCallId,
      sipCallId: callId,
      direction: 'outbound',
      from: callerIdClean,
      to: cleanDest,
      contactName: contactName || null,
      agentId: agentRow.id,
      agentName: agentRow.name,
      audioTier: audioTierInfo.tier,
      ratePerMinute: audioTierInfo.ratePerMinute,
      variables: callCtx.variables,
    },
    callCtx.webhookUrl
  );

  return {
    success: true,
    callId,
    dbCallId,
    status: 'dialing',
    from: callerIdClean,
    to: cleanDest,
    agent: agentRow.name,
    voice: voiceName,
    model: geminiModel,
    audioTier: audioTierInfo.tier,
    audioTierLabel: audioTierInfo.tierLabel,
    ratePerMinute: audioTierInfo.ratePerMinute,
  };
}

// ─── Human Dialer Mode (Browser Mic <-> SIP/RTP, 1 credit/min, DTMF, Hold, Transfer) ───
function sendHumanEvent(callCtx, payload) {
  try {
    if (callCtx?.humanWs && callCtx.humanWs.readyState === WebSocket.OPEN) {
      callCtx.humanWs.send(JSON.stringify(payload));
    }
  } catch {}
}

function sendSipDtmfInfo(callCtx, digit) {
  const cleanDigit = String(digit || '').trim().slice(0, 1);
  if (!/^[0-9*#A-D]$/i.test(cleanDigit)) return;
  if (!callCtx || !callCtx.answeredAt || !callCtx.proxyIp) return;

  callCtx.cseq += 1;
  const branch = 'z9hG4bK' + crypto.randomBytes(8).toString('hex');
  const reqUri = callCtx.remoteContactUri || callCtx.requestUri;
  const body = `Signal=${cleanDigit}\r\nDuration=160\r\n`;
  const lines = [
    `INFO ${reqUri} SIP/2.0`,
    `Via: SIP/2.0/UDP ${PUBLIC_IP}:${SIP_PORT};rport;branch=${branch}`,
    'Max-Forwards: 70',
    `From: ${callCtx.fromHeader}`,
    `To: ${callCtx.remoteToHeader || callCtx.toHeader}`,
    `Call-ID: ${callCtx.callId}`,
    `CSeq: ${callCtx.cseq} INFO`,
    `Contact: <sip:${callCtx.contactUser}@${PUBLIC_IP}:${SIP_PORT}>`,
    'Content-Type: application/dtmf-relay',
    `Content-Length: ${Buffer.byteLength(body, 'utf8')}`,
    '',
    body,
  ];
  const packet = Buffer.from(lines.join('\r\n'), 'utf8');
  udpServer.send(packet, callCtx.proxyPort, callCtx.proxyIp, () => {});
  console.log(`🔢 [Human Dialer DTMF] Sent '${cleanDigit}' for Call-ID=${callCtx.callId}`);
}

function attachHumanDialerMedia(callCtx) {
  const { callId, rtpSock } = callCtx;
  const silenceByte = callCtx.codec === 8 ? 0xd5 : 0xff;

  // Balance-based max duration safety cap
  const balance = Number(callCtx.user?.credits) || 0;
  const maxSec = callCtx.user?.role === 'admin'
    ? 3600
    : Math.max(60, Math.min(3600, Math.floor(balance / Math.max(0.5, callCtx.ratePerMinute || 1)) * 60));

  callCtx.maxDurationTimer = setTimeout(() => {
    console.log(`⏰ [Human Dialer] Max duration (${maxSec}s) reached for Call-ID=${callId}`);
    hangupSipLeg(callCtx);
    cleanupCall(callId, 'max-duration', 'completed');
  }, maxSec * 1000);

  // Inbound RTP (Customer Phone -> Browser Speaker as 8kHz Int16LE PCM)
  rtpSock.on('message', (packet, rinfo) => {
    if (packet.length <= 12 || callCtx.transferring) return;
    if (rinfo.address !== callCtx.remoteRtpIp || rinfo.port !== callCtx.remoteRtpPort) {
      callCtx.remoteRtpIp = rinfo.address;
      callCtx.remoteRtpPort = rinfo.port;
    }
    const pt = packet[1] & 0x7f;
    if (pt !== 0 && pt !== 8) return;
    const csrcCount = packet[0] & 0x0f;
    const hasExt = (packet[0] & 0x10) !== 0;
    let headerLen = 12 + csrcCount * 4;
    if (hasExt && packet.length >= headerLen + 4) {
      headerLen += 4 + packet.readUInt16BE(headerLen + 2) * 4;
    }
    if (packet.length <= headerLen) return;

    callCtx.rtpInPackets = (callCtx.rtpInPackets || 0) + 1;
    const payload = packet.subarray(headerLen);
    recordInboundG711(callCtx, payload, pt);
    if (callCtx.onHold) return;
    if (!callCtx.humanWs || callCtx.humanWs.readyState !== WebSocket.OPEN) return;

    const decodeTable = pt === 8 ? ALAW_DECODE : ULAW_DECODE;
    const pcmOut = Buffer.allocUnsafe(payload.length * 2);
    for (let i = 0; i < payload.length; i++) {
      pcmOut.writeInt16LE(decodeTable[payload[i]], i * 2);
    }
    try {
      callCtx.humanWs.send(pcmOut, { binary: true });
    } catch {}
  });

  // Outbound 20ms RTP pacer (Browser Mic G.711 queue or Hold Music -> Customer Phone)
  callCtx.pacerTimer = setInterval(() => {
    if (!activeCalls.has(callId) || callCtx.transferring || !callCtx.remoteRtpIp || !callCtx.remoteRtpPort) return;
    let frame;
    if (callCtx.onHold) {
      frame = getHoldMusicFrame(callCtx);
    } else {
      frame = Buffer.alloc(160, silenceByte);
      if (!callCtx.muted) {
        let filled = 0;
        while (filled < 160 && callCtx.outG711Queue.length > 0) {
          const head = callCtx.outG711Queue[0];
          const avail = head.length - callCtx.outG711Offset;
          const take = Math.min(160 - filled, avail);
          head.copy(frame, filled, callCtx.outG711Offset, callCtx.outG711Offset + take);
          filled += take;
          callCtx.outG711Offset += take;
          if (callCtx.outG711Offset >= head.length) {
            callCtx.outG711Queue.shift();
            callCtx.outG711Offset = 0;
          }
        }
      }
    }

    const hdr = Buffer.alloc(12);
    hdr[0] = 0x80;
    hdr[1] = callCtx.codec & 0x7f;
    callCtx.rtpSeq = (callCtx.rtpSeq + 1) & 0xffff;
    callCtx.rtpTimestamp = (callCtx.rtpTimestamp + 160) >>> 0;
    hdr.writeUInt16BE(callCtx.rtpSeq, 2);
    hdr.writeUInt32BE(callCtx.rtpTimestamp, 4);
    hdr.writeUInt32BE(callCtx.rtpSsrc, 8);
    recordMixedTick(callCtx, frame);

    rtpSock.send(Buffer.concat([hdr, frame]), callCtx.remoteRtpPort, callCtx.remoteRtpIp, () => {});
  }, 20);

  sendHumanEvent(callCtx, {
    type: 'status',
    status: 'in-progress',
    answeredAt: callCtx.answeredAt?.toISOString() || new Date().toISOString(),
  });
  console.log(`🎙️ [Human Dialer Audio] Live 2-way RTP bridged for ${callCtx.dialedNumber} (Call-ID=${callId})`);
}

async function initiateHumanDialerCall({ userId, phoneNumberId, toNumber, contactName, employeeId, employeeName }) {
  const cleanDest = String(toNumber || '').trim().replace(/[^\d+]/g, '');
  if (!cleanDest || normalizeDigits(cleanDest).length < 7) {
    throw new Error('Please enter a valid destination phone number (e.g. +919876543210).');
  }

  const userRes = await pool.query('SELECT id, email, role, credits FROM users WHERE id = $1 LIMIT 1', [userId]);
  const user = userRes.rows[0];
  if (!user) throw new Error('User not found.');

  const adminCfg = await getAdminGeminiConfig();
  const ratePerMinute = adminCfg.humanDialerRate > 0 ? adminCfg.humanDialerRate : 1;
  const userBalance = Number(user.credits) || 0;
  if (user.role !== 'admin' && userBalance < ratePerMinute) {
    throw new Error(`Insufficient credits (${userBalance} available). Human Dialer requires at least ${ratePerMinute} credit/min.`);
  }

  let phoneRow;
  if (phoneNumberId) {
    const pRes = await pool.query(
      'SELECT * FROM user_sip_phone_numbers WHERE id = $1 AND user_id = $2 LIMIT 1',
      [phoneNumberId, userId]
    );
    phoneRow = pRes.rows[0];
  } else {
    const pRes = await pool.query(
      'SELECT * FROM user_sip_phone_numbers WHERE user_id = $1 AND is_active = true ORDER BY created_at ASC LIMIT 1',
      [userId]
    );
    phoneRow = pRes.rows[0];
  }
  if (!phoneRow) throw new Error('No SIP phone number configured. Add one in Phone Numbers first.');

  let gwRow;
  if (phoneRow.gateway_id) {
    const gRes = await pool.query('SELECT * FROM user_sip_gateways WHERE id = $1 LIMIT 1', [phoneRow.gateway_id]);
    gwRow = gRes.rows[0];
  } else {
    const gRes = await pool.query('SELECT * FROM user_sip_gateways WHERE user_id = $1 ORDER BY is_active DESC, created_at ASC LIMIT 1', [userId]);
    gwRow = gRes.rows[0];
  }
  if (!gwRow || !gwRow.proxy || !gwRow.username || !gwRow.password) {
    throw new Error('No SIP gateway credentials found for this phone number.');
  }

  const { host: proxyHost, port: proxyPort } = parseProxyHostPort(gwRow.proxy);
  const proxyIp = await new Promise((resolve, reject) => {
    dns.lookup(proxyHost, { family: 4 }, (err, addr) => (err || !addr) ? reject(new Error(`Could not resolve SIP host ${proxyHost}`)) : resolve(addr));
  });

  const { sock: rtpSock, port: localRtpPort } = await allocateRtpSocket();
  const callId = `hum-${crypto.randomBytes(10).toString('hex')}@${PUBLIC_IP}`;
  const localTag = crypto.randomBytes(6).toString('hex');
  const callerIdClean = phoneRow.phone_number.trim().replace(/[^\d+]/g, '');
  const fromUser = gwRow.caller_id_in_from ? callerIdClean : gwRow.username;
  const requestUri = `sip:${cleanDest}@${proxyHost}`;
  const dbCallId = crypto.randomUUID();

  const callCtx = {
    dbCallId,
    direction: 'outbound',
    isHumanDialer: true,
    callId,
    localTag,
    cseq: 0,
    lastBranch: '',
    authAttempts: 0,
    gw: gwRow,
    proxyHost,
    proxyIp,
    proxyPort,
    requestUri,
    callerIdClean,
    contactUser: gwRow.username,
    fromHeader: `<sip:${fromUser}@${proxyHost}>;tag=${localTag}`,
    toHeader: `<sip:${cleanDest}@${proxyHost}>`,
    remoteToHeader: null,
    remoteContactUri: null,
    callerNumber: callerIdClean,
    dialedNumber: cleanDest,
    contactName: contactName || null,
    employeeId: employeeId || null,
    employeeName: employeeName || null,
    user,
    agent: null,
    geminiModel: 'human-dialer',
    audioTier: 'human',
    audioTierLabel: 'Human Dialer',
    voiceName: 'Human',
    ratePerMinute,
    codec: 0,
    remoteRtpIp: null,
    remoteRtpPort: 0,
    localRtpPort,
    rtpSock,
    ws: null,
    humanWs: null,
    muted: false,
    onHold: false,
    wsReady: false,
    outG711Queue: [],
    outG711Offset: 0,
    inPcmBuffer: [],
    inPcmBytes: 0,
    rtpSeq: Math.floor(Math.random() * 65535),
    rtpTimestamp: Math.floor(Math.random() * 0xffffffff) >>> 0,
    rtpSsrc: crypto.randomBytes(4).readUInt32BE(0),
    startedAt: new Date(),
    answeredAt: null,
    status: 'dialing',
    transcriptLines: [],
    finalized: false,
    pacerTimer: null,
    maxDurationTimer: null,
    ringTimeoutTimer: null,
  };

  activeCalls.set(callId, callCtx);

  callCtx.ringTimeoutTimer = setTimeout(() => {
    if (activeCalls.has(callId) && !callCtx.answeredAt) {
      console.log(`⏰ [Human Dialer] Ring timeout for ${cleanDest} (Call-ID=${callId})`);
      sendOutboundCancel(callCtx);
      cleanupCall(callId, 'no-answer', 'no-answer');
    }
  }, 45_000);

  console.log(`📞 [Human Dialer INVITE] ${callerIdClean} -> ${cleanDest} via ${gwRow.proxy} (${ratePerMinute} credit/min)`);
  sendOutboundInvitePacket(callCtx);

  return {
    success: true,
    callId,
    dbCallId,
    status: 'dialing',
    from: callerIdClean,
    to: cleanDest,
    ratePerMinute,
  };
}

// ─── IVR & Voice Broadcast Engine (Approved Audio Playback + Real-Time DTMF) ─
const ivrAudioG711Cache = new Map();
const DTMF_EVENT_MAP = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '#'];

async function loadIvrAudioG711(audioId, codec) {
  const cacheKey = `${audioId}:${codec}`;
  if (ivrAudioG711Cache.has(cacheKey)) return ivrAudioG711Cache.get(cacheKey);

  const res = await fetch(`http://127.0.0.1:5000/api/ivr/audios/${encodeURIComponent(audioId)}/stream`);
  if (!res.ok) throw new Error(`Failed to fetch IVR audio ${audioId} (HTTP ${res.status})`);
  const rawBuf = Buffer.from(await res.arrayBuffer());

  const outFmt = codec === 8 ? 'alaw' : 'mulaw';
  const g711Buf = await new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
      '-i', 'pipe:0',
      '-ar', '8000',
      '-ac', '1',
      '-f', outFmt,
      'pipe:1',
    ]);
    const chunks = [];
    let errText = '';
    ff.stdout.on('data', (d) => chunks.push(d));
    ff.stderr.on('data', (d) => { errText += d.toString('utf8'); });
    ff.on('error', reject);
    ff.on('close', (code) => {
      if (code === 0 && chunks.length > 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`ffmpeg decode failed (${code}): ${errText.slice(0, 200)}`));
    });
    ff.stdin.end(rawBuf);
  });

  if (ivrAudioG711Cache.size > 40) {
    const oldest = ivrAudioG711Cache.keys().next().value;
    if (oldest) ivrAudioG711Cache.delete(oldest);
  }
  ivrAudioG711Cache.set(cacheKey, g711Buf);
  return g711Buf;
}

async function attachIvrBroadcastMedia(callCtx) {
  const { callId, rtpSock } = callCtx;
  const silenceByte = callCtx.codec === 8 ? 0xd5 : 0xff;

  if (callCtx.campaignCallId) {
    pool.query(
      `UPDATE ivr_campaign_calls SET status = 'in-progress', updated_at = NOW() WHERE id = $1`,
      [callCtx.campaignCallId]
    ).catch(() => {});
  }

  let playBuf;
  try {
    // Instant cache hit (preloaded BEFORE INVITE so audio starts within 20ms of pickup!)
    playBuf = await loadIvrAudioG711(callCtx.ivrAudioId, callCtx.codec);
  } catch (err) {
    console.error(`❌ [IVR Media] Audio load failed for Call-ID=${callId}:`, err.message);
    hangupSipLeg(callCtx);
    cleanupCall(callId, 'ivr-audio-error', 'failed');
    return;
  }

  let playOffset = 0;
  let audioDoneAt = 0;
  let hasRepeated = false;
  let actionInProgress = false;
  const hasMenuRules = callCtx.ivrMode === 'ivr' && callCtx.ivrMenu && Object.keys(callCtx.ivrMenu).length > 0;
  let hangupAfterPlayback = !hasMenuRules;
  let lastDtmfTimestamp = -1;

  // Safety max duration (5 minutes max for IVR)
  callCtx.maxDurationTimer = setTimeout(() => {
    hangupSipLeg(callCtx);
    cleanupCall(callId, 'ivr-max-duration', 'completed');
  }, 300_000);

  const handleDigitPressed = async (digit) => {
    if (actionInProgress || !hasMenuRules) return;
    const rule = callCtx.ivrMenu?.[digit];
    console.log(`🔢 [IVR DTMF] Caller pressed '${digit}' on Call-ID=${callId} -> rule=${rule ? rule.action : 'none'}`);
    if (!rule) return;

    callCtx.dtmfPressed = digit;
    callCtx.ivrActionTaken = rule.action || 'pressed';

    if (rule.action === 'repeat') {
      playOffset = 0;
      audioDoneAt = 0;
      return;
    }

    actionInProgress = true;

    if (rule.action === 'transfer_human' && rule.transferNumber) {
      if (callCtx.pacerTimer) { clearInterval(callCtx.pacerTimer); callCtx.pacerTimer = null; }
      await initiateHumanTransfer(callCtx, rule.transferNumber);
      return;
    }

    if (rule.action === 'send_whatsapp' && rule.whatsappTemplateId) {
      fetch('http://127.0.0.1:5000/api/internal/ivr/dtmf-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: callCtx.user?.id,
          campaignCallId: callCtx.campaignCallId,
          whatsappTemplateId: rule.whatsappTemplateId,
          toPhone: callCtx.dialedNumber,
          contactName: callCtx.contactName || '',
          digit,
        }),
      }).catch((e) => console.warn('[IVR WhatsApp Trigger Err]', e.message));
    }

    // Play optional secondary/confirmation audio, otherwise hang up cleanly after 600ms
    if (rule.secondaryAudioId) {
      try {
        playBuf = await loadIvrAudioG711(rule.secondaryAudioId, callCtx.codec);
        playOffset = 0;
        audioDoneAt = 0;
        hangupAfterPlayback = true;
        return;
      } catch (e) {
        console.warn('[IVR Secondary Audio Err]', e.message);
      }
    }

    setTimeout(() => {
      if (activeCalls.has(callId)) {
        hangupSipLeg(callCtx);
        cleanupCall(callId, `ivr-dtmf-${digit}-${rule.action}`, 'completed');
      }
    }, 600);
  };

  // Inbound RTP listener: decode RFC 2833 DTMF (payload type 101)
  rtpSock.on('message', (packet, rinfo) => {
    if (packet.length <= 12 || callCtx.transferring) return;
    if (rinfo.address !== callCtx.remoteRtpIp || rinfo.port !== callCtx.remoteRtpPort) {
      callCtx.remoteRtpIp = rinfo.address;
      callCtx.remoteRtpPort = rinfo.port;
    }
    const pt = packet[1] & 0x7f;
    const csrcCount = packet[0] & 0x0f;
    const hasExt = (packet[0] & 0x10) !== 0;
    let headerLen = 12 + csrcCount * 4;
    if (hasExt && packet.length >= headerLen + 4) {
      headerLen += 4 + packet.readUInt16BE(headerLen + 2) * 4;
    }
    if (packet.length <= headerLen) return;
    const payload = packet.subarray(headerLen);

    if (pt === 101 && payload.length >= 4) {
      const rtpTs = packet.readUInt32BE(4);
      const eventCode = payload[0];
      const isEnd = (payload[1] & 0x80) !== 0;
      if (isEnd && rtpTs !== lastDtmfTimestamp && eventCode < DTMF_EVENT_MAP.length) {
        lastDtmfTimestamp = rtpTs;
        handleDigitPressed(DTMF_EVENT_MAP[eventCode]);
      }
      return;
    }

    if (pt === 0 || pt === 8) {
      callCtx.rtpInPackets = (callCtx.rtpInPackets || 0) + 1;
      recordInboundG711(callCtx, payload, pt);

      // Strict AMD: ONLY hang up if explicit carrier/voicemail announcement phrases are transcribed (never cut on silence or human voice)
      if (callCtx.amdEnabled && !callCtx.amdChecked && callCtx.geminiApiKey) {
        if (!callCtx.amdInChunks) callCtx.amdInChunks = [];
        callCtx.amdInChunks.push(Buffer.from(payload));
        const totalBytes = callCtx.amdInChunks.reduce((s, b) => s + b.length, 0);
        if (totalBytes >= 32000) {
          callCtx.amdChecked = true;
          const rawG711 = Buffer.concat(callCtx.amdInChunks);
          callCtx.amdInChunks = null;
          const decodeTable = pt === 8 ? ALAW_DECODE : ULAW_DECODE;
          const pcm8k = Buffer.allocUnsafe(rawG711.length * 2);
          for (let i = 0; i < rawG711.length; i++) {
            pcm8k.writeInt16LE(decodeTable[rawG711[i]], i * 2);
          }
          const wavBuf = buildWavFromPcm16(pcm8k, 8000);
          fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(callCtx.geminiApiKey)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{
                  role: 'user',
                  parts: [
                    { inlineData: { mimeType: 'audio/wav', data: wavBuf.toString('base64') } },
                    { text: 'Transcribe the exact spoken words in this 4-second phone audio. If silence or unclear, reply SILENCE.' },
                  ],
                }],
                generationConfig: { temperature: 0, maxOutputTokens: 40 },
              }),
            }
          )
            .then((r) => r.json())
            .then((j) => {
              const transcript = String(j?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim().toLowerCase();
              const isCarrierVoicemail =
                /(switched off|not reachable|out of coverage|currently unavailable|leave a message|after the tone|mailbox is full|number you have dialed|स्विच ऑफ|पहुंच से बाहर|व्यस्त है)/.test(transcript);
              if (isCarrierVoicemail && activeCalls.has(callId)) {
                console.log(`📵 [AMD Carrier/Voicemail Confirmed] "${transcript}" -> Hanging up ${callCtx.dialedNumber} (Call-ID=${callId})`);
                callCtx.amdDetected = true;
                hangupSipLeg(callCtx);
                cleanupCall(callId, 'amd-voicemail', 'voicemail');
              }
            })
            .catch(() => {});
        }
      }
    }
  });

  // 20ms RTP audio pacer (fires first packet immediately on pickup!)
  const sendIvrTick = () => {
    if (!activeCalls.has(callId) || callCtx.transferring || !callCtx.remoteRtpIp || !callCtx.remoteRtpPort) return;

    const frame = Buffer.alloc(160, silenceByte);
    if (playOffset < playBuf.length) {
      const take = Math.min(160, playBuf.length - playOffset);
      playBuf.copy(frame, 0, playOffset, playOffset + take);
      playOffset += take;
    } else {
      if (!audioDoneAt) audioDoneAt = Date.now();
      const elapsedAfterAudio = Date.now() - audioDoneAt;
      if (hangupAfterPlayback) {
        if (elapsedAfterAudio >= 300) {
          hangupSipLeg(callCtx);
          cleanupCall(callId, 'ivr-audio-complete', 'completed');
          return;
        }
      } else if (!actionInProgress) {
        const timeoutMs = (Number(callCtx.dtmfTimeoutSec) || 10) * 1000;
        if (elapsedAfterAudio >= timeoutMs) {
          if (callCtx.repeatOnTimeout && !hasRepeated) {
            hasRepeated = true;
            playOffset = 0;
            audioDoneAt = 0;
          } else {
            hangupSipLeg(callCtx);
            cleanupCall(callId, 'ivr-no-input-timeout', 'completed');
            return;
          }
        }
      }
    }

    const hdr = Buffer.alloc(12);
    hdr[0] = 0x80;
    hdr[1] = callCtx.codec & 0x7f;
    callCtx.rtpSeq = (callCtx.rtpSeq + 1) & 0xffff;
    callCtx.rtpTimestamp = (callCtx.rtpTimestamp + 160) >>> 0;
    hdr.writeUInt16BE(callCtx.rtpSeq, 2);
    hdr.writeUInt32BE(callCtx.rtpTimestamp, 4);
    hdr.writeUInt32BE(callCtx.rtpSsrc, 8);
    recordMixedTick(callCtx, frame);

    rtpSock.send(Buffer.concat([hdr, frame]), callCtx.remoteRtpPort, callCtx.remoteRtpIp, () => {});
  };

  sendIvrTick();
  callCtx.pacerTimer = setInterval(sendIvrTick, 20);

  console.log(`📢 [IVR Playback] Started INSTANTLY (${callCtx.ivrMode}) for ${callCtx.dialedNumber} | audio=${callCtx.ivrAudioId} | dur=~${Math.round(playBuf.length / 8000)}s`);
}

async function initiateIvrBroadcastCall({
  userId,
  phoneNumberId,
  toNumber,
  contactName,
  campaignId,
  campaignCallId,
  mode,
  audioId,
  ivrMenu,
  repeatOnTimeout,
  dtmfTimeoutSec,
  amdEnabled = false,
}) {
  let cleanDest = String(toNumber || '').trim().replace(/[^\d+]/g, '');
  const destDigits = cleanDest.replace(/\D/g, '');
  if (destDigits.length === 10) cleanDest = `+91${destDigits}`;
  else if (destDigits.length >= 11 && !cleanDest.startsWith('+')) cleanDest = `+${destDigits}`;
  if (!cleanDest || normalizeDigits(cleanDest).length < 7) {
    throw new Error('Invalid destination phone number.');
  }

  const userRes = await pool.query('SELECT id, email, role, credits FROM users WHERE id = $1 LIMIT 1', [userId]);
  const user = userRes.rows[0];
  if (!user) throw new Error('User not found.');

  const adminCfg = await getAdminGeminiConfig();
  const ratePerMinute = adminCfg.ivrBroadcastRate > 0 ? adminCfg.ivrBroadcastRate : 1;
  const userBalance = Number(user.credits) || 0;
  if (user.role !== 'admin' && userBalance < ratePerMinute) {
    throw new Error(`Insufficient credits (${userBalance} available). IVR Broadcast requires at least ${ratePerMinute} credit/min.`);
  }

  let phoneRow;
  if (phoneNumberId) {
    const pRes = await pool.query(
      'SELECT * FROM user_sip_phone_numbers WHERE id = $1 AND user_id = $2 LIMIT 1',
      [phoneNumberId, userId]
    );
    phoneRow = pRes.rows[0];
  }
  if (!phoneRow) {
    const pRes = await pool.query(
      'SELECT * FROM user_sip_phone_numbers WHERE user_id = $1 AND is_active = true ORDER BY created_at ASC LIMIT 1',
      [userId]
    );
    phoneRow = pRes.rows[0];
  }
  if (!phoneRow && (user.role === 'admin' || user.role === 'super_admin')) {
    const pRes = await pool.query(
      'SELECT * FROM user_sip_phone_numbers WHERE is_active = true ORDER BY created_at ASC LIMIT 1'
    );
    phoneRow = pRes.rows[0];
  }
  if (!phoneRow) throw new Error('No active SIP phone number configured. Select or add a Caller ID in Phone Numbers.');

  let gwRow;
  if (phoneRow.gateway_id) {
    const gRes = await pool.query('SELECT * FROM user_sip_gateways WHERE id = $1 LIMIT 1', [phoneRow.gateway_id]);
    gwRow = gRes.rows[0];
  } else {
    const gRes = await pool.query('SELECT * FROM user_sip_gateways WHERE user_id = $1 ORDER BY is_active DESC, created_at ASC LIMIT 1', [phoneRow.user_id || userId]);
    gwRow = gRes.rows[0];
  }
  if (!gwRow || !gwRow.proxy || !gwRow.username || !gwRow.password) {
    throw new Error('No SIP gateway credentials found for this phone number.');
  }

  const { host: proxyHost, port: proxyPort } = parseProxyHostPort(gwRow.proxy);
  const proxyIp = await new Promise((resolve, reject) => {
    dns.lookup(proxyHost, { family: 4 }, (err, addr) => (err || !addr) ? reject(new Error(`Could not resolve SIP host ${proxyHost}`)) : resolve(addr));
  });

  const { sock: rtpSock, port: localRtpPort } = await allocateRtpSocket();
  const callId = `ivr-${crypto.randomBytes(10).toString('hex')}@${PUBLIC_IP}`;
  const localTag = crypto.randomBytes(6).toString('hex');
  const callerIdClean = phoneRow.phone_number.trim().replace(/[^\d+]/g, '');
  const fromUser = gwRow.caller_id_in_from ? callerIdClean : gwRow.username;
  const requestUri = `sip:${cleanDest}@${proxyHost}`;
  const dbCallId = crypto.randomUUID();

  const callCtx = {
    dbCallId,
    direction: 'outbound',
    isIvrCall: true,
    ivrMode: mode === 'audio_only' ? 'audio_only' : 'ivr',
    ivrAudioId: audioId,
    ivrMenu: ivrMenu || {},
    repeatOnTimeout: repeatOnTimeout !== false,
    dtmfTimeoutSec: Number(dtmfTimeoutSec) || 10,
    campaignId: campaignId || null,
    campaignCallId: campaignCallId || null,
    dtmfPressed: null,
    ivrActionTaken: null,
    callId,
    localTag,
    cseq: 0,
    lastBranch: '',
    authAttempts: 0,
    gw: gwRow,
    proxyHost,
    proxyIp,
    proxyPort,
    requestUri,
    callerIdClean,
    contactUser: gwRow.username,
    fromHeader: `<sip:${fromUser}@${proxyHost}>;tag=${localTag}`,
    toHeader: `<sip:${cleanDest}@${proxyHost}>`,
    remoteToHeader: null,
    remoteContactUri: null,
    callerNumber: callerIdClean,
    dialedNumber: cleanDest,
    contactName: contactName || null,
    user,
    agent: null,
    geminiApiKey: adminCfg.apiKey,
    amdEnabled: Boolean(amdEnabled),
    amdChecked: false,
    amdDetected: false,
    geminiModel: 'ivr-broadcast',
    audioTier: 'ivr',
    audioTierLabel: 'IVR Broadcast',
    voiceName: 'Audio File',
    ratePerMinute,
    codec: 0,
    remoteRtpIp: null,
    remoteRtpPort: 0,
    localRtpPort,
    rtpSock,
    ws: null,
    outG711Queue: [],
    outG711Offset: 0,
    rtpSeq: Math.floor(Math.random() * 65535),
    rtpTimestamp: Math.floor(Math.random() * 0xffffffff) >>> 0,
    rtpSsrc: crypto.randomBytes(4).readUInt32BE(0),
    startedAt: new Date(),
    answeredAt: null,
    status: 'dialing',
    transcriptLines: [],
    finalized: false,
    pacerTimer: null,
    maxDurationTimer: null,
    ringTimeoutTimer: null,
  };

  activeCalls.set(callId, callCtx);

  callCtx.ringTimeoutTimer = setTimeout(() => {
    if (activeCalls.has(callId) && !callCtx.answeredAt) {
      sendOutboundCancel(callCtx);
      cleanupCall(callId, 'no-answer', 'no-answer');
    }
  }, 50_000);

  // Preload & decode G.711 audio BEFORE dialing so playback starts immediately on call pickup (0ms delay!)
  await Promise.all([
    loadIvrAudioG711(audioId, 0),
    loadIvrAudioG711(audioId, 8),
  ]);

  console.log(`📢 [IVR INVITE] ${callerIdClean} -> ${cleanDest} via ${gwRow.proxy} (${ratePerMinute} cr/min, audio=${audioId} preloaded)`);
  sendOutboundInvitePacket(callCtx);

  return { success: true, callId, dbCallId, status: 'dialing', ratePerMinute };
}

function handleOutboundResponse(msg) {
  const callCtx = activeCalls.get(msg.callId);
  if (!callCtx || callCtx.direction !== 'outbound') return;

  const code = msg.statusCode;
  if (code === 100) {
    callCtx.status = 'trying';
    return;
  }
  if (code === 180 || code === 183) {
    callCtx.status = 'ringing';
    console.log(`🔔 [SIP OUTBOUND] ${code} Ringing for ${callCtx.dialedNumber} (Call-ID=${callCtx.callId})`);
    if (callCtx.isHumanDialer) {
      sendHumanEvent(callCtx, { type: 'status', status: 'ringing' });
    }
    return;
  }

  // Handle Digest Auth Challenge (401 / 407)
  if ((code === 401 && msg.wwwAuth) || (code === 407 && msg.proxyAuth)) {
    sendOutboundAck(callCtx, msg, false);
    if (callCtx.authAttempts >= 2) {
      console.error(`❌ [SIP OUTBOUND] Authentication rejected by ${callCtx.proxyHost} (Check TryVox SIP username/password)`);
      cleanupCall(callCtx.callId, `sip-auth-failed-${code}`, 'failed');
      return;
    }
    callCtx.authAttempts += 1;
    const isProxy = code === 407;
    const challenge = isProxy ? msg.proxyAuth : msg.wwwAuth;
    const digest = buildDigestHeader(challenge, callCtx.gw.username, callCtx.gw.password, 'INVITE', callCtx.requestUri);
    const headerLine = isProxy ? `Proxy-Authorization: ${digest}` : `Authorization: ${digest}`;
    console.log(`🔐 [SIP OUTBOUND] Responding to ${code} auth challenge for ${callCtx.dialedNumber}`);
    sendOutboundInvitePacket(callCtx, headerLine);
    return;
  }

  // Call Answered! (200 OK)
  if (code === 200 && msg.cseq.toUpperCase().includes('INVITE')) {
    if (!callCtx.routeSet || callCtx.routeSet.length === 0) {
      callCtx.routeSet = buildRouteSetFromRecordRoutes(msg.recordRoutes);
    }
    sendOutboundAck(callCtx, msg, true);
    if (callCtx.answeredAt) return; // Retransmitted 200 OK already handled

    if (callCtx.ringTimeoutTimer) {
      clearTimeout(callCtx.ringTimeoutTimer);
      callCtx.ringTimeoutTimer = null;
    }

    callCtx.answeredAt = new Date();
    callCtx.status = 'in-progress';
    callCtx.remoteToHeader = msg.to || callCtx.toHeader;
    if (msg.contact) callCtx.remoteContactUri = extractUriFromAngle(msg.contact);

    const sdpInfo = parseSdp(msg.body);
    callCtx.remoteRtpIp = sdpInfo.remoteIp || callCtx.proxyIp;
    callCtx.remoteRtpPort = sdpInfo.remotePort;
    callCtx.codec = sdpInfo.chosenCodec;

    console.log(`✅ [SIP OUTBOUND ANSWERED] ${callCtx.dialedNumber} | Remote RTP ${callCtx.remoteRtpIp}:${callCtx.remoteRtpPort} (codec=${callCtx.codec})`);
    if (callCtx.isTransferLeg && callCtx.peerCallId) {
      const legA = activeCalls.get(callCtx.peerCallId);
      if (legA) {
        bridgeTransferRtp(legA, callCtx);
      } else {
        sendOutboundBye(callCtx);
        cleanupCall(callCtx.callId, 'transfer-peer-gone', 'completed');
      }
    } else if (callCtx.isHumanDialer) {
      attachHumanDialerMedia(callCtx);
    } else if (callCtx.isIvrCall) {
      attachIvrBroadcastMedia(callCtx);
    } else {
      attachMediaAndGemini(callCtx, callCtx.geminiApiKey);
    }
    return;
  }

  // Rejection / Busy / Failed (4xx, 5xx, 6xx)
  if (code >= 400 && msg.cseq.toUpperCase().includes('INVITE')) {
    sendOutboundAck(callCtx, msg, false);
    console.warn(`⚠️ [SIP OUTBOUND REJECTED] ${code} ${msg.reasonPhrase} for ${callCtx.dialedNumber}`);
    const mappedStatus = code === 486 ? 'busy' : (code === 480 || code === 408 ? 'no-answer' : 'failed');
    cleanupCall(callCtx.callId, `sip-${code}-${msg.reasonPhrase}`, mappedStatus);
  }
}

// ─── Byte-Accurate SIP-over-TCP Stream Framer (handles 1750+ byte INVITEs) ──
function attachSipTcpParser(socket, onSipMessage) {
  let buf = Buffer.alloc(0);
  const CRLF2 = Buffer.from('\r\n\r\n');

  socket.on('data', (chunk) => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);

    while (buf.length > 0) {
      // Strip leading CRLF keep-alive pings (RFC 5626 / SIP TCP keep-alive)
      let start = 0;
      while (start < buf.length && (buf[start] === 0x0d || buf[start] === 0x0a)) {
        start++;
      }
      if (start > 0) {
        buf = buf.subarray(start);
        if (buf.length === 0) break;
      }

      const headerEnd = buf.indexOf(CRLF2);
      if (headerEnd === -1) {
        if (buf.length > 65536) buf = Buffer.alloc(0);
        break;
      }

      const headerStr = buf.subarray(0, headerEnd).toString('utf8');
      const clMatch = headerStr.match(/^(?:Content-Length|l)\s*:\s*(\d+)/im);
      const cl = clMatch ? parseInt(clMatch[1], 10) : 0;
      const totalBytes = headerEnd + 4 + cl;
      if (buf.length < totalBytes) break;

      const fullMsg = buf.subarray(0, totalBytes).toString('utf8');
      buf = buf.subarray(totalBytes);
      onSipMessage(fullMsg);
    }
  });
}

// ─── Outbound SIP REGISTER Manager (TCP-first with automatic UDP fallback) ──
const registerState = new Map(); // gatewayId -> { callId, cseq, ip, port, gw, registered, lastStatus, transport, tcpSocket }

function buildRegisterPayload(state, transport, authHeader = null) {
  const { gw, callId } = state;
  state.cseq += 1;
  const branch = 'z9hG4bK' + crypto.randomBytes(8).toString('hex');
  const fromTag = crypto.randomBytes(6).toString('hex');
  const hostOnly = parseProxyHostPort(gw.proxy).host;
  const uri = `sip:${hostOnly}`;
  const isTcp = transport === 'TCP';

  const lines = [
    `REGISTER ${uri} SIP/2.0`,
    `Via: SIP/2.0/${isTcp ? 'TCP' : 'UDP'} ${PUBLIC_IP}:${SIP_PORT};rport;branch=${branch}`,
    'Max-Forwards: 70',
    `From: <sip:${gw.username}@${hostOnly}>;tag=${fromTag}`,
    `To: <sip:${gw.username}@${hostOnly}>`,
    `Call-ID: ${callId}`,
    `CSeq: ${state.cseq} REGISTER`,
    `Contact: <sip:${gw.username}@${PUBLIC_IP}:${SIP_PORT}${isTcp ? ';transport=tcp' : ''}>;expires=120`,
    'Expires: 120',
    'User-Agent: Gemini-SIP-Bridge/1.0',
  ];
  if (authHeader) lines.push(authHeader);
  lines.push('Content-Length: 0', '', '');
  return Buffer.from(lines.join('\r\n'), 'utf8');
}

function sendRegisterPacket(udpServer, state, authHeader = null) {
  const { gw, ip, port } = state;

  // Prefer persistent SIP over TCP so large (1750+ byte) inbound INVITEs never fragment on UDP
  const sendViaUdpFallback = () => {
    state.transport = 'UDP';
    const payload = buildRegisterPayload(state, 'UDP', authHeader);
    udpServer.send(payload, port, ip, (err) => {
      if (err) console.error(`❌ [SIP REGISTER UDP] Send error to ${gw.proxy}:`, err.message);
    });
  };

  if (state.tcpSocket && !state.tcpSocket.destroyed && state.tcpSocket.writable) {
    state.transport = 'TCP';
    const payload = buildRegisterPayload(state, 'TCP', authHeader);
    try {
      state.tcpSocket.write(payload);
      return;
    } catch {
      try { state.tcpSocket.destroy(); } catch {}
      state.tcpSocket = null;
    }
  }

  // Open persistent TCP connection to TryVox SIP edge for REGISTER + inbound signaling
  const sock = net.createConnection({ host: ip, port });
  sock.setKeepAlive(true, 25000);
  sock.setTimeout(10000);
  let connected = false;

  sock.on('connect', () => {
    connected = true;
    sock.setTimeout(0);
    state.tcpSocket = sock;
    state.transport = 'TCP';
    const payload = buildRegisterPayload(state, 'TCP', authHeader);
    sock.write(payload);
  });

  attachSipTcpParser(sock, (fullMsg) => {
    handleSipMessage(
      fullMsg,
      (replyBuf) => {
        if (!sock.destroyed && sock.writable) sock.write(replyBuf);
      },
      udpServer,
      { address: ip, port, transport: 'TCP', socket: sock }
    );
  });

  sock.on('timeout', () => {
    if (!connected) {
      console.warn(`⚠️ [SIP REGISTER TCP] Connect timeout to ${ip}:${port}, falling back to UDP`);
      sock.destroy();
      sendViaUdpFallback();
    }
  });

  sock.on('error', (err) => {
    if (state.tcpSocket === sock) state.tcpSocket = null;
    if (!connected) {
      console.warn(`⚠️ [SIP REGISTER TCP] Error connecting to ${ip}:${port} (${err.message}), falling back to UDP`);
      sendViaUdpFallback();
    }
  });

  sock.on('close', () => {
    if (state.tcpSocket === sock) state.tcpSocket = null;
  });
}

async function syncAndRegisterGateways(udpServer) {
  try {
    const res = await pool.query('SELECT * FROM user_sip_gateways WHERE register = true');
    for (const gw of res.rows) {
      if (!gw.proxy || !gw.username || !gw.password) continue;
      const { host, port } = parseProxyHostPort(gw.proxy);
      if (!host) continue;

      dns.lookup(host, { family: 4 }, (err, address) => {
        if (err || !address) {
          console.warn(`⚠️ [SIP REGISTER] Could not resolve ${host}:`, err?.message);
          return;
        }
        let st = registerState.get(gw.id);
        if (!st) {
          st = {
            callId: `reg-${crypto.randomBytes(6).toString('hex')}@${PUBLIC_IP}`,
            cseq: 0,
            ip: address,
            port,
            gw,
            registered: false,
            lastStatus: 'pending',
            transport: 'TCP',
            tcpSocket: null,
          };
          registerState.set(gw.id, st);
        } else {
          st.ip = address;
          st.port = port;
          st.gw = gw;
        }
        sendRegisterPacket(udpServer, st);
      });
    }
  } catch (err) {
    console.warn('⚠️ [SIP REGISTER] Sync error:', err.message);
  }
}

// ─── Unified SIP Message Dispatcher ─────────────────────────────────────────
function handleSipMessage(raw, sendReply, udpServer, rinfo = null) {
  const msg = parseSipMessage(raw);

  if (msg.isResponse) {
    if (msg.cseq.toUpperCase().includes('REGISTER')) {
      for (const st of registerState.values()) {
        if (st.callId === msg.callId) {
          if (msg.statusCode === 401 && msg.wwwAuth) {
            const hostOnly = parseProxyHostPort(st.gw.proxy).host;
            const digest = buildDigestHeader(msg.wwwAuth, st.gw.username, st.gw.password, 'REGISTER', `sip:${hostOnly}`);
            sendRegisterPacket(udpServer, st, `Authorization: ${digest}`);
          } else if (msg.statusCode === 407 && msg.proxyAuth) {
            const hostOnly = parseProxyHostPort(st.gw.proxy).host;
            const digest = buildDigestHeader(msg.proxyAuth, st.gw.username, st.gw.password, 'REGISTER', `sip:${hostOnly}`);
            sendRegisterPacket(udpServer, st, `Proxy-Authorization: ${digest}`);
          } else if (msg.statusCode === 200) {
            st.registered = true;
            st.lastStatus = '200 OK';
            console.log(`✅ [SIP REGISTER ${st.transport || 'UDP'}] Registered ${st.gw.username}@${st.gw.proxy} (200 OK)`);
          } else if (msg.statusCode >= 400) {
            st.registered = false;
            st.lastStatus = `${msg.statusCode} ${msg.reasonPhrase}`;
            console.warn(`⚠️ [SIP REGISTER] Failed for ${st.gw.username}@${st.gw.proxy}: SIP ${msg.statusCode} ${msg.reasonPhrase}`);
          }
          break;
        }
      }
      return;
    }

    if (activeCalls.has(msg.callId)) {
      handleOutboundResponse(msg);
    }
    return;
  }

  if (!msg.isResponse && msg.method && msg.method !== 'REGISTER' && msg.method !== 'INVITE' && !(msg.method === 'OPTIONS' && msg.requestUri === 'sip:1@1')) {
    const tr = rinfo?.transport || 'UDP';
    console.log(`📥 [SIP REQ ${tr}] ${msg.method} ${msg.requestUri} | From=${msg.from} | To=${msg.to} | Call-ID=${msg.callId}${rinfo ? ` | Src=${rinfo.address}:${rinfo.port}` : ''}`);
  }

  switch (msg.method) {
    case 'OPTIONS':
      sendReply(buildSipResponse(msg, 200, 'OK', ['Allow: INVITE, ACK, CANCEL, OPTIONS, BYE']));
      break;
    case 'INVITE':
      handleInvite(msg, sendReply, rinfo);
      break;
    case 'ACK':
      console.log(`🤝 [SIP ACK] Call-ID=${msg.callId}`);
      break;
    case 'BYE':
      sendReply(buildSipResponse(msg, 200, 'OK'));
      cleanupCall(msg.callId, 'remote-bye', 'completed');
      break;
    case 'CANCEL':
      sendReply(buildSipResponse(msg, 200, 'OK'));
      cleanupCall(msg.callId, 'remote-cancel', 'no-answer');
      break;
    default:
      if (msg.method) sendReply(buildSipResponse(msg, 405, 'Method Not Allowed'));
  }
}

// ─── Start UDP + TCP SIP Listeners (5060) & Local Control HTTP API (5061) ───
const udpServer = dgram.createSocket('udp4');

udpServer.on('message', (buf, rinfo) => {
  const raw = buf.toString('utf8');
  if (raw.trim().length < 8) return;
  handleSipMessage(
    raw,
    (replyBuf) => udpServer.send(replyBuf, rinfo.port, rinfo.address),
    udpServer,
    rinfo
  );
});

udpServer.on('error', (err) => console.error('❌ [SIP UDP Error]:', err));

udpServer.bind(SIP_PORT, '0.0.0.0', () => {
  console.log(`🚀 [Gemini SIP Bridge] Listening on UDP ${PUBLIC_IP}:${SIP_PORT} (RTP ${RTP_MIN_PORT}-${RTP_MAX_PORT})`);
  refreshAllowedInboundCache();
  setInterval(() => refreshAllowedInboundCache(), 30_000);
  syncAndRegisterGateways(udpServer);
  setInterval(() => syncAndRegisterGateways(udpServer), 60_000);
});

const tcpServer = net.createServer((socket) => {
  socket.setKeepAlive(true, 25000);
  const remoteIp = String(socket.remoteAddress || '').replace(/^::ffff:/i, '');
  const remotePort = socket.remotePort || 5060;
  attachSipTcpParser(socket, (fullMsg) => {
    handleSipMessage(
      fullMsg,
      (replyBuf) => {
        if (!socket.destroyed && socket.writable) socket.write(replyBuf);
      },
      udpServer,
      { address: remoteIp, port: remotePort, transport: 'TCP', socket }
    );
  });
  socket.on('error', () => {});
});

tcpServer.listen(SIP_PORT, '0.0.0.0', () => {
  console.log(`🚀 [Gemini SIP Bridge] Listening on TCP ${PUBLIC_IP}:${SIP_PORT}`);
});

// Internal HTTP Control Server (127.0.0.1:5061 only - called by Express backend)
const controlServer = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'GET' && req.url === '/health') {
    const callsSummary = Array.from(activeCalls.values())
      .filter((c) => !c.isTransferLeg)
      .map((c) => ({
        callId: c.callId,
        dbCallId: c.dbCallId || null,
        userId: c.user?.id || null,
        direction: c.direction,
        from: c.callerNumber,
        to: c.dialedNumber,
        contactName: c.contactName || null,
        agent: c.agent?.name || (c.isHumanDialer ? 'Human Dialer' : 'AI Agent'),
        voice: c.voiceName || null,
        audioTier: c.audioTier || (c.isHumanDialer ? 'human' : 'standard'),
        isHumanDialer: Boolean(c.isHumanDialer),
        humanTakenOver: Boolean(c.humanTakenOver),
        monitorCount: c.monitorSockets ? c.monitorSockets.size : 0,
        status: c.answeredAt ? 'in-progress' : (c.status || 'ringing'),
        startedAt: c.startedAt,
        answeredAt: c.answeredAt || null,
        recentTranscript: Array.isArray(c.transcriptLines) ? c.transcriptLines.slice(-6) : [],
      }));
    const gatewaysSummary = Array.from(registerState.values()).map((st) => ({
      id: st.gw.id,
      name: st.gw.name,
      username: st.gw.username,
      proxy: st.gw.proxy,
      transport: st.transport || 'UDP',
      registered: st.registered,
      lastStatus: st.lastStatus,
    }));
    res.writeHead(200);
    res.end(JSON.stringify({ ok: true, publicIp: PUBLIC_IP, sipPort: SIP_PORT, activeCalls: callsSummary, gateways: gatewaysSummary }));
    return;
  }

  if (req.method === 'POST' && (req.url === '/call' || req.url === '/hangup' || req.url === '/dialer/call' || req.url === '/dialer/transfer' || req.url === '/ivr-call')) {
    let body = '';
    req.on('data', (chunk) => { body += chunk.toString('utf8'); });
    req.on('end', async () => {
      try {
        const data = JSON.parse(body || '{}');
        if (req.url === '/call') {
          const result = await initiateOutboundCall(data);
          res.writeHead(200);
          res.end(JSON.stringify(result));
        } else if (req.url === '/ivr-call') {
          const result = await initiateIvrBroadcastCall(data);
          res.writeHead(200);
          res.end(JSON.stringify(result));
        } else if (req.url === '/dialer/call') {
          const result = await initiateHumanDialerCall(data);
          res.writeHead(200);
          res.end(JSON.stringify(result));
        } else if (req.url === '/dialer/transfer') {
          let ctx = activeCalls.get(data.callId);
          if (!ctx) {
            for (const c of activeCalls.values()) {
              if (c.dbCallId && c.dbCallId === data.callId) {
                ctx = c;
                break;
              }
            }
          }
          if (!ctx || !ctx.answeredAt) {
            res.writeHead(404);
            res.end(JSON.stringify({ error: 'Active connected call not found for transfer' }));
            return;
          }
          await initiateHumanTransfer(ctx, data.targetNumber);
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, transferredTo: data.targetNumber }));
        } else {
          let ctx = activeCalls.get(data.callId);
          if (!ctx) {
            for (const c of activeCalls.values()) {
              if (c.dbCallId && c.dbCallId === data.callId) {
                ctx = c;
                break;
              }
            }
          }
          if (!ctx) {
            res.writeHead(404);
            res.end(JSON.stringify({ error: 'Call not found or already ended' }));
            return;
          }
          hangupSipLeg(ctx);
          cleanupCall(ctx.callId, 'user-hangup', ctx.answeredAt ? 'completed' : 'cancelled');
          res.writeHead(200);
          res.end(JSON.stringify({ success: true }));
        }
      } catch (err) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: err?.message || 'Call action failed' }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: 'Not found' }));
});

// Internal WebSocket Server for Human Dialer & Live Call Monitor / Takeover
const dialerWss = new WebSocket.Server({ noServer: true });
controlServer.on('upgrade', (request, socket, head) => {
  try {
    const parsed = new URL(request.url || '/', 'http://127.0.0.1');
    if (parsed.pathname === '/ws/monitor') {
      const callId = parsed.searchParams.get('callId') || '';
      const callCtx = activeCalls.get(callId);
      if (!callCtx) {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      dialerWss.handleUpgrade(request, socket, head, (ws) => {
        if (!callCtx.monitorSockets) callCtx.monitorSockets = new Set();
        callCtx.monitorSockets.add(ws);
        console.log(`🎧 [Live Monitor] Supervisor attached to Call-ID=${callId} (listeners=${callCtx.monitorSockets.size})`);

        try {
          ws.send(JSON.stringify({
            type: 'status',
            status: callCtx.answeredAt ? 'in-progress' : (callCtx.status || 'ringing'),
            from: callCtx.callerNumber,
            to: callCtx.dialedNumber,
            agent: callCtx.agent?.name || (callCtx.isHumanDialer ? 'Human Dialer' : 'AI Agent'),
            humanTakenOver: Boolean(callCtx.humanTakenOver),
            isHumanDialer: Boolean(callCtx.isHumanDialer),
            recentTranscript: Array.isArray(callCtx.transcriptLines) ? callCtx.transcriptLines.slice(-10) : [],
          }));
        } catch {}

        ws.on('message', (data, isBinary) => {
          if (!activeCalls.has(callId)) return;
          if (isBinary) {
            if (!callCtx.humanTakenOver || callCtx.takeoverWs !== ws || callCtx.muted) return;
            const pcmBuf = Buffer.isBuffer(data) ? data : Buffer.from(data);
            const samples = Math.floor(pcmBuf.length / 2);
            if (samples <= 0) return;
            const encode = callCtx.codec === 8 ? linearToAlaw : linearToUlaw;
            const g711 = Buffer.allocUnsafe(samples);
            for (let i = 0; i < samples; i++) {
              g711[i] = encode(pcmBuf.readInt16LE(i * 2));
            }
            if (!Array.isArray(callCtx.outG711Queue)) callCtx.outG711Queue = [];
            let queuedBytes = 0;
            for (const b of callCtx.outG711Queue) queuedBytes += b.length;
            if (queuedBytes > 2880) {
              callCtx.outG711Queue = [];
              callCtx.outG711Offset = 0;
            }
            callCtx.outG711Queue.push(g711);
            return;
          }

          try {
            const ctrl = JSON.parse(data.toString('utf8'));
            if (ctrl.type === 'takeover') {
              callCtx.humanTakenOver = true;
              callCtx.takeoverWs = ws;
              callCtx.muted = false;
              callCtx.outG711Queue = [];
              callCtx.outG711Offset = 0;
              if (callCtx.ws) {
                try { callCtx.ws.close(); } catch {}
                callCtx.ws = null;
              }
              callCtx.transcriptLines.push('[Supervisor took over live call from AI]');
              console.log(`🎙️ [Human Takeover] Supervisor took over live call Call-ID=${callId}`);
              for (const mws of callCtx.monitorSockets) {
                if (mws.readyState === WebSocket.OPEN) {
                  try { mws.send(JSON.stringify({ type: 'taken_over', humanTakenOver: true })); } catch {}
                }
              }
            } else if (ctrl.type === 'mute' && callCtx.takeoverWs === ws) {
              callCtx.muted = Boolean(ctrl.muted);
              try { ws.send(JSON.stringify({ type: 'state', muted: callCtx.muted })); } catch {}
            } else if (ctrl.type === 'hangup') {
              hangupSipLeg(callCtx);
              cleanupCall(callId, 'supervisor-hangup', callCtx.answeredAt ? 'completed' : 'cancelled');
            }
          } catch {}
        });

        ws.on('close', () => {
          if (callCtx.monitorSockets) callCtx.monitorSockets.delete(ws);
          if (callCtx.takeoverWs === ws) {
            callCtx.takeoverWs = null;
            if (activeCalls.has(callId) && callCtx.humanTakenOver) {
              hangupSipLeg(callCtx);
              cleanupCall(callId, 'supervisor-disconnected', callCtx.answeredAt ? 'completed' : 'cancelled');
            }
          }
        });
      });
      return;
    }

    if (parsed.pathname !== '/ws/dialer') {
      socket.destroy();
      return;
    }
    const callId = parsed.searchParams.get('callId') || '';
    const callCtx = activeCalls.get(callId);
    if (!callCtx || !callCtx.isHumanDialer) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    dialerWss.handleUpgrade(request, socket, head, (ws) => {
      callCtx.humanWs = ws;
      sendHumanEvent(callCtx, {
        type: 'status',
        status: callCtx.status,
        from: callCtx.callerNumber,
        to: callCtx.dialedNumber,
        answeredAt: callCtx.answeredAt ? callCtx.answeredAt.toISOString() : null,
      });

      ws.on('message', async (data, isBinary) => {
        if (!activeCalls.has(callId)) return;
        if (isBinary) {
          if (callCtx.muted || callCtx.onHold || callCtx.transferring) return;
          const pcmBuf = Buffer.isBuffer(data) ? data : Buffer.from(data);
          const samples = Math.floor(pcmBuf.length / 2);
          if (samples <= 0) return;
          const encode = callCtx.codec === 8 ? linearToAlaw : linearToUlaw;
          const g711 = Buffer.allocUnsafe(samples);
          for (let i = 0; i < samples; i++) {
            g711[i] = encode(pcmBuf.readInt16LE(i * 2));
          }
          // Cap queue depth to ~360ms to prevent audio lag accumulation
          let queuedBytes = 0;
          for (const b of callCtx.outG711Queue) queuedBytes += b.length;
          if (queuedBytes > 2880) {
            callCtx.outG711Queue = [];
            callCtx.outG711Offset = 0;
          }
          callCtx.outG711Queue.push(g711);
          return;
        }

        try {
          const ctrl = JSON.parse(data.toString('utf8'));
          if (ctrl.type === 'mute') {
            callCtx.muted = Boolean(ctrl.muted);
            sendHumanEvent(callCtx, { type: 'state', muted: callCtx.muted, onHold: callCtx.onHold });
          } else if (ctrl.type === 'hold') {
            callCtx.onHold = Boolean(ctrl.onHold);
            if (callCtx.onHold) {
              callCtx.outG711Queue = [];
              callCtx.outG711Offset = 0;
            }
            sendHumanEvent(callCtx, { type: 'state', muted: callCtx.muted, onHold: callCtx.onHold });
          } else if (ctrl.type === 'dtmf' && ctrl.digit) {
            sendSipDtmfInfo(callCtx, ctrl.digit);
          } else if (ctrl.type === 'transfer' && ctrl.targetNumber) {
            await initiateHumanTransfer(callCtx, ctrl.targetNumber);
          } else if (ctrl.type === 'hangup') {
            hangupSipLeg(callCtx);
            cleanupCall(callId, 'user-hangup', callCtx.answeredAt ? 'completed' : 'cancelled');
          }
        } catch (err) {
          sendHumanEvent(callCtx, { type: 'error', message: err?.message || 'Control action failed' });
        }
      });

      ws.on('close', () => {
        if (callCtx.humanWs === ws) {
          callCtx.humanWs = null;
        }
        // If browser tab disconnects while NOT transferring, end the call cleanly
        if (activeCalls.has(callId) && !callCtx.transferring) {
          hangupSipLeg(callCtx);
          cleanupCall(callId, 'browser-disconnected', callCtx.answeredAt ? 'completed' : 'cancelled');
        }
      });
    });
  } catch {
    try { socket.destroy(); } catch {}
  }
});

controlServer.listen(CONTROL_PORT, '127.0.0.1', () => {
  console.log(`🎛️  [Gemini SIP Bridge] Outbound control API listening on 127.0.0.1:${CONTROL_PORT}`);
});
