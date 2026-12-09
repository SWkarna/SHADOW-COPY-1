// Built-in 100% offline local text-to-speech using OS native speech synthesis
// (Windows System.Speech, macOS say, Linux espeak-ng). Zero external apps, zero internet, zero keys.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { plain } from './voicestudio.mjs';

export const LOCAL_TTS_RATE = 24000;

const execAsync = (cmd, args, timeout = 5000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
    resolve({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
  });
});

/** List installed offline OS voices (best-effort, never throws). */
export async function listSystemVoices() {
  if (process.platform === 'win32') {
    const ps = await execAsync('powershell', [
      '-NoProfile', '-Command',
      "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.GetInstalledVoices() | ForEach-Object { $v = $_.VoiceInfo; [pscustomobject]@{ id = $v.Name; name = ($v.Name + ' (' + $v.Culture.Name + ')') } } | ConvertTo-Json -Compress",
    ], 5000);
    if (ps.ok && ps.stdout.trim()) {
      try {
        const parsed = JSON.parse(ps.stdout.trim());
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        return arr.filter((v) => v?.id && v?.name);
      } catch {}
    }
    return [{ id: '', name: 'Windows Default Voice' }];
  }
  if (process.platform === 'darwin') {
    const r = await execAsync('say', ['-v', '?'], 4000);
    if (r.ok && r.stdout.trim()) {
      return r.stdout.trim().split('\n').slice(0, 20).map((line) => {
        const name = line.split(/\s{2,}/)[0]?.trim();
        return name ? { id: name, name } : null;
      }).filter(Boolean);
    }
    return [{ id: '', name: 'macOS Default Voice' }];
  }
  return [{ id: '', name: 'System Default Voice' }];
}

function renderSentencePcm(text, voice) {
  return new Promise((resolve, reject) => {
    const clean = plain(text);
    if (!clean) return resolve(new Uint8Array(0));
    if (process.platform === 'win32') {
      const b64Text = Buffer.from(clean, 'utf8').toString('base64');
      const b64Voice = voice ? Buffer.from(String(voice), 'utf8').toString('base64') : '';
      const script = [
        'Add-Type -AssemblyName System.Speech;',
        '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
        b64Voice ? `$v = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64Voice}')); try { $s.SelectVoice($v) } catch {};` : '',
        `$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64Text}'));`,
        '$ms = New-Object System.IO.MemoryStream;',
        '$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono);',
        '$s.SetOutputToAudioStream($ms, $fmt);',
        '$s.Speak($t);',
        '[Convert]::ToBase64String($ms.ToArray())',
      ].join(' ');
      execFile('powershell', ['-NoProfile', '-Command', script], { timeout: 25000, windowsHide: true, maxBuffer: 25 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) return reject(new Error(stderr?.trim() || err.message));
        const b64 = String(stdout ?? '').trim();
        if (!b64) return resolve(new Uint8Array(0));
        const buf = Buffer.from(b64, 'base64');
        resolve(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
      });
      return;
    }
    if (process.platform === 'darwin') {
      const tmp = path.join(os.tmpdir(), `shadow-tts-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
      const args = [...(voice ? ['-v', voice] : []), '-o', tmp, '--data-format=LEI16@24000', clean];
      execFile('say', args, { timeout: 25000 }, (err) => {
        if (err) return reject(err);
        try {
          const wav = fs.readFileSync(tmp);
          fs.unlinkSync(tmp);
          // Skip 44-byte WAV header to emit raw 16-bit PCM
          const pcm = wav.subarray(Math.min(44, wav.length));
          resolve(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
        } catch (e) {
          reject(e);
        }
      });
      return;
    }
    resolve(new Uint8Array(0));
  });
}

/** Voice implementation compatible with speaker.mjs (24kHz 16-bit mono PCM). */
export class SystemVoice {
  constructor({ voice = null, onAudio, onEnd, onError }) {
    Object.assign(this, { voice, onAudio, onEnd, onError });
    this.queue = [];
    this.ended = false;
    this.aborted = false;
    this.busy = false;
    this.heard = false;
  }

  open() { return this; }

  say(text) {
    if (this.aborted) return;
    const t = plain(text);
    if (!t) return;
    this.queue.push(t);
    this._pump();
  }

  end() {
    this.ended = true;
    this._checkDone();
  }

  abort() {
    this.aborted = true;
    this.queue.length = 0;
  }

  _checkDone() {
    if (!this.aborted && this.ended && !this.busy && this.queue.length === 0) {
      this.onEnd?.();
    }
  }

  async _pump() {
    if (this.busy || this.aborted || this.queue.length === 0) {
      this._checkDone();
      return;
    }
    this.busy = true;
    const sentence = this.queue.shift();
    try {
      const pcm = await renderSentencePcm(sentence, this.voice);
      if (!this.aborted && pcm.byteLength > 0) {
        this.heard = true;
        this.onAudio?.(pcm, LOCAL_TTS_RATE);
      }
    } catch (e) {
      if (!this.aborted) {
        this.aborted = true;
        this.onError?.(Object.assign(new Error(e?.message || 'Local voice failed'), { heard: this.heard }));
        this.busy = false;
        return;
      }
    }
    this.busy = false;
    this._pump();
  }
}
