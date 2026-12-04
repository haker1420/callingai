import { Router, Request, Response } from 'express';
import { storage } from '../storage';
import { requireAdminPermission, checkAdminOrTeamMember } from '../middleware/admin-auth';
import { GeminiService, GEMINI_PREBUILT_VOICES, GeminiVoiceArtist } from '../services/gemini-service';

export const DEFAULT_GEMINI_VOICE_ARTISTS: GeminiVoiceArtist[] = GEMINI_PREBUILT_VOICES;

/**
 * Fetch all voices from Google Gemini using Admin's Gemini API key
 * and merge them into global_settings.gemini_voice_artists (preserving custom admin edits/toggles).
 */
export async function syncGeminiVoicesFromApi(explicitApiKey?: string): Promise<{
  artists: GeminiVoiceArtist[];
  addedCount: number;
  ttsModels: string[];
}> {
  const { voices: geminiVoices, ttsModels } = await GeminiService.fetchVoicesFromGemini(explicitApiKey);

  const existingSetting = await storage.getGlobalSetting('gemini_voice_artists');
  const existingList: GeminiVoiceArtist[] = Array.isArray(existingSetting?.value)
    ? existingSetting.value
    : [];

  const existingByVoiceKey = new Map<string, GeminiVoiceArtist>();
  for (const item of existingList) {
    if (item?.geminiVoice) {
      existingByVoiceKey.set(item.geminiVoice.toLowerCase(), item);
    }
  }

  let addedCount = 0;
  const merged: GeminiVoiceArtist[] = [...existingList];

  for (const gv of geminiVoices) {
    const key = gv.geminiVoice.toLowerCase();
    if (!existingByVoiceKey.has(key)) {
      merged.push(gv);
      existingByVoiceKey.set(key, gv);
      addedCount++;
    }
  }

  await storage.updateGlobalSetting('gemini_voice_artists', merged);
  await storage.updateGlobalSetting('gemini_voices_synced_at', new Date().toISOString());

  return { artists: merged, addedCount, ttsModels };
}

export async function getVoiceArtistsList(): Promise<GeminiVoiceArtist[]> {
  const setting = await storage.getGlobalSetting('gemini_voice_artists');
  const existing: GeminiVoiceArtist[] = Array.isArray(setting?.value) ? setting.value : [];

  // If no voices saved yet, try auto-fetching using Admin's Gemini API key (or seed all 30 Gemini voices)
  if (existing.length === 0) {
    try {
      const apiKey = await GeminiService.getApiKey();
      if (apiKey) {
        const { artists } = await syncGeminiVoicesFromApi(apiKey);
        return artists;
      }
    } catch (err: any) {
      console.warn('[VoiceArtists] Auto-sync from Gemini skipped:', err?.message);
    }
    return DEFAULT_GEMINI_VOICE_ARTISTS;
  }

  return existing;
}

