// Hardware inspection, smart local-model recommendations, 1-click Ollama installation,
// and streaming model pull for SHADOW's Local-First LLM layer (Phase 7).
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { OLLAMA, SHADOW_LOCAL } from './local.mjs';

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

/** Pure tier classifier for testability. CPU-only / iGPU laptops (<4 GB VRAM) use fast 'low' tier. */
export function classifyHardware({ ramGb, vramGb }) {
  if (!vramGb || vramGb < 4) {
    if ((ramGb || 0) >= 32) return 'mid';
    return 'low';
  }
  const effective = Math.max(ramGb || 0, (vramGb || 0) * 1.5);
  if (effective >= 40) return 'ultra';
  if (effective >= 20) return 'high';
  if (effective >= 10) return 'mid';
  return 'low';
}

/** Recommended local models tailored to the machine's RAM/VRAM tier (supports both built-in GGUF and Ollama). */
export function recommendLocalModels(hw) {
  const tier = hw?.tier ?? classifyHardware(hw ?? {});
  const catalog = {
    low: [
      {
        id: 'qwen2.5:1.5b', name: 'Qwen 2.5 1.5B Instruct', sizeGb: 1.0, purpose: 'Ultra-Fast Chat (1-3s on Laptop CPU)', fit: 'Recommended',
        reason: 'Instant replies on CPU-only / integrated-GPU laptops.',
        ggufFile: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
        ggufUrl: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf?download=true',
      },
      {
        id: 'qwen3.5:4b', name: 'Qwen 2.5 3B Instruct', sizeGb: 2.1, purpose: 'Balanced Chat + Tools (3-6s)', fit: 'Compatible',
        reason: 'Smarter reasoning & Hindi/Hinglish while still fast on CPU.',
        ggufFile: 'qwen2.5-3b-instruct-q4_k_m.gguf',
        ggufUrl: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf?download=true',
      },
      {
        id: 'qwen2.5-coder:3b', name: 'Qwen 2.5 Coder 3B', sizeGb: 2.1, purpose: 'Fast Coding', fit: 'Compatible',
        reason: 'Lightweight coding assistant.',
        ggufFile: 'qwen2.5-coder-3b-instruct-q4_k_m.gguf',
        ggufUrl: 'https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/main/qwen2.5-coder-3b-instruct-q4_k_m.gguf?download=true',
      },
    ],
    mid: [
      {
        id: 'qwen3.5:4b', name: 'Qwen 2.5 3B Instruct', sizeGb: 2.1, purpose: 'Fastest Chat + Tools (2-4s on Laptop)', fit: 'Recommended',
        reason: 'Fastest local model for 8-16 GB laptops without GPU lag.',
        ggufFile: 'qwen2.5-3b-instruct-q4_k_m.gguf',
        ggufUrl: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf?download=true',
      },
      {
        id: 'qwen3-vl:8b', name: 'Qwen 2.5 7B Instruct', sizeGb: 4.7, purpose: 'Chat + Tools + Hindi/Hinglish', fit: 'Compatible',
        reason: 'Higher quality Hindi/Hinglish on 16 GB RAM (slower on CPU).',
        ggufFile: 'Qwen2.5-7B-Instruct-Q4_K_M.gguf',
        ggufUrl: 'https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF/resolve/main/Qwen2.5-7B-Instruct-Q4_K_M.gguf?download=true',
      },
      {
        id: 'qwen2.5-coder:7b', name: 'Qwen 2.5 Coder 7B', sizeGb: 4.7, purpose: 'Coding Specialist', fit: 'Compatible',
        reason: 'Great local coding & debugging model.',
        ggufFile: 'Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf',
        ggufUrl: 'https://huggingface.co/bartowski/Qwen2.5-Coder-7B-Instruct-GGUF/resolve/main/Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf?download=true',
      },
    ],
    high: [
      {
        id: 'qwen3-vl:8b', name: 'Qwen 2.5 7B Instruct', sizeGb: 4.7, purpose: 'General + Tools (Fast)', fit: 'Recommended',
        reason: 'Fast tool calling and strong Hindi/Hinglish fluency.',
        ggufFile: 'Qwen2.5-7B-Instruct-Q4_K_M.gguf',
        ggufUrl: 'https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF/resolve/main/Qwen2.5-7B-Instruct-Q4_K_M.gguf?download=true',
      },
      {
        id: 'qwen2.5-coder:14b', name: 'Qwen 2.5 Coder 14B', sizeGb: 9.0, purpose: 'Pro Coding', fit: 'Compatible',
        reason: 'Strong local engineering & refactoring.',
        ggufFile: 'Qwen2.5-Coder-14B-Instruct-Q4_K_M.gguf',
        ggufUrl: 'https://huggingface.co/bartowski/Qwen2.5-Coder-14B-Instruct-GGUF/resolve/main/Qwen2.5-Coder-14B-Instruct-Q4_K_M.gguf?download=true',
      },
      {
        id: 'qwen3.5:9b', name: 'Qwen 2.5 14B Instruct', sizeGb: 9.0, purpose: 'Deep Reasoning', fit: 'Compatible',
        reason: 'Higher reasoning quality on 24+ GB RAM.',
        ggufFile: 'Qwen2.5-14B-Instruct-Q4_K_M.gguf',
        ggufUrl: 'https://huggingface.co/bartowski/Qwen2.5-14B-Instruct-GGUF/resolve/main/Qwen2.5-14B-Instruct-Q4_K_M.gguf?download=true',
      },
    ],
    ultra: [
      {
        id: 'qwen3-vl:32b', name: 'Qwen 2.5 32B Instruct', sizeGb: 19.9, purpose: 'Flagship Local Reasoning', fit: 'Recommended',
        reason: 'Near-cloud reasoning locally.',
        ggufFile: 'Qwen2.5-32B-Instruct-Q4_K_M.gguf',
        ggufUrl: 'https://huggingface.co/bartowski/Qwen2.5-32B-Instruct-GGUF/resolve/main/Qwen2.5-32B-Instruct-Q4_K_M.gguf?download=true',
      },
      {
        id: 'qwen2.5-coder:32b', name: 'Qwen 2.5 Coder 32B', sizeGb: 19.9, purpose: 'Flagship Coding', fit: 'Compatible',
        reason: 'Top-tier local coding agent.',
        ggufFile: 'Qwen2.5-Coder-32B-Instruct-Q4_K_M.gguf',
        ggufUrl: 'https://huggingface.co/bartowski/Qwen2.5-Coder-32B-Instruct-GGUF/resolve/main/Qwen2.5-Coder-32B-Instruct-Q4_K_M.gguf?download=true',
      },
      {
        id: 'qwen3-vl:8b', name: 'Qwen 2.5 7B Instruct', sizeGb: 4.7, purpose: 'Fast Daily Chat', fit: 'Fast',
        reason: 'Quick responses alongside flagship models.',
        ggufFile: 'Qwen2.5-7B-Instruct-Q4_K_M.gguf',
        ggufUrl: 'https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF/resolve/main/Qwen2.5-7B-Instruct-Q4_K_M.gguf?download=true',
      },
    ],
  };
  return catalog[tier] ?? catalog.mid;
}

