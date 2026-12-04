/**
 * Google Gemini Service
 * Handles interaction with Google Gemini API models (LLM, STT, TTS)
 * Uses the Admin's configured Gemini API key (global_settings.gemini_api_key or GEMINI_API_KEY env).
 */

import { storage } from '../storage';
import { pool } from '../db';

export interface GeminiMessage {
  role: 'user' | 'model' | 'system';
  content: string;
}

export interface GeminiVoiceArtist {
  id: string;
  name: string;
  geminiVoice: string;
  gender: 'Female' | 'Male' | 'Neutral';
  language: string;
  style: string;
  pitch?: string;
  description: string;
  isActive: boolean;
}

export interface GeminiAudioQualityTier {
  id: 'low' | 'standard' | 'hd';
  modelId: string;
  label: string;
  shortLabel: string;
  engineLabel: string;
  ratePerMinute: number;
  rateBadge: string;
  description: string;
  recommended?: boolean;
}

export const LOW_COST_PIPELINE_MODEL = 'low-cost-pipeline';
export const DEFAULT_STANDARD_GEMINI_MODEL = 'gemini-2.5-flash-native-audio-latest';
export const DEFAULT_HD_GEMINI_MODEL = 'gemini-3.8-live';

/**
 * Complete catalog of Google Gemini Studio / TTS Prebuilt Voices (30 official voices)
 */
