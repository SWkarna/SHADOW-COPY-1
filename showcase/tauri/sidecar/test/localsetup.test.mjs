import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyHardware, pickLlamaReleaseAsset, recommendLocalModels } from '../localsetup.mjs';
import { BUILT_IN, SHADOW_LOCAL, localModels, serverList } from '../local.mjs';
import { liteSystem, LITE_TOOLS } from '../lite.mjs';
import { SystemVoice, listSystemVoices } from '../localvoice.mjs';
import { runAutoFix } from '../autofix.mjs';

test('classifyHardware maps RAM and VRAM into expected tiers', () => {
  assert.equal(classifyHardware({ ramGb: 8, vramGb: 0 }), 'low');
  assert.equal(classifyHardware({ ramGb: 16, vramGb: 0 }), 'low');
  assert.equal(classifyHardware({ ramGb: 16, vramGb: 4 }), 'mid');
  assert.equal(classifyHardware({ ramGb: 24, vramGb: 8 }), 'high');
  assert.equal(classifyHardware({ ramGb: 16, vramGb: 16 }), 'high');
  assert.equal(classifyHardware({ ramGb: 64, vramGb: 24 }), 'ultra');
});

test('recommendLocalModels returns tailored non-empty recommendations per tier', () => {
  for (const tier of ['low', 'mid', 'high', 'ultra']) {
    const recs = recommendLocalModels({ tier });
    assert.ok(Array.isArray(recs) && recs.length >= 2, `expected >= 2 recs for ${tier}`);
    for (const r of recs) {
      assert.ok(r.id && r.name && typeof r.sizeGb === 'number' && r.purpose && r.reason);
      assert.ok(r.ggufFile && r.ggufUrl && r.ggufUrl.startsWith('https://'), `expected ggufUrl for ${r.id}`);
    }
  }
  assert.equal(recommendLocalModels({ ramGb: 8, vramGb: 0 })[0].id, 'qwen2.5:1.5b');
  assert.equal(recommendLocalModels({ ramGb: 16, vramGb: 0 })[0].id, 'qwen2.5:1.5b');
  assert.equal(recommendLocalModels({ ramGb: 16, vramGb: 4 })[0].id, 'qwen3.5:4b');
});

test('pickLlamaReleaseAsset selects self-contained Vulkan/CPU, macOS, and Linux assets', () => {
  const assets = [
    { name: 'cudart-llama-bin-win-cuda-12.4-x64.zip', browser_download_url: 'https://example.com/cudart.zip' },
    { name: 'llama-b13101-bin-win-vulkan-x64.zip', browser_download_url: 'https://example.com/vulkan.zip' },
    { name: 'llama-b13101-bin-win-cpu-x64.zip', browser_download_url: 'https://example.com/cpu.zip' },
    { name: 'llama-b13101-bin-macos-arm64.tar.gz', browser_download_url: 'https://example.com/mac.tar.gz' },
    { name: 'llama-b13101-bin-ubuntu-x64.tar.gz', browser_download_url: 'https://example.com/linux.tar.gz' },
  ];
  assert.equal(pickLlamaReleaseAsset(assets, { platform: 'win32', gpu: 'NVIDIA GeForce RTX 4060' }).name, 'llama-b13101-bin-win-vulkan-x64.zip');
  assert.equal(pickLlamaReleaseAsset(assets, { platform: 'win32', gpu: 'Intel Iris Xe' }).name, 'llama-b13101-bin-win-vulkan-x64.zip');
  assert.equal(pickLlamaReleaseAsset(assets, { platform: 'darwin', arch: 'arm64' }).name, 'llama-b13101-bin-macos-arm64.tar.gz');
  assert.equal(pickLlamaReleaseAsset(assets, { platform: 'linux', arch: 'x64' }).name, 'llama-b13101-bin-ubuntu-x64.tar.gz');
});

test('SHADOW_LOCAL localModels accepts shadow-local text+tools models', () => {
  assert.equal(SHADOW_LOCAL.id, 'shadow-local');
  const models = localModels([
    {
      reachable: true,
      endpoint: SHADOW_LOCAL,
      models: [{ rawId: 'Qwen2.5-7B-Instruct-Q4_K_M', endpointId: 'shadow-local', supportsImages: false, supportsTools: true, contextWindow: 32768, contextWindowKnown: true }],
    },
  ]);
  assert.equal(models.length, 1);
  assert.equal(models[0].id, 'local/shadow-local/Qwen2.5-7B-Instruct-Q4_K_M');
});

test('liteSystem includes automatic multi-language detection and LITE_TOOLS includes self-control', () => {
  assert.ok(LITE_TOOLS.has('change_setting'));
  assert.ok(LITE_TOOLS.has('auto_fix'));
  const sys = liteSystem({ name: 'SHADOW', body: 'orb', user: 'User', version: '0.2.12', panel: 'SHADOW', voice: false, replyLang: 'auto' });
  assert.ok(sys.includes('Hinglish'));
  assert.ok(sys.includes('Automatically detect their language'));
});

test('runAutoFix creates missing dataDir, repairs stale model, and resets voice without key', async () => {
  const tmpDir = path.join(os.tmpdir(), `shadow-autofix-test-${Date.now()}`);
  const missingDir = path.join(tmpDir, 'data');
  let saved = false;
  const config = { model: 'anthropic/missing', replies: 'voice' };
  const report = await runAutoFix({
    dataDir: missingDir,
    config,
    saveConfig: () => { saved = true; },
    syncLocal: async () => {},
    ensureModel: () => { config.model = 'gemini/gemini-2.5-flash'; return true; },
    refreshAuth: async () => {},
    voiceModel: { status: 'ready' },
    startVoiceDownload: null,
    tts: null,
    speech: { on: false },
    needsVoiceModel: false,
    probeOllama: async () => ({ installed: false, running: false, models: [] }),
  });

  assert.equal(fs.existsSync(missingDir), true);
  assert.equal(config.model, 'gemini/gemini-2.5-flash');
  assert.equal(config.tts, 'local');
  assert.equal(saved, true);
  assert.equal(report.status, 'repaired');
  assert.ok(report.fixed.some((m) => m.includes('Data directory')));
  assert.ok(report.fixed.some((m) => m.includes('stale model')));
  assert.ok(report.fixed.some((m) => m.includes('Built-in Local Voice')));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('listSystemVoices and SystemVoice work offline', async () => {
  const voices = await listSystemVoices();
  assert.ok(Array.isArray(voices) && voices.length >= 1);
  const audioChunks = [];
  await new Promise((resolve, reject) => {
    const v = new SystemVoice({
      voice: voices[0]?.id || null,
      onAudio: (pcm, rate) => { audioChunks.push({ len: pcm.byteLength, rate }); },
      onEnd: resolve,
      onError: reject,
    }).open();
    v.say('Hi');
    v.end();
  });
  assert.ok(audioChunks.length >= 1 && audioChunks[0].len > 0 && audioChunks[0].rate === 24000);
});

test('runAutoFix reports needs_user when no AI provider or local model is connected', async () => {
  const config = { model: null, replies: 'text' };
  const report = await runAutoFix({
    dataDir: null,
    config,
    saveConfig: () => {},
    syncLocal: async () => {},
    ensureModel: () => false,
    refreshAuth: async () => {},
    voiceModel: { status: 'ready' },
    startVoiceDownload: null,
    tts: null,
    speech: { on: false },
    needsVoiceModel: false,
    probeOllama: async () => ({ installed: false, running: false, models: [] }),
  });

  assert.equal(report.status, 'needs_user');
  assert.ok(report.remaining.some((m) => m.includes('No AI provider')));
});
