// Hardware inspection, smart local-model recommendations, 1-click Ollama installation,
// and streaming model pull for SHADOW's Local-First LLM layer (Phase 7).
import os from 'node:os';
import fs from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import { OLLAMA } from './local.mjs';

const execAsync = (cmd, args, timeout = 8000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
    resolve({ ok: !err, code: err?.code ?? 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
  });
});

/** Free disk space in GB for the given path (or home dir). */
function freeDiskGb(targetPath = os.homedir()) {
  try {
    const st = fs.statfsSync(targetPath);
    return Math.round(((st.bavail * st.bsize) / (1024 ** 3)) * 10) / 10;
  } catch {
    return null;
  }
}

/** Best-effort GPU & VRAM detection across Windows, macOS, and Linux. */
async function detectGpu() {
  const plat = process.platform;
  // Try nvidia-smi first (Windows & Linux NVIDIA GPUs)
  const nv = await execAsync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], 3000);
  if (nv.ok && nv.stdout.trim()) {
    const [name, mb] = nv.stdout.trim().split('\n')[0].split(',').map((s) => s.trim());
    const vramGb = mb ? Math.round((Number(mb) / 1024) * 10) / 10 : null;
    return { gpu: name || 'NVIDIA GPU', vramGb };
  }
  if (plat === 'darwin') {
    const cpu = os.cpus()?.[0]?.model ?? '';
    if (/Apple M/i.test(cpu)) {
      // Apple Silicon uses unified memory (~70% usable as VRAM)
      const totalGb = os.totalmem() / (1024 ** 3);
      return { gpu: cpu.trim(), vramGb: Math.round(totalGb * 0.7 * 10) / 10 };
    }
  }
  if (plat === 'win32') {
    const ps = await execAsync('powershell', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_VideoController | Select-Object -First 1 Name,AdapterRAM | ConvertTo-Json -Compress"], 4000);
    if (ps.ok && ps.stdout.trim()) {
      try {
        const j = JSON.parse(ps.stdout.trim());
        const vramGb = j.AdapterRAM ? Math.round((Number(j.AdapterRAM) / (1024 ** 3)) * 10) / 10 : null;
        return { gpu: j.Name || 'Integrated Graphics', vramGb };
      } catch {}
    }
  }
  return { gpu: 'CPU / Integrated', vramGb: null };
}

