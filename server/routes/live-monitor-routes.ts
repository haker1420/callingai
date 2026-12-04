import http from 'http';
import crypto from 'crypto';
import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import { Router, Request, Response } from 'express';
import WebSocket, { WebSocketServer } from 'ws';
import { authenticateToken, type AuthRequest } from '../middleware/auth';

const router = Router();
const SIP_CONTROL_PORT = Number(process.env.SIP_CONTROL_PORT || 5061);

function getMonitorEmbedSecret(): string {
  return (process.env.JWT_SECRET || 'callingai-monitor-secret') + ':embed_live_monitor';
}

export function signEmbedMonitorToken(opts: {
  userId: string;
  ttlMinutes?: number;
  supervisorLabel?: string | null;
}) {
  const ttlSec = Math.max(60, Math.min(24 * 3600, Math.round((opts.ttlMinutes || 60) * 60)));
  const exp = Date.now() + ttlSec * 1000;
  const payload = Buffer.from(
    JSON.stringify({
      uid: opts.userId,
      lbl: opts.supervisorLabel || null,
      exp,
      scope: 'live_monitor_embed',
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getMonitorEmbedSecret()).update(payload).digest('base64url');
  return {
    token: `${payload}.${sig}`,
    expiresInSeconds: ttlSec,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifyEmbedMonitorToken(rawToken: string): { userId: string; supervisorLabel?: string | null } | null {
  try {
    const parts = String(rawToken || '').split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto.createHmac('sha256', getMonitorEmbedSecret()).update(payload).digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed?.uid || parsed.scope !== 'live_monitor_embed' || Number(parsed.exp) < Date.now()) {
      return null;
    }
    return { userId: parsed.uid, supervisorLabel: parsed.lbl || null };
  } catch {
    return null;
  }
}

function extractEmbedMonitorToken(req: Request): string {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return String(req.query.token || req.body?.token || '').trim();
}

// Ephemeral in-memory monitor tokens (token -> { callId, userId, expiresAt })
const monitorTokens = new Map<string, { callId: string; userId: string; expiresAt: number }>();

function cleanupExpiredTokens() {
  const now = Date.now();
  for (const [k, v] of monitorTokens.entries()) {
    if (v.expiresAt < now) monitorTokens.delete(k);
  }
}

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
        res.on('data', (chunk) => { raw += chunk.toString('utf8'); });
        res.on('end', () => {
          try {
            resolve({ statusCode: res.statusCode || 500, data: raw ? JSON.parse(raw) : {} });
          } catch {
            resolve({ statusCode: res.statusCode || 500, data: { error: raw || 'Invalid SIP bridge response' } });
          }
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error('SIP bridge timeout')));
    req.on('error', reject);
    if (payload) req.write(bodyStr);
    req.end();
  });
}

// GET /api/live-calls — List active calls (user sees own calls, admin sees all)
router.get('/api/live-calls', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { statusCode, data } = await requestSipBridge('GET', '/health', undefined, 4000);
    if (statusCode !== 200) {
      return res.json({ calls: [] });
    }
    const allCalls: any[] = Array.isArray(data?.activeCalls) ? data.activeCalls : [];
    const isAdmin = req.userRole === 'admin' || req.userRole === 'super_admin';
    const filtered = isAdmin
      ? allCalls
      : allCalls.filter((c) => !c.userId || c.userId === req.userId);

    res.json({ calls: filtered });
  } catch (err: any) {
    res.json({ calls: [], error: err?.message });
  }
});