export const GEMINI_PREBUILT_VOICES: GeminiVoiceArtist[] = [
  { id: 'zephyr', name: 'Zephyr', geminiVoice: 'Zephyr', gender: 'Female', language: 'Multilingual', style: 'Bright', pitch: 'Higher', description: 'Bright, clear, higher-pitched female voice great for warm greetings', isActive: true },
  { id: 'puck', name: 'Puck', geminiVoice: 'Puck', gender: 'Male', language: 'Multilingual', style: 'Upbeat', pitch: 'Middle', description: 'Upbeat, lively, energetic male voice ideal for sales & outreach', isActive: true },
  { id: 'charon', name: 'Charon', geminiVoice: 'Charon', gender: 'Male', language: 'Multilingual', style: 'Informative', pitch: 'Lower', description: 'Calm, informative, lower-pitched male voice for advisory & support', isActive: true },
  { id: 'kore', name: 'Kore', geminiVoice: 'Kore', gender: 'Female', language: 'Multilingual', style: 'Firm', pitch: 'Middle', description: 'Firm, confident, steady female voice for reception & scheduling', isActive: true },
  { id: 'fenrir', name: 'Fenrir', geminiVoice: 'Fenrir', gender: 'Male', language: 'Multilingual', style: 'Excitable', pitch: 'Lower-Middle', description: 'Excitable, bold, dynamic male voice for high-energy campaigns', isActive: true },
  { id: 'leda', name: 'Leda', geminiVoice: 'Leda', gender: 'Female', language: 'Multilingual', style: 'Youthful', pitch: 'Higher', description: 'Youthful, fresh, higher-pitched female voice', isActive: true },
  { id: 'orus', name: 'Orus', geminiVoice: 'Orus', gender: 'Male', language: 'Multilingual', style: 'Firm', pitch: 'Lower-Middle', description: 'Firm, resolute, professional male voice', isActive: true },
  { id: 'aoede', name: 'Aoede', geminiVoice: 'Aoede', gender: 'Female', language: 'Multilingual', style: 'Breezy', pitch: 'Middle', description: 'Breezy, smooth, expressive female voice with crisp clarity', isActive: true },
  { id: 'callirrhoe', name: 'Callirrhoe', geminiVoice: 'Callirrhoe', gender: 'Female', language: 'Multilingual', style: 'Easy-going', pitch: 'Middle', description: 'Easy-going, relaxed, natural conversational female voice', isActive: true },
  { id: 'autonoe', name: 'Autonoe', geminiVoice: 'Autonoe', gender: 'Female', language: 'Multilingual', style: 'Bright', pitch: 'Middle', description: 'Bright, pleasant, mid-pitched female voice', isActive: true },
  { id: 'enceladus', name: 'Enceladus', geminiVoice: 'Enceladus', gender: 'Male', language: 'Multilingual', style: 'Breathy', pitch: 'Lower', description: 'Soft, breathy, deep male voice for calm conversations', isActive: true },
  { id: 'iapetus', name: 'Iapetus', geminiVoice: 'Iapetus', gender: 'Male', language: 'Multilingual', style: 'Clear', pitch: 'Lower-Middle', description: 'Clear, articulate, dependable male voice', isActive: true },
  { id: 'umbriel', name: 'Umbriel', geminiVoice: 'Umbriel', gender: 'Male', language: 'Multilingual', style: 'Easy-going', pitch: 'Lower-Middle', description: 'Easy-going, approachable male voice for friendly follow-ups', isActive: true },
  { id: 'algieba', name: 'Algieba', geminiVoice: 'Algieba', gender: 'Male', language: 'Multilingual', style: 'Smooth', pitch: 'Lower', description: 'Smooth, rich, lower-pitched male voice', isActive: true },
  { id: 'despina', name: 'Despina', geminiVoice: 'Despina', gender: 'Female', language: 'Multilingual', style: 'Smooth', pitch: 'Middle', description: 'Smooth, polished female voice ideal for concierge & VIP support', isActive: true },
  { id: 'erinome', name: 'Erinome', geminiVoice: 'Erinome', gender: 'Female', language: 'Multilingual', style: 'Clear', pitch: 'Middle', description: 'Clear, crisp, well-enunciated female voice', isActive: true },
  { id: 'algenib', name: 'Algenib', geminiVoice: 'Algenib', gender: 'Male', language: 'Multilingual', style: 'Gravelly', pitch: 'Lower', description: 'Distinctive, gravelly, deep male voice', isActive: true },
  { id: 'rasalgethi', name: 'Rasalgethi', geminiVoice: 'Rasalgethi', gender: 'Male', language: 'Multilingual', style: 'Informative', pitch: 'Middle', description: 'Informative, structured male voice for explanations & onboarding', isActive: true },
  { id: 'laomedeia', name: 'Laomedeia', geminiVoice: 'Laomedeia', gender: 'Female', language: 'Multilingual', style: 'Upbeat', pitch: 'Higher', description: 'Upbeat, cheerful, energetic female voice', isActive: true },
  { id: 'achernar', name: 'Achernar', geminiVoice: 'Achernar', gender: 'Female', language: 'Multilingual', style: 'Soft', pitch: 'Higher', description: 'Soft, soothing, gentle female voice for healthcare & care calls', isActive: true },
  { id: 'alnilam', name: 'Alnilam', geminiVoice: 'Alnilam', gender: 'Male', language: 'Multilingual', style: 'Firm', pitch: 'Lower-Middle', description: 'Firm, authoritative male voice for business verification', isActive: true },
  { id: 'schedar', name: 'Schedar', geminiVoice: 'Schedar', gender: 'Male', language: 'Multilingual', style: 'Even', pitch: 'Lower-Middle', description: 'Even-toned, balanced, steady male voice', isActive: true },
  { id: 'gacrux', name: 'Gacrux', geminiVoice: 'Gacrux', gender: 'Female', language: 'Multilingual', style: 'Mature', pitch: 'Middle', description: 'Mature, trustworthy, experienced female voice', isActive: true },
  { id: 'pulcherrima', name: 'Pulcherrima', geminiVoice: 'Pulcherrima', gender: 'Male', language: 'Multilingual', style: 'Forward', pitch: 'Middle', description: 'Forward, direct, engaging male voice', isActive: true },
  { id: 'achird', name: 'Achird', geminiVoice: 'Achird', gender: 'Male', language: 'Multilingual', style: 'Friendly', pitch: 'Lower-Middle', description: 'Warm, friendly, personable male voice', isActive: true },
  { id: 'zubenelgenubi', name: 'Zubenelgenubi', geminiVoice: 'Zubenelgenubi', gender: 'Male', language: 'Multilingual', style: 'Casual', pitch: 'Lower-Middle', description: 'Casual, natural, down-to-earth male voice', isActive: true },
  { id: 'vindemiatrix', name: 'Vindemiatrix', geminiVoice: 'Vindemiatrix', gender: 'Female', language: 'Multilingual', style: 'Gentle', pitch: 'Middle', description: 'Gentle, empathetic, reassuring female voice', isActive: true },
  { id: 'sadachbia', name: 'Sadachbia', geminiVoice: 'Sadachbia', gender: 'Male', language: 'Multilingual', style: 'Lively', pitch: 'Lower', description: 'Lively, expressive, charismatic male voice', isActive: true },
  { id: 'sadaltager', name: 'Sadaltager', geminiVoice: 'Sadaltager', gender: 'Male', language: 'Multilingual', style: 'Knowledgeable', pitch: 'Middle', description: 'Knowledgeable, articulate male voice for demos & consultations', isActive: true },
  { id: 'sulafat', name: 'Sulafat', geminiVoice: 'Sulafat', gender: 'Female', language: 'Multilingual', style: 'Warm', pitch: 'Middle', description: 'Warm, welcoming, natural female voice', isActive: true },
];