/** Check if Ollama CLI is installed and whether its local server is responding. */
export async function probeOllamaStatus(baseUrl = OLLAMA.baseUrl) {
  const ver = await execAsync('ollama', ['--version'], 3000);
  const installed = ver.ok;
  const origin = baseUrl.replace(/\/v1\/?$/, '');
  let running = false;
  let models = [];
  try {
    const res = await fetch(`${origin}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (res.ok) {
      running = true;
      const data = await res.json();
      models = Array.isArray(data?.models) ? data.models.map((m) => m.name).filter(Boolean) : [];
    }
  } catch {}
  return { installed, version: ver.stdout.trim(), running, models };
}

/** Check if LM Studio server is responding on 1234. */
export async function probeLmStudio(baseUrl = 'http://127.0.0.1:1234/v1') {
  try {
    const res = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Pure tier classifier for testability. */
export function classifyHardware({ ramGb, vramGb }) {
  const effective = Math.max(ramGb || 0, (vramGb || 0) * 1.5);
  if (effective >= 40) return 'ultra';
  if (effective >= 20) return 'high';
  if (effective >= 10) return 'mid';
  return 'low';
}

/** Recommended local models tailored to the machine's RAM/VRAM tier. */
export function recommendLocalModels(hw) {
  const tier = hw?.tier ?? classifyHardware(hw ?? {});
  const catalog = {
    low: [
      { id: 'qwen3.5:4b', name: 'Qwen 3.5 4B', sizeGb: 2.8, purpose: 'Vision + Tools (Fast)', fit: 'Recommended', reason: 'Runs smoothly on 8 GB RAM / CPU.' },
      { id: 'qwen2.5-coder:3b', name: 'Qwen 2.5 Coder 3B', sizeGb: 2.0, purpose: 'Fast Coding', fit: 'Compatible', reason: 'Lightweight coding assistant.' },
    ],
    mid: [
      { id: 'qwen3-vl:8b', name: 'Qwen 3 VL 8B', sizeGb: 5.5, purpose: 'Vision + Tools (Screen + Chat)', fit: 'Recommended', reason: 'Best balance of screen vision, tools, and speed for 16 GB RAM.' },
      { id: 'qwen2.5-coder:7b', name: 'Qwen 2.5 Coder 7B', sizeGb: 4.7, purpose: 'Coding Specialist', fit: 'Compatible', reason: 'Great local coding & debugging model.' },
      { id: 'qwen3.5:4b', name: 'Qwen 3.5 4B', sizeGb: 2.8, purpose: 'Ultra-Fast Chat', fit: 'Fast', reason: 'Instant responses with low memory.' },
    ],
    high: [
      { id: 'qwen3-vl:8b', name: 'Qwen 3 VL 8B', sizeGb: 5.5, purpose: 'Vision + Tools (Default)', fit: 'Recommended', reason: 'Fast screen vision & tool calling.' },
      { id: 'qwen3.5:9b', name: 'Qwen 3.5 9B', sizeGb: 6.2, purpose: 'General + Vision', fit: 'Recommended', reason: 'Higher reasoning quality on 24+ GB RAM.' },
      { id: 'qwen2.5-coder:14b', name: 'Qwen 2.5 Coder 14B', sizeGb: 9.0, purpose: 'Pro Coding', fit: 'Compatible', reason: 'Strong local engineering & refactoring.' },
    ],
    ultra: [
      { id: 'qwen3-vl:32b', name: 'Qwen 3 VL 32B', sizeGb: 20.0, purpose: 'Flagship Vision + Tools', fit: 'Recommended', reason: 'Near-cloud vision & reasoning locally.' },
      { id: 'qwen2.5-coder:32b', name: 'Qwen 2.5 Coder 32B', sizeGb: 20.0, purpose: 'Flagship Coding', fit: 'Compatible', reason: 'Top-tier local coding agent.' },
      { id: 'qwen3-vl:8b', name: 'Qwen 3 VL 8B', sizeGb: 5.5, purpose: 'Fast Vision', fit: 'Fast', reason: 'Quick responses alongside flagship models.' },
    ],
  };
  return catalog[tier] ?? catalog.mid;
}

/** Full hardware + local runtime inspection. */
export async function inspectHardware(dataDir) {
  const cpus = os.cpus() ?? [];
  const ramGb = Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10;
  const freeRamGb = Math.round((os.freemem() / (1024 ** 3)) * 10) / 10;
  const diskGb = freeDiskGb(dataDir);
  const { gpu, vramGb } = await detectGpu();
  const [ollama, lmStudioRunning] = await Promise.all([probeOllamaStatus(), probeLmStudio()]);
  const tier = classifyHardware({ ramGb, vramGb });
  const hw = {
    os: process.platform,
    arch: os.arch(),
    cpu: (cpus[0]?.model ?? 'CPU').trim(),
    cores: cpus.length,
    ramGb,
    freeRamGb,
    freeDiskGb: diskGb,
    gpu,
    vramGb,
    tier,
    ollamaInstalled: ollama.installed,
    ollamaRunning: ollama.running,
    ollamaVersion: ollama.version,
    installedModels: ollama.models,
    lmStudioRunning,
  };
  return { ...hw, recommendations: recommendLocalModels(hw) };
}

/** Start Ollama background daemon if installed but not currently listening. */
export async function startOllamaDaemon() {
  const st = await probeOllamaStatus();
  if (st.running) return { ok: true, already: true };
  if (!st.installed) return { ok: false, error: 'Ollama is not installed yet.' };
  try {
    const child = spawn('ollama', ['serve'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, OLLAMA_CONTEXT_LENGTH: process.env.OLLAMA_CONTEXT_LENGTH || '32768' },
    });
    child.unref();
  } catch (e) {
    return { ok: false, error: e?.message || 'Failed to start Ollama.' };
  }
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 400));
    const check = await probeOllamaStatus();
    if (check.running) return { ok: true };
  }
  return { ok: false, error: 'Ollama started, but did not respond in time. Try again in a few seconds.' };
}

/** 1-Click Ollama installer across Windows (winget), macOS (brew/dmg), and Linux (install.sh). */
export async function installOllamaOneClick(onStatus = () => {}) {
  const plat = process.platform;
  if (plat === 'win32') {
    onStatus('Installing Ollama via winget…');
    const r = await execAsync('winget', ['install', '-e', '--id', 'Ollama.Ollama', '--accept-package-agreements', '--accept-source-agreements'], 180000);
    if (r.ok) {
      await startOllamaDaemon();
      return { ok: true, message: 'Ollama installed and started.' };
    }
    return { ok: false, fallbackUrl: 'https://ollama.com/download/windows', error: 'Automatic winget install failed. Opening Ollama download page.' };
  }
  if (plat === 'darwin') {
    onStatus('Installing Ollama via Homebrew…');
    const r = await execAsync('brew', ['install', '--cask', 'ollama'], 180000);
    if (r.ok) {
      await startOllamaDaemon();
      return { ok: true, message: 'Ollama installed.' };
    }
    return { ok: false, fallbackUrl: 'https://ollama.com/download/mac', error: 'Homebrew install failed. Opening Ollama download page.' };
  }
  onStatus('Installing Ollama…');
  const r = await execAsync('sh', ['-c', 'curl -fsSL https://ollama.com/install.sh | sh'], 180000);
  if (r.ok) {
    await startOllamaDaemon();
    return { ok: true, message: 'Ollama installed and started.' };
  }
  return { ok: false, fallbackUrl: 'https://ollama.com/download/linux', error: r.stderr || 'Ollama install failed.' };
}

/** Pull a local model through Ollama HTTP API with live progress callbacks. */
export async function pullOllamaModel(modelId, onProgress = () => {}, baseUrl = OLLAMA.baseUrl) {
  const id = String(modelId ?? '').trim();
  if (!id) return { ok: false, error: 'Enter a model name, e.g. qwen3-vl:8b.' };
  const started = await startOllamaDaemon();
  if (!started.ok) return { ok: false, error: started.error };
  const origin = baseUrl.replace(/\/v1\/?$/, '');
  try {
    const res = await fetch(`${origin}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: id, stream: true }),
    });
    if (!res.ok || !res.body) return { ok: false, error: `Ollama returned HTTP ${res.status}` };
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const ev = JSON.parse(line);
          if (ev.error) return { ok: false, error: ev.error };
          const pct = ev.total && ev.completed ? Math.round((ev.completed / ev.total) * 100) : null;
          onProgress({ status: ev.status || 'Downloading…', pct, model: id });
        } catch {}
      }
    }
    return { ok: true, model: id };
  } catch (e) {
    return { ok: false, error: e?.message || 'Model download failed.' };
  }
}
