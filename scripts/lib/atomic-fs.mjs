/**
 * Atomic JSON / text file writer with cross-process collision prevention and
 * Windows EPERM/EBUSY retry backoff, plus numeric/SemVer sorting utilities.
 */
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback busy wait for restricted environments
    }
  }
}

/**
 * Atomically write UTF-8 text to `dst` via a unique temp file.
 * Uses PID + timestamp + random nonce to prevent same-process concurrent races,
 * and retries transient EPERM/EBUSY errors on Windows.
 */
export function atomicWriteText(dst, content) {
  const dir = dirname(dst);
  mkdirSync(dir, { recursive: true });
  const nonce = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmp = `${dst}.${nonce}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  const delays = [20, 60, 150];
  let lastErr = null;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      renameSync(tmp, dst);
      return;
    } catch (err) {
      lastErr = err;
      const code = err && typeof err === 'object' ? err.code : '';
      const retryable = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
      if (!retryable || attempt === delays.length) break;
      sleepSync(delays[attempt]);
    }
  }
  try {
    unlinkSync(tmp);
  } catch {}
  throw lastErr;
}

export function atomicWriteJson(dst, obj, space = 2) {
  const text = space ? JSON.stringify(obj, null, space) : JSON.stringify(obj);
  atomicWriteText(dst, text);
}

/**
 * Parse a loose SemVer/version directory name (e.g. "v22.14.0", "20.11", "v8.9.4")
 * into comparable numeric parts for descending sort (newest version first).
 */
export function compareSemverDesc(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split(/[^0-9]+/).filter(Boolean).map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split(/[^0-9]+/).filter(Boolean).map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return db - da;
  }
  return String(b || '').localeCompare(String(a || ''));
}

/**
 * Compare filenames with embedded numeric suffix (e.g. thread_history_10.sqlite vs thread_history_9.sqlite)
 * in ascending numeric order so the last element is the highest numbered file.
 */
export function compareNumericSuffixAsc(a, b) {
  const ma = String(a || '').match(/(\d+)(?=\.[^.]+$|$)/);
  const mb = String(b || '').match(/(\d+)(?=\.[^.]+$|$)/);
  const na = ma ? parseInt(ma[1], 10) : 0;
  const nb = mb ? parseInt(mb[1], 10) : 0;
  if (na !== nb) return na - nb;
  return String(a || '').localeCompare(String(b || ''));
}
