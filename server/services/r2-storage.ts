import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db';

export interface R2Config {
  enabled: boolean;
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl: string;
}

export async function getR2Config(): Promise<R2Config> {
  const result = await db.execute(sql`
    SELECT key, value FROM global_settings
    WHERE key IN (
      'r2_enabled',
      'r2_account_id',
      'r2_access_key_id',
      'r2_secret_access_key',
      'r2_bucket_name',
      'r2_public_url'
    )
  `);
  const map = new Map<string, any>();
  for (const row of (result.rows || []) as Array<{ key: string; value: any }>) {
    map.set(row.key, row.value);
  }

  const accountId = String(map.get('r2_account_id') || process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = String(map.get('r2_access_key_id') || process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(map.get('r2_secret_access_key') || process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = String(map.get('r2_bucket_name') || process.env.R2_BUCKET_NAME || '').trim();
  const publicUrl = String(map.get('r2_public_url') || process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const enabledRaw = map.get('r2_enabled');
  const enabled = enabledRaw === true || enabledRaw === 'true' || (enabledRaw === undefined && Boolean(accountId && accessKeyId && secretAccessKey && bucketName));

  return {
    enabled: Boolean(enabled && accountId && accessKeyId && secretAccessKey && bucketName),
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicUrl,
  };
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeR2Path(objectKey: string): string {
  return objectKey
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function signedR2Request(
  cfg: R2Config,
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE',
  objectKey: string,
  body?: Buffer,
  contentType?: string
): Promise<Response> {
  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const cleanKey = objectKey.replace(/^\/+/, '');
  const canonicalUri = cleanKey
    ? `/${encodeURIComponent(cfg.bucketName)}/${encodeR2Path(cleanKey)}`
    : `/${encodeURIComponent(cfg.bucketName)}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const payloadHash = sha256Hex(body || Buffer.alloc(0));

  const headersToSign: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) {
    headersToSign['content-type'] = contentType;
  }

  const sortedHeaderNames = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderNames.map((k) => `${k}:${headersToSign[k]}\n`).join('');
  const signedHeaders = sortedHeaderNames.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authHeader = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const fetchHeaders: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authHeader,
  };
  if (contentType) {
    fetchHeaders['Content-Type'] = contentType;
  }

  const url = `https://${host}${canonicalUri}`;
  return fetch(url, {
    method,
    headers: fetchHeaders,
    body: body ? new Uint8Array(body) : undefined,
  });
}

export async function uploadToR2(
  objectKey: string,
  buffer: Buffer,
  contentType = 'audio/mpeg'
): Promise<{ storageUrl: string; publicUrl?: string }> {
  const cfg = await getR2Config();
  if (!cfg.enabled) {
    throw new Error('Cloudflare R2 is not configured or enabled');
  }
  const cleanKey = objectKey.replace(/^\/+/, '');
  const res = await signedR2Request(cfg, 'PUT', cleanKey, buffer, contentType);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`R2 upload failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  return {
    storageUrl: `r2://${cleanKey}`,
    publicUrl: cfg.publicUrl ? `${cfg.publicUrl}/${cleanKey}` : undefined,
  };
}

export async function fetchFromR2(objectKey: string): Promise<{ buffer: Buffer; contentType: string }> {
  const cfg = await getR2Config();
  if (!cfg.accountId || !cfg.accessKeyId || !cfg.secretAccessKey || !cfg.bucketName) {
    throw new Error('Cloudflare R2 credentials are not configured');
  }
  const cleanKey = objectKey.replace(/^r2:\/\//i, '').replace(/^\/+/, '');
  const res = await signedR2Request(cfg, 'GET', cleanKey);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`R2 download failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  const arr = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arr),
    contentType: res.headers.get('content-type') || 'audio/mpeg',
  };
}

export async function testR2Connection(): Promise<{ connected: boolean; error?: string; bucket?: string }> {
  try {
    const cfg = await getR2Config();
    if (!cfg.accountId || !cfg.accessKeyId || !cfg.secretAccessKey || !cfg.bucketName) {
      return { connected: false, error: 'Please fill in Account ID, Access Key ID, Secret Access Key, and Bucket Name first.' };
    }
    const probeKey = `_healthcheck/callingai-${Date.now()}.txt`;
    const putRes = await signedR2Request(cfg, 'PUT', probeKey, Buffer.from('ok', 'utf8'), 'text/plain');
    if (putRes.ok) {
      await signedR2Request(cfg, 'DELETE', probeKey).catch(() => {});
      return { connected: true, bucket: cfg.bucketName };
    }
    if (putRes.status === 403) {
      return {
        connected: false,
        error: `R2 returned 403 AccessDenied on upload — your R2 API Token is missing "Object Read & Write" permission for bucket "${cfg.bucketName}". Create a new token with Object Read & Write access.`,
      };
    }
    return {
      connected: false,
      error: `R2 returned HTTP ${putRes.status} — double-check Account ID, Bucket Name, and API Token permissions (Object Read & Write).`,
    };
  } catch (err: any) {
    return { connected: false, error: err?.message || 'Could not reach Cloudflare R2' };
  }
}