export const shadowRuntimeDir = (dataDir) => path.join(dataDir || os.tmpdir(), 'runtime', 'llama');
export const shadowModelsDir = (dataDir) => path.join(dataDir || os.tmpdir(), 'models');

function findLlamaServerBin(dir) {
  if (!dir || !fs.existsSync(dir)) return null;
  const target = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isFile() && e.name.toLowerCase() === target) return full;
      if (e.isDirectory()) stack.push(full);
    }
  }
  return null;
}

export function listDownloadedGgufs(dataDir) {
  const dir = shadowModelsDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  try {
    return fs.readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith('.gguf'))
      .map((f) => {
        const full = path.join(dir, f);
        const st = fs.statSync(full);
        return { name: f, path: full, sizeGb: Math.round((st.size / (1024 ** 3)) * 10) / 10 };
      });
  } catch {
    return [];
  }
}

export async function probeShadowRuntime(dataDir, baseUrl = SHADOW_LOCAL.baseUrl) {
  const binaryPath = dataDir ? findLlamaServerBin(shadowRuntimeDir(dataDir)) : null;
  let running = false;
  let models = [];
  try {
    const res = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(1200) });
    if (res.ok) {
      running = true;
      const data = await res.json();
      models = Array.isArray(data?.data) ? data.data.map((m) => m.id).filter(Boolean) : [];
    }
  } catch {}
  return { installed: !!binaryPath, binaryPath, running, models };
}