export function registerVoiceArtistsRoutes(app: Router) {
  // Public/Customer Route: List active Gemini Voice Artists
  app.get('/api/voice-artists', async (_req: Request, res: Response) => {
    try {
      const allVoices = await getVoiceArtistsList();
      const activeVoices = allVoices.filter((v: any) => v.isActive !== false);
      res.json(activeVoices);
    } catch (error: any) {
      console.error('Error fetching voice artists:', error);
      res.json(DEFAULT_GEMINI_VOICE_ARTISTS);
    }
  });

  // Public/Customer Route: List the 2 approved Voice AI Audio Quality tiers & per-minute rates
  app.get('/api/voice-artists/audio-tiers', async (_req: Request, res: Response) => {
    try {
      const tiers = await GeminiService.getAudioTiers();
      res.json(tiers);
    } catch (error: any) {
      console.error('Error fetching audio tiers:', error);
      res.status(500).json({ error: 'Failed to load audio quality tiers' });
    }
  });

  // Real Voice Test Route: Synthesize up to 50 characters using Admin's Gemini API key
  app.post('/api/voice-artists/preview', async (req: Request, res: Response) => {
    try {
      const { voiceName, voiceId, text } = req.body || {};
      const sampleText = typeof text === 'string' && text.trim().length > 0
        ? text.trim()
        : 'Hello! I am your AI calling assistant.';

      if (sampleText.length > 50) {
        return res.status(400).json({
          error: 'Voice test is limited to 50 characters maximum.',
        });
      }

      // Resolve voiceId or voiceName to the actual Gemini prebuilt voice identifier
      let resolvedVoiceName = (voiceName || voiceId || 'Puck').toString().trim();
      const allVoices = await getVoiceArtistsList();
      const matched = allVoices.find(
        (v) =>
          v.id.toLowerCase() === resolvedVoiceName.toLowerCase() ||
          v.geminiVoice.toLowerCase() === resolvedVoiceName.toLowerCase() ||
          v.name.toLowerCase() === resolvedVoiceName.toLowerCase()
      );
      if (matched) {
        resolvedVoiceName = matched.geminiVoice;
      }

      const { audioBuffer, contentType, modelUsed } = await GeminiService.synthesizeSpeech(
        resolvedVoiceName,
        sampleText
      );

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', audioBuffer.length.toString());
      res.setHeader('X-Gemini-Voice', resolvedVoiceName);
      res.setHeader('X-Gemini-TTS-Model', modelUsed);
      res.setHeader('Cache-Control', 'no-store');
      return res.send(audioBuffer);
    } catch (error: any) {
      console.error('[VoicePreview] Gemini TTS synthesis error:', error);
      return res.status(400).json({
        error: error?.message || 'Failed to synthesize Gemini voice preview.',
      });
    }
  });

  // Admin Route: Get all voice artists + sync status
  app.get('/api/admin/voice-artists', checkAdminOrTeamMember, requireAdminPermission('settings', 'system_settings', 'read'), async (_req: Request, res: Response) => {
    try {
      const allVoices = await getVoiceArtistsList();
      res.json(allVoices);
    } catch (error: any) {
      console.error('Error fetching admin voice artists:', error);
      res.status(500).json({ error: 'Failed to load voice artists' });
    }
  });

  // Admin Route: Auto-fetch & sync all voices from Google Gemini API using Admin's Gemini API key
  app.post('/api/admin/voice-artists/sync', checkAdminOrTeamMember, requireAdminPermission('settings', 'system_settings', 'update'), async (_req: Request, res: Response) => {
    try {
      const { artists, addedCount, ttsModels } = await syncGeminiVoicesFromApi();
      res.json({
        success: true,
        total: artists.length,
        addedCount,
        ttsModels,
        artists,
      });
    } catch (error: any) {
      console.error('Error syncing Gemini voices:', error);
      res.status(400).json({
        error: error?.message || 'Failed to fetch voices from Gemini API. Check your Gemini API key in Settings.',
      });
    }
  });

  // Admin Route: Add new voice artist
  app.post('/api/admin/voice-artists', checkAdminOrTeamMember, requireAdminPermission('settings', 'system_settings', 'update'), async (req: Request, res: Response) => {
    try {
      const { name, geminiVoice, gender, language, style, description, isActive } = req.body;
      if (!name || !geminiVoice) {
        return res.status(400).json({ error: 'Name and Gemini voice identifier are required' });
      }

      const allVoices = await getVoiceArtistsList();
      const newId = geminiVoice.toLowerCase().replace(/[^a-z0-9]/g, '-') + '-' + Date.now();
      const newArtist: GeminiVoiceArtist = {
        id: newId,
        name: name.trim(),
        geminiVoice: geminiVoice.trim(),
        gender: gender || 'Neutral',
        language: language || 'Multilingual',
        style: style || 'Conversational',
        description: description || '',
        isActive: isActive !== false,
      };

      const updated = [...allVoices, newArtist];
      await storage.updateGlobalSetting('gemini_voice_artists', updated);
      res.json({ success: true, artist: newArtist, all: updated });
    } catch (error: any) {
      console.error('Error creating voice artist:', error);
      res.status(500).json({ error: error.message || 'Failed to create voice artist' });
    }
  });

  // Admin Route: Update voice artist
  app.put('/api/admin/voice-artists/:id', checkAdminOrTeamMember, requireAdminPermission('settings', 'system_settings', 'update'), async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const updates = req.body;
      const allVoices = await getVoiceArtistsList();

      const index = allVoices.findIndex((v: any) => v.id === id);
      if (index === -1) {
        return res.status(400).json({ error: 'Voice artist not found' });
      }

      allVoices[index] = { ...allVoices[index], ...updates };
      await storage.updateGlobalSetting('gemini_voice_artists', allVoices);
      res.json({ success: true, artist: allVoices[index], all: allVoices });
    } catch (error: any) {
      console.error('Error updating voice artist:', error);
      res.status(500).json({ error: error.message || 'Failed to update voice artist' });
    }
  });

  // Admin Route: Delete voice artist
  app.delete('/api/admin/voice-artists/:id', checkAdminOrTeamMember, requireAdminPermission('settings', 'system_settings', 'update'), async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const allVoices = await getVoiceArtistsList();
      const updated = allVoices.filter((v: any) => v.id !== id);

      await storage.updateGlobalSetting('gemini_voice_artists', updated);
      res.json({ success: true, all: updated });
    } catch (error: any) {
      console.error('Error deleting voice artist:', error);
      res.status(500).json({ error: error.message || 'Failed to delete voice artist' });
    }
  });
}
