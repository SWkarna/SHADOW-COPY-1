import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyHardware, recommendLocalModels } from '../localsetup.mjs';
import { runAutoFix } from '../autofix.mjs';

test('classifyHardware maps RAM and VRAM into expected tiers', () => {
  assert.equal(classifyHardware({ ramGb: 8, vramGb: 0 }), 'low');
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
    }
  }
  assert.equal(recommendLocalModels({ ramGb: 8, vramGb: 0 })[0].id, 'qwen3.5:4b');
  assert.equal(recommendLocalModels({ ramGb: 16, vramGb: 0 })[0].id, 'qwen3-vl:8b');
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
  });

  assert.equal(fs.existsSync(missingDir), true);
  assert.equal(config.model, 'gemini/gemini-2.5-flash');
  assert.equal(config.replies, 'text');
  assert.equal(saved, true);
  assert.equal(report.status, 'repaired');
  assert.ok(report.fixed.some((m) => m.includes('Data directory')));
  assert.ok(report.fixed.some((m) => m.includes('stale model')));
  assert.ok(report.fixed.some((m) => m.includes('Text only')));

  fs.rmSync(tmpDir, { recursive: true, force: true });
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
  });

  assert.equal(report.status, 'needs_user');
  assert.ok(report.remaining.some((m) => m.includes('No AI provider')));
});