/**
 * Wrap raw 16-bit little-endian mono PCM audio in a standard 44-byte RIFF/WAV header
 * so browsers can play it natively via <audio> / Audio().
 */
function pcmToWavBuffer(pcmBuffer: Buffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16): Buffer {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // Subchunk1Size (PCM)
  header.writeUInt16LE(1, 20); // AudioFormat (1 = PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function parseSampleRateFromMime(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d+)/i);
  if (match && match[1]) {
    const parsed = parseInt(match[1], 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  return 24000;
}

export class GeminiService {
  /**
   * Get the configured Gemini API key (from DB setting or ENV)
   */
  static async getApiKey(): Promise<string | null> {
    const dbKey = await storage.getGlobalSetting('gemini_api_key');
    const key = (dbKey?.value as string)?.trim() || process.env.GEMINI_API_KEY?.trim() || null;
    return key;
  }

  /**
   * Get configured default Gemini model
   */
  static async getDefaultModel(): Promise<string> {
    const dbModel = await storage.getGlobalSetting('default_gemini_model');
    return (dbModel?.value as string)?.trim() || DEFAULT_STANDARD_GEMINI_MODEL;
  }

  /**
   * Get the 3 customer-selectable Voice AI Audio Quality tiers (all Admin-configurable):
   * - low (Economy STT+LLM+TTS): 1 credit / min
   * - standard (Mid Audio - Gemini 2.5 Native Audio): 1.5 credits / min
   * - hd (High Audio - Gemini 3.8 Live Audio): 2 credits / min
   */
  static async getAudioTiers(): Promise<GeminiAudioQualityTier[]> {
    const keys = [
      'low_audio_rate',
      'low_stt_provider',
      'low_llm_model',
      'low_tts_provider',
      'gemini_standard_model',
      'gemini_standard_rate',
      'gemini_hd_model',
      'gemini_hd_rate',
    ];
    const map = new Map<string, any>();
    try {
      const res = await pool.query(
        'SELECT key, value FROM global_settings WHERE key = ANY($1::text[])',
        [keys]
      );
      for (const row of res.rows) {
        map.set(row.key, row.value);
      }
    } catch (err: any) {
      console.warn('[GeminiService] getAudioTiers DB warning, using defaults:', err?.message);
    }

    const lowRateRaw = Number(map.get('low_audio_rate'));
    const stdRateRaw = Number(map.get('gemini_standard_rate'));
    const hdRateRaw = Number(map.get('gemini_hd_rate'));

    const lowRate = Number.isFinite(lowRateRaw) && lowRateRaw > 0 ? lowRateRaw : 1;
    const stdRate = Number.isFinite(stdRateRaw) && stdRateRaw > 0 ? stdRateRaw : 1.5;
    const hdRate = Number.isFinite(hdRateRaw) && hdRateRaw > 0 ? hdRateRaw : 2;

    const stdModel = String(map.get('gemini_standard_model') || '').trim() || DEFAULT_STANDARD_GEMINI_MODEL;
    const hdModel = String(map.get('gemini_hd_model') || '').trim() || DEFAULT_HD_GEMINI_MODEL;

    const sttLabel = String(map.get('low_stt_provider') || 'gemini').trim().toUpperCase();
    const llmLabel = String(map.get('low_llm_model') || 'gemini-2.5-flash-lite').trim();
    const ttsLabel = String(map.get('low_tts_provider') || 'gemini').trim().toUpperCase();

    return [
      {
        id: 'low',
        modelId: LOW_COST_PIPELINE_MODEL,
        label: 'Economy Audio (Low Cost)',
        shortLabel: 'Low Cost',
        engineLabel: `STT (${sttLabel}) + LLM (${llmLabel}) + TTS (${ttsLabel})`,
        ratePerMinute: lowRate,
        rateBadge: `${lowRate} credit / min`,
        description: `Most affordable voice pipeline for high-volume campaigns & reminders. Deducts ${lowRate} credit per call minute (> 0s charges ${lowRate} credit).`,
        recommended: false,
      },
      {
        id: 'standard',
        modelId: stdModel,
        label: 'Standard Audio (Balanced)',
        shortLabel: 'Standard Audio',
        engineLabel: 'Gemini 2.5 Native Audio',
        ratePerMinute: stdRate,
        rateBadge: `${stdRate} credits / min`,
        description: `Fast natural real-time speech with low latency. Deducts ${stdRate} credits per call minute (> 0s charges ${stdRate} credits).`,
        recommended: true,
      },
      {
        id: 'hd',
        modelId: hdModel,
        label: 'High Audio (HD Accuracy)',
        shortLabel: 'High Audio (HD)',
        engineLabel: 'Gemini 3.8 Live Audio',
        ratePerMinute: hdRate,
        rateBadge: `${hdRate} credits / min`,
        description: `Maximum voice clarity, sharpest accent accuracy & best complex handling. Deducts ${hdRate} credits per call minute (> 0s charges ${hdRate} credits).`,
        recommended: false,
      },
    ];
  }

  /**
   * Resolve a requested audio tier or model ID strictly to one of the 3 approved Voice AI tiers.
   */
  static async resolveApprovedAudioModel(requested?: string | null): Promise<{
    tier: GeminiAudioQualityTier;
    modelId: string;
  }> {
    const tiers = await this.getAudioTiers();
    const lowTier = tiers.find((t) => t.id === 'low')!;
    const standardTier = tiers.find((t) => t.id === 'standard')!;
    const hdTier = tiers.find((t) => t.id === 'hd')!;

    const raw = (requested || '').toString().trim().toLowerCase();
    if (!raw) {
      return { tier: standardTier, modelId: standardTier.modelId };
    }

    if (
      raw === 'low' ||
      raw === 'economy' ||
      raw === 'low_cost' ||
      raw === LOW_COST_PIPELINE_MODEL ||
      raw.includes('low-cost')
    ) {
      return { tier: lowTier, modelId: lowTier.modelId };
    }

    if (
      raw === 'hd' ||
      raw === 'high' ||
      raw === 'high_audio' ||
      raw === hdTier.modelId.toLowerCase() ||
      raw.includes('3.8') ||
      raw.includes('3.1-flash-live')
    ) {
      return { tier: hdTier, modelId: hdTier.modelId };
    }

    if (
      raw === 'standard' ||
      raw === 'mid' ||
      raw === 'middle' ||
      raw === 'balanced' ||
      raw === standardTier.modelId.toLowerCase() ||
      raw.includes('2.5')
    ) {
      return { tier: standardTier, modelId: standardTier.modelId };
    }

    return { tier: standardTier, modelId: standardTier.modelId };
  }

  /**
   * Verify the Admin's Gemini API key against Google Gemini API and fetch all available voices + TTS models.
   */
  static async fetchVoicesFromGemini(explicitApiKey?: string): Promise<{
    voices: GeminiVoiceArtist[];
    ttsModels: string[];
    verified: boolean;
  }> {
    const apiKey = explicitApiKey?.trim() || await this.getApiKey();
    if (!apiKey) {
      throw new Error('Google Gemini API key is not configured in Admin Settings.');
    }

    // Verify API key and inspect available Gemini models (including TTS models)
    const modelsRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    if (!modelsRes.ok) {
      const errBody = await modelsRes.text();
      let msg = `Gemini API key verification failed (${modelsRes.status})`;
      try {
        const parsed = JSON.parse(errBody);
        msg = parsed?.error?.message || msg;
      } catch { /* ignore */ }
      throw new Error(msg);
    }

    const modelsData = await modelsRes.json();
    const allModels: string[] = Array.isArray(modelsData?.models)
      ? modelsData.models.map((m: any) => String(m.name || '').replace(/^models\//, ''))
      : [];

    const ttsModels = allModels.filter((name) =>
      name.toLowerCase().includes('tts') || name.toLowerCase().includes('native-audio')
    );

    // Start with the complete official 30 Gemini Studio voices
    const voiceMap = new Map<string, GeminiVoiceArtist>();
    for (const v of GEMINI_PREBUILT_VOICES) {
      voiceMap.set(v.geminiVoice.toLowerCase(), { ...v });
    }

    // Attempt optional dynamic discovery if /v1beta/voices is available for this key/project
    try {
      const voicesRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/voices?key=${encodeURIComponent(apiKey)}`);
      if (voicesRes.ok) {
        const voicesJson = await voicesRes.json();
        const remoteVoices = voicesJson?.voices || [];
        if (Array.isArray(remoteVoices)) {
          for (const rv of remoteVoices) {
            const voiceName = String(rv.name || rv.voiceName || '').trim();
            if (!voiceName) continue;
            const key = voiceName.toLowerCase();
            if (!voiceMap.has(key)) {
              voiceMap.set(key, {
                id: key.replace(/[^a-z0-9]/g, '-'),
                name: voiceName,
                geminiVoice: voiceName,
                gender: (rv.gender === 'Female' || rv.gender === 'Male') ? rv.gender : 'Neutral',
                language: rv.language || 'Multilingual',
                style: rv.style || 'Conversational',
                description: rv.description || `Gemini studio voice (${voiceName})`,
                isActive: true,
              });
            }
          }
        }
      }
    } catch {
      // /v1beta/voices is optional; official prebuilt Gemini voices list is always complete
    }

    return {
      voices: Array.from(voiceMap.values()),
      ttsModels,
      verified: true,
    };
  }

  /**
   * Generate real speech audio (WAV) using Google Gemini TTS API with the Admin's API key.
   * Strictly enforces a 50-character maximum for voice preview tests.
   */
  static async synthesizeSpeech(voiceName: string, text: string): Promise<{
    audioBuffer: Buffer;
    contentType: string;
    modelUsed: string;
  }> {
    const apiKey = await this.getApiKey();
    if (!apiKey) {
      throw new Error('Google Gemini API key is not configured. Please add it in Admin Panel → Settings.');
    }

    const trimmedText = (text || '').trim();
    if (!trimmedText) {
      throw new Error('Please enter text to test the voice.');
    }
    if (trimmedText.length > 50) {
      throw new Error('Test text cannot exceed 50 characters.');
    }

    const cleanVoice = (voiceName || 'Puck').trim();
    const configuredModel = await this.getDefaultModel();

    // Build prioritized list of TTS-capable Gemini models
    const candidateModels: string[] = [];
    if (configuredModel && configuredModel.toLowerCase().includes('tts')) {
      candidateModels.push(configuredModel);
    }
    for (const m of [
      'gemini-2.5-flash-preview-tts',
      'gemini-3.8-flash-tts',
      'gemini-3.8-flash-lite-tts',
      'gemini-2.5-pro-preview-tts',
    ]) {
      if (!candidateModels.includes(m)) candidateModels.push(m);
    }
    if (configuredModel && !candidateModels.includes(configuredModel)) {
      candidateModels.push(configuredModel);
    }

    let lastError = 'Failed to generate speech from Gemini API';

    for (const model of candidateModels) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const payload = {
        contents: [
          {
            parts: [{ text: trimmedText }]
          }
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: cleanVoice
              }
            }
          }
        }
      };

      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (!response.ok) {
          const errText = await response.text();
          let errMsg = `Gemini TTS error [${response.status}] on ${model}`;
          try {
            const parsed = JSON.parse(errText);
            errMsg = parsed?.error?.message || errMsg;
          } catch { /* ignore */ }
          lastError = errMsg;
          // If API key itself is invalid/unauthorized, stop retrying other models
          if (response.status === 401 || response.status === 403) {
            throw new Error(errMsg);
          }
          continue;
        }

        const data = await response.json();
        const parts = data?.candidates?.[0]?.content?.parts || [];
        const audioPart = parts.find((p: any) => p?.inlineData?.data);

        if (!audioPart?.inlineData?.data) {
          lastError = `No audio returned from model ${model}`;
          continue;
        }

        const rawBuffer = Buffer.from(audioPart.inlineData.data, 'base64');
        const mimeType: string = audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000';

        // If raw PCM (audio/L16 or pcm), wrap with a WAV header for universal browser playback
        if (mimeType.toLowerCase().includes('pcm') || mimeType.toLowerCase().includes('l16')) {
          const sampleRate = parseSampleRateFromMime(mimeType);
          const wavBuffer = pcmToWavBuffer(rawBuffer, sampleRate, 1, 16);
          return {
            audioBuffer: wavBuffer,
            contentType: 'audio/wav',
            modelUsed: model,
          };
        }

        return {
          audioBuffer: rawBuffer,
          contentType: mimeType,
          modelUsed: model,
        };
      } catch (err: any) {
        lastError = err?.message || lastError;
        if (lastError.toLowerCase().includes('api key') || lastError.toLowerCase().includes('permission')) {
          throw err;
        }
      }
    }

    throw new Error(lastError);
  }

  /**
   * Generate text completion using Google Gemini
   */
  static async generateContent(prompt: string, options?: { systemPrompt?: string; model?: string; temperature?: number }): Promise<string> {
    const apiKey = await this.getApiKey();
    if (!apiKey) {
      throw new Error('Google Gemini API key is not configured.');
    }

    const model = options?.model || await this.getDefaultModel();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const body: any = {
      contents: [
        {
          role: 'user',
          parts: [{ text: prompt }]
        }
      ],
      generationConfig: {
        temperature: options?.temperature ?? 0.7,
      }
    };

    if (options?.systemPrompt) {
      body.systemInstruction = {
        parts: [{ text: options.systemPrompt }]
      };
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Gemini API error [${response.status}]: ${errText}`);
    }

    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      throw new Error('No content returned from Gemini API');
    }

    return text;
  }
}