// POST /api/live-calls/:callId/token — Issue a short-lived WebSocket token for Silent Listen-In / Human Takeover
router.post('/api/live-calls/:callId/token', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    cleanupExpiredTokens();
    const callId = String(req.params.callId || '').trim();
    const { data } = await requestSipBridge('GET', '/health', undefined, 4000);
    const allCalls: any[] = Array.isArray(data?.activeCalls) ? data.activeCalls : [];
    const target = allCalls.find((c) => c.callId === callId || c.dbCallId === callId);
    if (!target) {
      return res.status(404).json({ error: 'Active call not found or already ended' });
    }

    const isAdmin = req.userRole === 'admin' || req.userRole === 'super_admin';
    if (!isAdmin && target.userId && target.userId !== req.userId) {
      return res.status(403).json({ error: 'Access denied for this call' });
    }

    const wsToken = crypto.randomBytes(24).toString('hex');
    monitorTokens.set(wsToken, {
      callId: target.callId,
      userId: req.userId!,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    res.json({
      success: true,
      callId: target.callId,
      wsToken,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Could not create monitor session' });
  }
});

// POST /api/live-calls/:callId/hangup — Hang up an active call from Live Monitor
router.post('/api/live-calls/:callId/hangup', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const callId = String(req.params.callId || '').trim();
    const { data } = await requestSipBridge('GET', '/health', undefined, 4000);
    const allCalls: any[] = Array.isArray(data?.activeCalls) ? data.activeCalls : [];
    const target = allCalls.find((c) => c.callId === callId || c.dbCallId === callId);
    if (!target) {
      return res.status(404).json({ error: 'Active call not found' });
    }
    const isAdmin = req.userRole === 'admin' || req.userRole === 'super_admin';
    if (!isAdmin && target.userId && target.userId !== req.userId) {
      return res.status(403).json({ error: 'Access denied' });
    }
    const { statusCode, data: hData } = await requestSipBridge('POST', '/hangup', { callId: target.callId }, 5000);
    if (statusCode < 200 || statusCode >= 300) {
      return res.status(statusCode).json({ error: hData?.error || 'Failed to hang up call' });
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Hangup failed' });
  }
});

// ─── Embeddable Live Call Monitor & Human Takeover Endpoints (/api/embed/live-calls*) ─
router.get('/api/embed/live-calls', async (req: Request, res: Response) => {
  const verified = verifyEmbedMonitorToken(extractEmbedMonitorToken(req));
  if (!verified) return res.status(401).json({ error: 'Invalid or expired embed monitor token' });
  try {
    const { statusCode, data } = await requestSipBridge('GET', '/health', undefined, 4000);
    if (statusCode !== 200) return res.json({ calls: [], supervisorLabel: verified.supervisorLabel });
    const allCalls: any[] = Array.isArray(data?.activeCalls) ? data.activeCalls : [];
    const filtered = allCalls.filter((c) => !c.userId || c.userId === verified.userId);
    res.json({ calls: filtered, supervisorLabel: verified.supervisorLabel });
  } catch (err: any) {
    res.json({ calls: [], error: err?.message });
  }
});

router.post('/api/embed/live-calls/:callId/token', async (req: Request, res: Response) => {
  const verified = verifyEmbedMonitorToken(extractEmbedMonitorToken(req));
  if (!verified) return res.status(401).json({ error: 'Invalid or expired embed monitor token' });
  try {
    cleanupExpiredTokens();
    const callId = String(req.params.callId || '').trim();
    const { data } = await requestSipBridge('GET', '/health', undefined, 4000);
    const allCalls: any[] = Array.isArray(data?.activeCalls) ? data.activeCalls : [];
    const target = allCalls.find((c) => c.callId === callId || c.dbCallId === callId);
    if (!target) return res.status(404).json({ error: 'Active call not found or already ended' });
    if (target.userId && target.userId !== verified.userId) {
      return res.status(403).json({ error: 'Access denied for this call' });
    }
    const wsToken = crypto.randomBytes(24).toString('hex');
    monitorTokens.set(wsToken, {
      callId: target.callId,
      userId: verified.userId,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    res.json({ success: true, callId: target.callId, wsToken });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Could not create monitor session' });
  }
});

router.post('/api/embed/live-calls/:callId/transfer', async (req: Request, res: Response) => {
  const verified = verifyEmbedMonitorToken(extractEmbedMonitorToken(req));
  if (!verified) return res.status(401).json({ error: 'Invalid or expired embed monitor token' });
  try {
    const callId = String(req.params.callId || '').trim();
    const targetNumber = String(req.body?.transferNumber || req.body?.transferTo || '').trim();
    if (!targetNumber) return res.status(400).json({ error: 'transferNumber is required' });
    const { data } = await requestSipBridge('GET', '/health', undefined, 4000);
    const target = (data?.activeCalls || []).find((c: any) => c.callId === callId || c.dbCallId === callId);
    if (!target) return res.status(404).json({ error: 'Active call not found' });
    if (target.userId && target.userId !== verified.userId) return res.status(403).json({ error: 'Access denied' });
    const { statusCode, data: tData } = await requestSipBridge('POST', '/dialer/transfer', { callId: target.callId, targetNumber }, 8000);
    if (statusCode < 200 || statusCode >= 300) return res.status(statusCode).json({ error: tData?.error || 'Transfer failed' });
    res.json({ success: true, callId: target.callId, transferredTo: targetNumber });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Transfer failed' });
  }
});

router.post('/api/embed/live-calls/:callId/hangup', async (req: Request, res: Response) => {
  const verified = verifyEmbedMonitorToken(extractEmbedMonitorToken(req));
  if (!verified) return res.status(401).json({ error: 'Invalid or expired embed monitor token' });
  try {
    const callId = String(req.params.callId || '').trim();
    const { data } = await requestSipBridge('GET', '/health', undefined, 4000);
    const target = (data?.activeCalls || []).find((c: any) => c.callId === callId || c.dbCallId === callId);
    if (!target) return res.status(404).json({ error: 'Active call not found' });
    if (target.userId && target.userId !== verified.userId) return res.status(403).json({ error: 'Access denied' });
    const { statusCode, data: hData } = await requestSipBridge('POST', '/hangup', { callId: target.callId }, 5000);
    if (statusCode < 200 || statusCode >= 300) return res.status(statusCode).json({ error: hData?.error || 'Failed to hang up call' });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Hangup failed' });
  }
});

// WebSocket proxy: Browser /ws/monitor?token=... <-> SIP Bridge ws://127.0.0.1:5061/ws/monitor?callId=...
const monitorProxyWss = new WebSocketServer({ noServer: true });

export function handleMonitorWebSocketUpgrade(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer
): boolean {
  const urlStr = request.url || '';
  if (!urlStr.startsWith('/ws/monitor')) return false;

  try {
    cleanupExpiredTokens();
    const parsed = new URL(urlStr, 'http://localhost');
    const token = parsed.searchParams.get('token') || '';
    const entry = monitorTokens.get(token);
    if (!entry) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return true;
    }
    monitorTokens.delete(token);

    monitorProxyWss.handleUpgrade(request, socket, head, (clientWs) => {
      const bridgeUrl = `ws://127.0.0.1:${SIP_CONTROL_PORT}/ws/monitor?callId=${encodeURIComponent(entry.callId)}`;
      const bridgeWs = new WebSocket(bridgeUrl);

      bridgeWs.on('message', (data, isBinary) => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(data, { binary: isBinary });
        }
      });

      clientWs.on('message', (data, isBinary) => {
        if (bridgeWs.readyState === WebSocket.OPEN) {
          bridgeWs.send(data, { binary: isBinary });
        }
      });

      const closeBoth = () => {
        try { if (clientWs.readyState === WebSocket.OPEN) clientWs.close(); } catch {}
        try { if (bridgeWs.readyState === WebSocket.OPEN) bridgeWs.close(); } catch {}
      };

      bridgeWs.on('close', closeBoth);
      bridgeWs.on('error', closeBoth);
      clientWs.on('close', closeBoth);
      clientWs.on('error', closeBoth);
    });
  } catch {
    try { socket.destroy(); } catch {}
  }

  return true;
}

export default router;
