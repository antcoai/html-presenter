// Mã hoá / giải mã khoá API bằng Electron safeStorage (DPAPI trên Windows, Keychain trên macOS).
// Ưu tiên API bất đồng bộ của Electron 45+ (isAsyncEncryptionAvailable / encryptStringAsync / decryptStringAsync)
// để không phát cảnh báo deprecated; khi chạy ngoài Electron (web hoặc test Node), fallback về file quyền 0o600.
'use strict';

let safeStorage = null;
try {
  const e = require('electron');
  if (e && e.safeStorage) safeStorage = e.safeStorage;
} catch {}

const PREFIX = 'enc:';

const hasAsync = () => !!(
  safeStorage
  && typeof safeStorage.isAsyncEncryptionAvailable === 'function'
  && typeof safeStorage.encryptStringAsync === 'function'
  && typeof safeStorage.decryptStringAsync === 'function'
);

function canEncryptSync() {
  if (hasAsync()) return false;
  try { return !!(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()); }
  catch { return false; }
}

async function canEncryptAsync() {
  try {
    if (hasAsync()) return !!(await safeStorage.isAsyncEncryptionAvailable());
    return canEncryptSync();
  } catch {
    return false;
  }
}

const isEncrypted = val => typeof val === 'string' && val.startsWith(PREFIX);

function encryptSecret(plain) {
  const s = String(plain || '').trim();
  if (!s || isEncrypted(s)) return s;
  if (!canEncryptSync()) return s;
  try { return PREFIX + safeStorage.encryptString(s).toString('base64'); } catch { return s; }
}

function decryptSecret(stored) {
  const s = String(stored || '').trim();
  if (!s || !isEncrypted(s)) return s;
  if (!canEncryptSync()) return '';
  try { return safeStorage.decryptString(Buffer.from(s.slice(PREFIX.length), 'base64')); } catch { return ''; }
}

async function encryptSecretAsync(plain) {
  const s = String(plain || '').trim();
  if (!s || isEncrypted(s)) return s;
  if (!(await canEncryptAsync())) return s;
  try {
    const buf = hasAsync() ? await safeStorage.encryptStringAsync(s) : safeStorage.encryptString(s);
    return PREFIX + Buffer.from(buf).toString('base64');
  } catch {
    return s;
  }
}

async function decryptSecretAsync(stored) {
  const s = String(stored || '').trim();
  if (!s || !isEncrypted(s)) return s;
  if (!(await canEncryptAsync())) return '';
  try {
    const buf = Buffer.from(s.slice(PREFIX.length), 'base64');
    return hasAsync() ? await safeStorage.decryptStringAsync(buf) : safeStorage.decryptString(buf);
  } catch {
    return '';
  }
}

module.exports = {
  hasAsync,
  isEncrypted,
  canEncryptAsync,
  encryptSecret,
  decryptSecret,
  encryptSecretAsync,
  decryptSecretAsync,
};
