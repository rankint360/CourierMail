import { TOTP, Secret } from 'otpauth';
import { digest, token, unseal } from './security.mjs';

export function authenticator(secret, email = '') {
  return new TOTP({ issuer: 'Zavrill', label: email, algorithm: 'SHA1', digits: 6, period: 30, secret: Secret.fromBase32(secret) });
}
export function newAuthenticator(email) {
  const secret = new Secret({ size: 20 }).base32;
  return { secret, uri: authenticator(secret, email).toString() };
}
// Validation and the replay guard are synchronous, so consuming a step is atomic in SQLite.
export function consumeFactor(store, user, code, appSecret) {
  if (!user.mfa_secret) return true;
  const supplied = String(code || '').trim();
  if (/^\d{6}$/.test(supplied)) {
    const clock = Date.now();
    const delta = authenticator(unseal(user.mfa_secret, appSecret)).validate({ token: supplied, window: 1, timestamp: clock });
    if (delta === null) return false;
    const step = Math.floor(clock / 30000) + delta;
    return Boolean(store.run('UPDATE users SET mfa_last_step=? WHERE id=? AND mfa_last_step<?', step, user.id, step).changes);
  }
  const codes = JSON.parse(user.recovery_codes);
  const index = codes.indexOf(digest(supplied));
  if (index < 0) return false;
  codes.splice(index, 1);
  return Boolean(store.run('UPDATE users SET recovery_codes=? WHERE id=? AND recovery_codes=?', JSON.stringify(codes), user.id, user.recovery_codes).changes);
}
export function recoveryCodes() {
  const codes = Array.from({ length: 8 }, () => token().slice(0, 16));
  return { codes, hashes: JSON.stringify(codes.map(digest)) };
}