/** Pick the best self-contained prebuilt llama.cpp release archive for this OS/GPU. */
export function pickLlamaReleaseAsset(assets = [], { platform = process.platform, arch = process.arch, gpu = '' } = {}) {
  const names = assets.filter((a) => a && typeof a.name === 'string' && typeof a.browser_download_url === 'string');
  const find = (re) => names.find((a) => re.test(a.name));
  if (platform === 'win32') {
    if (arch === 'arm64') {
      return find(/^llama-.*-bin-win-cpu-arm64\.zip$/i) || find(/^llama-.*-bin-win-vulkan-arm64\.zip$/i) || null;
    }
    // Vulkan works on NVIDIA, AMD, and Intel GPUs without requiring CUDA Toolkit DLLs; CPU zip is universal fallback.
    return find(/^llama-.*-bin-win-vulkan-x64\.zip$/i) || find(/^llama-.*-bin-win-cpu-x64\.zip$/i) || null;
  }
  if (platform === 'darwin') {
    return arch === 'arm64'
      ? (find(/^llama-.*-bin-macos-arm64\.(tar\.gz|zip)$/i) || null)
      : (find(/^llama-.*-bin-macos-x64\.(tar\.gz|zip)$/i) || null);
  }
  return find(/^llama-.*-bin-ubuntu-x64\.(tar\.gz|zip)$/i) || find(/^llama-.*-bin-ubuntu-vulkan-x64\.(tar\.gz|zip)$/i) || null;
}

async function downloadFileWithProgress(url, destFile, onProgress = () => {}, label = 'Downloading…') {
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  const partFile = `${destFile}.part`;
  const res = await fetch(url, { headers: { 'User-Agent': 'SHADOW-Desktop' } });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length') || 0);
  const reader = res.body.getReader();
  const out = fs.createWriteStream(partFile);
  let doneBytes = 0;
  let lastPct = -1;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      doneBytes += value.byteLength;
      if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      if (total > 0) {
        const pct = Math.min(99, Math.round((doneBytes / total) * 100));
        if (pct !== lastPct) {
          lastPct = pct;
          onProgress({ status: `${label} (${pct}%)`, pct });
        }
      }
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    fs.renameSync(partFile, destFile);
  } catch (e) {
    try { out.destroy(); } catch {}
    try { if (fs.existsSync(partFile)) fs.unlinkSync(partFile); } catch {}
    throw e;
  }
}

/** Download and extract portable llama-server inside SHADOW's data directory (zero Ollama needed). */
export async function installShadowRuntime(dataDir, onProgress = () => {}) {
  const existing = findLlamaServerBin(shadowRuntimeDir(dataDir));
  if (existing) return { ok: true, binaryPath: existing, already: true };
  try {
    onProgress({ status: 'Fetching SHADOW built-in AI runtime info…', pct: null });
    const relRes = await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=8', {
      headers: { 'User-Agent': 'SHADOW-Desktop', Accept: 'application/vnd.github+json' },
    });
    if (!relRes.ok) return { ok: false, error: `GitHub release lookup failed (HTTP ${relRes.status}).` };
    const releases = await relRes.json();
    const { gpu } = await detectGpu();
    let asset = null;
    for (const rel of (Array.isArray(releases) ? releases : [])) {
      asset = pickLlamaReleaseAsset(rel.assets ?? [], { gpu });
      if (asset) break;
    }
    if (!asset) return { ok: false, error: 'No compatible built-in runtime binary found for this OS.' };

    const runtimeDir = shadowRuntimeDir(dataDir);
    fs.mkdirSync(runtimeDir, { recursive: true });
    const archivePath = path.join(runtimeDir, asset.name);
    await downloadFileWithProgress(asset.browser_download_url, archivePath, onProgress, 'Downloading SHADOW Built-in Runtime');

    onProgress({ status: 'Extracting SHADOW Built-in Runtime…', pct: 99 });
    if (process.platform === 'win32') {
      const ex = await execAsync('powershell', [
        '-NoProfile', '-Command',
        `Expand-Archive -Path '${archivePath.replace(/'/g, "''")}' -DestinationPath '${runtimeDir.replace(/'/g, "''")}' -Force`,
      ], 120000);
      if (!ex.ok) return { ok: false, error: ex.stderr || 'Failed to extract runtime archive.' };
    } else if (asset.name.endsWith('.zip')) {
      const ex = await execAsync('unzip', ['-o', archivePath, '-d', runtimeDir], 120000);
      if (!ex.ok) return { ok: false, error: ex.stderr || 'Failed to unzip runtime archive.' };
    } else {
      const ex = await execAsync('tar', ['-xzf', archivePath, '-C', runtimeDir], 120000);
      if (!ex.ok) return { ok: false, error: ex.stderr || 'Failed to extract runtime archive.' };
    }
    try { fs.unlinkSync(archivePath); } catch {}
    const bin = findLlamaServerBin(runtimeDir);
    if (!bin) return { ok: false, error: 'Runtime extracted, but llama-server binary was not found.' };
    if (process.platform !== 'win32') {
      try { fs.chmodSync(bin, 0o755); } catch {}
    }
    return { ok: true, binaryPath: bin };
  } catch (e) {
    return { ok: false, error: e?.message || 'Built-in runtime install failed.' };
  }
}

