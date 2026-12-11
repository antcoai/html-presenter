// Mã hoá / giải mã khoá API bằng Electron safeStorage (DPAPI trên Windows, Keychain trên macOS).
// Khi chạy ngoài Electron (bản web hoặc unit test Node), tự fallback sang lưu file quyền 0o600.
'use strict';

let safeStorage = null;
try {
  const e = require('electron');
  if (e && e.safeStorage) safeStorage = e.safeStorage;
} catch {}

const PREFIX = 'enc:';

function canEncrypt() {
  try { return !!(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()); }
  catch { return false; }
}

const isEncrypted = val => typeof val === 'string' && val.startsWith(PREFIX);

function encryptSecret(plain) {
  const s = String(plain || '').trim();
  if (!s) return '';
  if (isEncrypted(s)) return s;
  if (!canEncrypt()) return s;
  try {
    return PREFIX + safeStorage.encryptString(s).toString('base64');
  } catch {
    return s;
  }
}

function decryptSecret(stored) {
  const s = String(stored || '').trim();
  if (!s) return '';
  if (!isEncrypted(s)) return s;
  if (!canEncrypt()) return '';
  try {
    return safeStorage.decryptString(Buffer.from(s.slice(PREFIX.length), 'base64'));
  } catch {
    return '';
  }
}

module.exports = { encryptSecret, decryptSecret, isEncrypted, canEncrypt };
