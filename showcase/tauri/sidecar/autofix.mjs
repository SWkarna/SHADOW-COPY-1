// Self-healing / Auto-Fix diagnostics & repair engine for SHADOW.
// Users can trigger this from a 1-click button OR by asking SHADOW "fix yourself" / "auto fix".
import fs from 'node:fs';
import { probeOllamaStatus, startOllamaDaemon, probeShadowRuntime, listDownloadedGgufs, startShadowRuntime } from './localsetup.mjs';

export async function runAutoFix({
  dataDir,
  config,
  saveConfig,
  syncLocal,
  ensureModel,
  refreshAuth,
  voiceModel,
  startVoiceDownload,
  tts,
  speech,
  needsVoiceModel,
  probeOllama = probeOllamaStatus,
  startOllama = startOllamaDaemon,
}) {
  const fixed = [];
  const remaining = [];

  // 1. Ensure data & logs directory exist
  try {
    if (dataDir && !fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
      fixed.push('Recreated missing SHADOW Data directory.');
    }
  } catch (e) {
    remaining.push(`Data directory error: ${e.message}`);
  }

  // 2. Local runtimes (SHADOW Built-in llama-server + Ollama): ensure daemon is up & synced
  try {
    if (dataDir) {
      const sr = await probeShadowRuntime(dataDir);
      const ggufs = listDownloadedGgufs(dataDir);
      const targetGguf = (config.activeGguf && ggufs.find((g) => g.path === config.activeGguf || g.name === config.activeGguf)?.path) || ggufs[0]?.path;
      if (sr.installed && !sr.running && targetGguf) {
        const started = await startShadowRuntime(dataDir, targetGguf);
        if (started.ok) fixed.push(`Started SHADOW Built-in AI runtime (${started.model}).`);
        else remaining.push(`SHADOW Built-in runtime: ${started.error}`);
      }
    }
    const ol = await probeOllama();
    if (ol.installed && !ol.running) {
      const started = await startOllama();
      if (started.ok) fixed.push('Started Ollama local runtime.');
      else remaining.push(`Ollama: ${started.error}`);
    }
    if (syncLocal) {
      await syncLocal();
      fixed.push('Re-synced local model endpoints.');
    }
  } catch (e) {
    remaining.push(`Local runtime check failed: ${e.message}`);
  }

  // 3. Refresh auth & repair stale/disconnected active model
  try {
    if (refreshAuth) await refreshAuth();
    const prevModel = config.model;
    if (ensureModel && !ensureModel()) {
      remaining.push('No AI provider or local model is connected yet. Connect one in My Brain → Accounts or Local AI.');
    } else if (config.model !== prevModel) {
      fixed.push(`Switched stale model to working model (${config.model}).`);
    }
  } catch (e) {
    remaining.push(`Model check failed: ${e.message}`);
  }

  // 4. Windows/Linux speech recognition model check
  try {
    if (needsVoiceModel && voiceModel && voiceModel.status !== 'ready') {
      if (startVoiceDownload) {
        startVoiceDownload();
        fixed.push('Started downloading/repairing offline speech recognition model.');
      } else {
        remaining.push('Offline speech recognition model is missing.');
      }
    }
  } catch (e) {
    remaining.push(`Voice model check failed: ${e.message}`);
  }

  // 5. TTS / Spoken replies check: if VoiceStudio is selected & offline, switch to Built-in Local Voice
  try {
    if (config.tts === 'voicestudio' && speech && !speech.local?.ok) {
      config.tts = 'local';
      saveConfig?.();
      fixed.push('Switched offline voice from VoiceStudio to Built-in Local Voice (no external app needed).');
    } else if (config.replies === 'voice' && speech && !speech.on) {
      config.tts = 'local';
      saveConfig?.();
      fixed.push('Enabled Built-in Local Voice (100% offline) so spoken replies work without a cloud key.');
    }
  } catch {}

  const status = remaining.length === 0 ? (fixed.length ? 'repaired' : 'healthy') : 'needs_user';
  return { status, fixed, remaining };
}