/** Download a GGUF model directly into SHADOW's models directory. */
export async function downloadGgufModel(dataDir, ggufUrl, ggufFile, onProgress = () => {}) {
  const dir = shadowModelsDir(dataDir);
  const dest = path.join(dir, ggufFile);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 10_000_000) {
    return { ok: true, path: dest, already: true };
  }
  try {
    await downloadFileWithProgress(ggufUrl, dest, onProgress, `Downloading ${ggufFile}`);
    return { ok: true, path: dest };
  } catch (e) {
    return { ok: false, error: e?.message || 'GGUF model download failed.' };
  }
}

let shadowServerProc = null;
/** Start SHADOW's built-in llama-server for the given GGUF model path. */
export async function startShadowRuntime(dataDir, modelPath, baseUrl = SHADOW_LOCAL.baseUrl) {
  const bin = findLlamaServerBin(shadowRuntimeDir(dataDir));
  if (!bin) return { ok: false, error: 'Built-in runtime is not installed yet.' };
  if (!modelPath || !fs.existsSync(modelPath)) return { ok: false, error: 'Selected local GGUF model file not found.' };
  const alias = path.basename(modelPath, '.gguf');
  const already = await probeShadowRuntime(dataDir, baseUrl);
  if (already.running && already.models.includes(alias)) {
    return { ok: true, already: true, model: alias, path: modelPath };
  }
  if (shadowServerProc && !shadowServerProc.killed) {
    try { shadowServerProc.kill(); } catch {}
    shadowServerProc = null;
  }
  if (already.running) {
    // Another llama-server instance from a previous session is holding the port with a different model.
    if (process.platform === 'win32') await execAsync('taskkill', ['/IM', 'llama-server.exe', '/F'], 5000);
    else await execAsync('pkill', ['-f', 'llama-server'], 5000);
    await new Promise((r) => setTimeout(r, 400));
  }
  const port = new URL(baseUrl).port || '11435';
  const threads = String(Math.max(4, os.cpus()?.length || 4));
  const { gpu, vramGb } = await detectGpu().catch(() => ({ gpu: '', vramGb: 0 }));
  const hasDiscreteGpu = /nvidia|geforce|rtx|gtx|radeon rx/i.test(gpu) && (vramGb || 0) >= 4;
  let exitedCode = null;
  try {
    const child = spawn(bin, [
      '--model', modelPath,
      '--alias', alias,
      '--host', '127.0.0.1',
      '--port', port,
      '--ctx-size', hasDiscreteGpu ? '16384' : '4096',
      '--parallel', '1',
      '--threads', threads,
      '--jinja',
      '-ngl', hasDiscreteGpu ? 'auto' : '0',
    ], {
      cwd: path.dirname(bin),
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('exit', (code) => { exitedCode = code ?? 1; });
    child.unref();
    shadowServerProc = child;
  } catch (e) {
    return { ok: false, error: e?.message || 'Failed to start built-in runtime.' };
  }
  // Cold-loading a 4-9 GB GGUF on laptop CPU/Vulkan can take 20-60s; wait up to 90s.
  for (let i = 0; i < 180; i++) {
    if (exitedCode !== null) {
      return { ok: false, error: `Built-in runtime exited early (code ${exitedCode}). Try a smaller model like Qwen 2.5 3B.` };
    }
    await new Promise((r) => setTimeout(r, 500));
    const st = await probeShadowRuntime(dataDir, baseUrl);
    if (st.running) return { ok: true, model: alias, path: modelPath };
  }
  return { ok: false, error: 'Built-in runtime is still loading the model. Wait 10 seconds and click Scan or Run Built-in again.' };
}

/** Full hardware + local runtime inspection. */
export async function inspectHardware(dataDir) {
  const cpus = os.cpus() ?? [];
  const ramGb = Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10;
  const freeRamGb = Math.round((os.freemem() / (1024 ** 3)) * 10) / 10;
  const diskGb = freeDiskGb(dataDir);
  const { gpu, vramGb } = await detectGpu();
  const [ollama, lmStudioRunning, shadowRuntime] = await Promise.all([
    probeOllamaStatus(),
    probeLmStudio(),
    probeShadowRuntime(dataDir),
  ]);
  const downloadedGgufs = listDownloadedGgufs(dataDir);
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
    shadowRuntime,
    downloadedGgufs,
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
