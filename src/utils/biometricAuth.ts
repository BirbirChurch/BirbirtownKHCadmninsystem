import type { OrgUnitId, Role } from '../types';

const STORAGE_KEY = 'khc_webauthn_biometric_v1';

export interface BiometricAccountRef {
  accountKey: string;
  role: Role;
  unitId?: OrgUnitId | null;
  chapel?: string | null;
  teacherId?: number | null;
  teacherName?: string | null;
  displayLabel: string;
}

export interface StoredBiometricCredential {
  credentialId: string; // base64url
  publicKeySpki: string; // base64url DER SubjectPublicKeyInfo
  alg: number; // -7 = ES256, -257 = RS256
  rpId: string;
  signCount: number;
  accountKey: string;
  role: Role;
  unitId?: OrgUnitId | null;
  chapel?: string | null;
  teacherId?: number | null;
  teacherName?: string | null;
  displayLabel: string;
  deviceLabel: string;
  createdAt: string;
  lastUsedAt?: string;
}

export interface BiometricSupportStatus {
  supported: boolean;
  platformAvailable: boolean;
  isSecureContext: boolean;
  reasonAm?: string;
  reasonEn?: string;
}

export interface BiometricActionResult {
  ok: boolean;
  credential?: StoredBiometricCredential;
  errorAm?: string;
  errorEn?: string;
  cancelled?: boolean;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Browser Device';
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone (Touch/Face ID)';
  if (/iPad/i.test(ua)) return 'iPad (Touch/Face ID)';
  if (/Android/i.test(ua)) return 'Android Device';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac (Touch ID)';
  if (/Windows/i.test(ua)) return 'Windows (Hello)';
  if (/Linux/i.test(ua)) return 'Linux Device';
  return 'Browser Device';
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Converts an ASN.1 DER encoded ECDSA signature (SEQUENCE { INTEGER r, INTEGER s })
 * into raw IEEE P1363 format (r || s, 64 bytes for P-256) required by Web Crypto.
 */
function derToP1363Signature(der: Uint8Array, partLength = 32): Uint8Array | null {
  if (der.length < 8 || der[0] !== 0x30) return null;
  let offset = 2;
  if (der[1] & 0x80) {
    const lenBytes = der[1] & 0x7f;
    offset = 2 + lenBytes;
  }
  if (offset + 2 > der.length || der[offset] !== 0x02) return null;
  const rLen = der[offset + 1];
  const rStart = offset + 2;
  const rEnd = rStart + rLen;
  if (rEnd + 2 > der.length || der[rEnd] !== 0x02) return null;
  const sLen = der[rEnd + 1];
  const sStart = rEnd + 2;
  const sEnd = sStart + sLen;
  if (sEnd > der.length) return null;

  let r = der.slice(rStart, rEnd);
  let s = der.slice(sStart, sEnd);
  while (r.length > partLength && r[0] === 0) r = r.slice(1);
  while (s.length > partLength && s[0] === 0) s = s.slice(1);
  if (r.length > partLength || s.length > partLength) return null;

  const out = new Uint8Array(partLength * 2);
  out.set(r, partLength - r.length);
  out.set(s, partLength * 2 - s.length);
  return out;
}

function readAllCredentials(): StoredBiometricCredential[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredBiometricCredential =>
        item &&
        typeof item === 'object' &&
        typeof item.credentialId === 'string' &&
        typeof item.publicKeySpki === 'string' &&
        typeof item.accountKey === 'string' &&
        typeof item.role === 'string'
    );
  } catch {
    return [];
  }
}

function saveAllCredentials(list: StoredBiometricCredential[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildBiometricAccountKey(
  role: Role,
  unitId?: OrgUnitId | null,
  chapel?: string | null,
  teacherId?: number | null
): string {
  if (role === 'admin') return 'admin';
  if (role === 'children_coordinator') return 'children_coordinator';
  if (role === 'youth_coordinator') return 'youth_coordinator';
  if (role === 'teacher' && teacherId !== undefined && teacherId !== null) {
    return `teacher:${teacherId}`;
  }
  if (chapel) return `chapel:${String(chapel).trim()}`;
  if (unitId) return `unit:${unitId}`;
  return `role:${role}`;
}

export function getStoredBiometricCredentials(): StoredBiometricCredential[] {
  return readAllCredentials();
}

export function getCredentialsForAccount(accountKey: string): StoredBiometricCredential[] {
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  return readAllCredentials().filter((c) => c.accountKey === accountKey && (!host || c.rpId === host));
}

export function getTeacherBiometricCredentials(): StoredBiometricCredential[] {
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  return readAllCredentials().filter(
    (c) => c.role === 'teacher' && c.accountKey.startsWith('teacher:') && (!host || c.rpId === host)
  );
}

export function removeBiometricCredential(credentialId: string): void {
  const next = readAllCredentials().filter((c) => c.credentialId !== credentialId);
  saveAllCredentials(next);
}

export async function checkBiometricSupport(): Promise<BiometricSupportStatus> {
  if (typeof window === 'undefined') {
    return {
      supported: false,
      platformAvailable: false,
      isSecureContext: false,
      reasonAm: 'የጣት አሻራ በዚህ አካባቢ አይደገፍም።',
      reasonEn: 'Fingerprint sign-in is unavailable in this environment.'
    };
  }

  if (!window.isSecureContext) {
    return {
      supported: false,
      platformAvailable: false,
      isSecureContext: false,
      reasonAm: 'የጣት አሻራ ለመጠቀም ደህንነቱ የተጠበቀ HTTPS ግንኙነት ያስፈልጋል።',
      reasonEn: 'Fingerprint sign-in requires a secure HTTPS connection.'
    };
  }

  if (typeof window.PublicKeyCredential === 'undefined' || !navigator.credentials?.create) {
    return {
      supported: false,
      platformAvailable: false,
      isSecureContext: true,
      reasonAm: 'ይህ ብራውዘር የጣት አሻራ (WebAuthn) አገልግሎትን አይደግፍም።',
      reasonEn: 'This browser does not support WebAuthn fingerprint sign-in.'
    };
  }

  let platformAvailable = false;
  try {
    platformAvailable = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    platformAvailable = false;
  }

  if (!platformAvailable) {
    return {
      supported: true,
      platformAvailable: false,
      isSecureContext: true,
      reasonAm:
        'በዚህ መሣሪያ ላይ የጣት አሻራ / Face ID / Windows Hello አልተገኘም ወይም አልነቃም። በPIN መግባት ይችላሉ።',
      reasonEn:
        'No active fingerprint / Face ID / Windows Hello sensor was detected on this device. You can still sign in with PIN.'
    };
  }

  return {
    supported: true,
    platformAvailable: true,
    isSecureContext: true
  };
}

function mapWebAuthnError(err: unknown, mode: 'enroll' | 'verify'): { errorAm: string; errorEn: string; cancelled?: boolean } {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: string }).name) : '';
  const msg = err && typeof err === 'object' && 'message' in err ? String((err as { message: string }).message) : '';

  if (name === 'SecurityError' || /permissions policy|publickey-credentials|not allowed in this document/i.test(msg)) {
    return {
      errorAm:
        'በዚህ የተካተተ (iframe) መስኮት ውስጥ የጣት አሻራ ፍቃድ ተገድቧል። እባክዎ ገጹን በቀጥታ የብራውዘር ታብ (ወይም በስልክ PWA) ይክፈቱ።',
      errorEn:
        'Fingerprint access is restricted inside this embedded frame. Please open the app directly in its own browser tab (or installed PWA).'
    };
  }

  if (name === 'NotAllowedError' || name === 'AbortError') {
    return {
      cancelled: true,
      errorAm:
        mode === 'enroll'
          ? 'የጣት አሻራ ምዝገባ ተሰርዟል ወይም ጊዜው አልፏል።'
          : 'የጣት አሻራ ማረጋገጫ ተሰርዟል ወይም ጊዜው አልፏል።',
      errorEn:
        mode === 'enroll'
          ? 'Fingerprint enrollment was cancelled or timed out.'
          : 'Fingerprint verification was cancelled or timed out.'
    };
  }

  if (name === 'InvalidStateError') {
    return {
      errorAm: 'ይህ የጣት አሻራ ቀድሞውኑ በዚህ መሣሪያ ላይ ተመዝግቧል።',
      errorEn: 'This fingerprint is already registered on this device.'
    };
  }

  if (name === 'NotSupportedError') {
    return {
      errorAm: 'ይህ መሣሪያ የሚፈለገውን የጣት አሻራ ደህንነት ዘዴ አይደግፍም።',
      errorEn: 'This device does not support the required fingerprint security method.'
    };
  }

  return {
    errorAm:
      mode === 'enroll'
        ? 'የጣት አሻራ መመዝገብ አልተቻለም። እባክዎ እንደገና ይሞክሩ ወይም በPIN ይግቡ።'
        : 'የጣት አሻራ ማረጋገጥ አልተቻለም። እባክዎ እንደገና ይሞክሩ ወይም በPIN ይግቡ።',
    errorEn:
      mode === 'enroll'
        ? 'Could not register fingerprint. Please try again or use your PIN.'
        : 'Could not verify fingerprint. Please try again or use your PIN.'
  };
}

export async function enrollBiometricCredential(account: BiometricAccountRef): Promise<BiometricActionResult> {
  const status = await checkBiometricSupport();
  if (!status.supported || !status.platformAvailable) {
    return {
      ok: false,
      errorAm: status.reasonAm || 'የጣት አሻራ በዚህ መሣሪያ ላይ አይገኝም።',
      errorEn: status.reasonEn || 'Fingerprint authentication is unavailable on this device.'
    };
  }

  const rpId = window.location.hostname;
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userIdBytes = new TextEncoder().encode(account.accountKey.slice(0, 64));
  const existing = getCredentialsForAccount(account.accountKey);

  try {
    const cred = (await navigator.credentials.create({
      publicKey: {
        rp: {
          name: 'Birbir Town Kale Heywet Church',
          id: rpId
        },
        user: {
          id: bytesToArrayBuffer(userIdBytes),
          name: account.accountKey,
          displayName: account.displayLabel
        },
        challenge: bytesToArrayBuffer(challenge),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 }, // ES256
          { type: 'public-key', alg: -257 } // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred'
        },
        excludeCredentials: existing.map((c) => ({
          type: 'public-key',
          id: bytesToArrayBuffer(base64UrlToBytes(c.credentialId)),
          transports: ['internal']
        })),
        timeout: 60000,
        attestation: 'none'
      }
    })) as PublicKeyCredential | null;

    if (!cred) {
      return {
        ok: false,
        cancelled: true,
        errorAm: 'የጣት አሻራ ምዝገባ አልተጠናቀቀም።',
        errorEn: 'Fingerprint enrollment was not completed.'
      };
    }

    const attResp = cred.response as AuthenticatorAttestationResponse;
    if (typeof attResp.getPublicKey !== 'function') {
      return {
        ok: false,
        errorAm: 'ይህ ብራውዘር የጣት አሻራ ቁልፍን ማንበብ አልቻለም። እባክዎ የዘመነ Chrome/Safari/Edge ይጠቀሙ።',
        errorEn: 'This browser cannot export the public key for verification. Please use an updated Chrome/Safari/Edge browser.'
      };
    }

    const spkiBuf = attResp.getPublicKey();
    if (!spkiBuf) {
      return {
        ok: false,
        errorAm: 'የጣት አሻራ ቁልፍ መፍጠር አልተቻለም።',
        errorEn: 'Could not read the fingerprint public key.'
      };
    }

    const alg = typeof attResp.getPublicKeyAlgorithm === 'function' ? attResp.getPublicKeyAlgorithm() : -7;
    if (alg !== -7 && alg !== -257) {
      return {
        ok: false,
        errorAm: 'ያልተደገፈ የጣት አሻራ ቁልፍ አይነት ተገኝቷል።',
        errorEn: 'Unsupported fingerprint key algorithm returned.'
      };
    }

    const record: StoredBiometricCredential = {
      credentialId: bytesToBase64Url(new Uint8Array(cred.rawId)),
      publicKeySpki: bytesToBase64Url(new Uint8Array(spkiBuf)),
      alg,
      rpId,
      signCount: 0,
      accountKey: account.accountKey,
      role: account.role,
      unitId: account.unitId ?? null,
      chapel: account.chapel ?? null,
      teacherId: account.teacherId ?? null,
      teacherName: account.teacherName ?? null,
      displayLabel: account.displayLabel,
      deviceLabel: detectDeviceLabel(),
      createdAt: new Date().toISOString()
    };

    // Replace any older credential for this exact account on this device only after success
    const others = readAllCredentials().filter((c) => !(c.accountKey === account.accountKey && c.rpId === rpId));
    saveAllCredentials([record, ...others]);

    return { ok: true, credential: record };
  } catch (err) {
    const mapped = mapWebAuthnError(err, 'enroll');
    return { ok: false, ...mapped };
  }
}

export async function verifyBiometricAssertion(
  candidates: StoredBiometricCredential[]
): Promise<BiometricActionResult> {
  if (!candidates || candidates.length === 0) {
    return {
      ok: false,
      errorAm: 'ለዚህ ገጽ በዚህ መሣሪያ ላይ የተመዘገበ የጣት አሻራ የለም። መጀመሪያ በPIN ገብተው ይመዝግቡ።',
      errorEn: 'No fingerprint is registered for this page on this device yet. Sign in with PIN first to enroll.'
    };
  }

  const status = await checkBiometricSupport();
  if (!status.supported || !status.platformAvailable) {
    return {
      ok: false,
      errorAm: status.reasonAm || 'የጣት አሻራ በዚህ መሣሪያ ላይ አይገኝም።',
      errorEn: status.reasonEn || 'Fingerprint authentication is unavailable on this device.'
    };
  }

  const rpId = window.location.hostname;
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const expectedChallengeB64 = bytesToBase64Url(challenge);

  try {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: bytesToArrayBuffer(challenge),
        rpId,
        allowCredentials: candidates.map((c) => ({
          type: 'public-key',
          id: bytesToArrayBuffer(base64UrlToBytes(c.credentialId)),
          transports: ['internal']
        })),
        userVerification: 'required',
        timeout: 60000
      }
    })) as PublicKeyCredential | null;

    if (!assertion) {
      return {
        ok: false,
        cancelled: true,
        errorAm: 'የጣት አሻራ ማረጋገጫ አልተጠናቀቀም።',
        errorEn: 'Fingerprint verification was not completed.'
      };
    }

    const returnedId = bytesToBase64Url(new Uint8Array(assertion.rawId));
    const matched = candidates.find((c) => c.credentialId === returnedId);
    if (!matched) {
      return {
        ok: false,
        errorAm: 'የጣት አሻራው ከዚህ ገጽ መለያ ጋር አልተዛመደም።',
        errorEn: 'Fingerprint did not match the enrolled credential for this page.'
      };
    }

    const resp = assertion.response as AuthenticatorAssertionResponse;
    const clientDataBytes = new Uint8Array(resp.clientDataJSON);
    const clientData = JSON.parse(new TextDecoder().decode(clientDataBytes)) as {
      type?: string;
      challenge?: string;
      origin?: string;
    };

    if (
      clientData.type !== 'webauthn.get' ||
      clientData.challenge !== expectedChallengeB64 ||
      clientData.origin !== window.location.origin
    ) {
      return {
        ok: false,
        errorAm: 'የደህንነት ማረጋገጫው አልተሳካም። እባክዎ እንደገና ይሞክሩ።',
        errorEn: 'Security challenge check failed. Please try again.'
      };
    }

    const authData = new Uint8Array(resp.authenticatorData);
    if (authData.length < 37) {
      return {
        ok: false,
        errorAm: 'የጣት አሻራ መረጃ ትክክል አይደለም።',
        errorEn: 'Invalid authenticator data received.'
      };
    }

    // Verify RP ID hash
    const expectedRpHash = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId))
    );
    for (let i = 0; i < 32; i++) {
      if (authData[i] !== expectedRpHash[i]) {
        return {
          ok: false,
          errorAm: 'የጣቢያ ማረጋገጫው አልተዛመደም።',
          errorEn: 'Origin RP ID verification failed.'
        };
      }
    }

    // Verify User Present (bit 0) AND User Verified (bit 2)
    const flags = authData[32];
    if ((flags & 0x01) !== 0x01 || (flags & 0x04) !== 0x04) {
      return {
        ok: false,
        errorAm: 'የጣት አሻራ ማረጋገጫ አልተፈጸመም። እባክዎ ጣትዎን እንደገና ያስቀምጡ።',
        errorEn: 'Biometric user verification flag was not confirmed. Please try again.'
      };
    }

    // Signature verification over authenticatorData || SHA-256(clientDataJSON)
    const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytesToArrayBuffer(clientDataBytes)));
    const signedData = new Uint8Array(authData.length + clientDataHash.length);
    signedData.set(authData, 0);
    signedData.set(clientDataHash, authData.length);

    const spkiBytes = base64UrlToBytes(matched.publicKeySpki);
    const sigBytes = new Uint8Array(resp.signature);

    let verified = false;
    if (matched.alg === -7) {
      const cryptoKey = await crypto.subtle.importKey(
        'spki',
        bytesToArrayBuffer(spkiBytes),
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );
      const rawSig = derToP1363Signature(sigBytes, 32);
      if (rawSig) {
        verified = await crypto.subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          cryptoKey,
          bytesToArrayBuffer(rawSig),
          bytesToArrayBuffer(signedData)
        );
      }
    } else if (matched.alg === -257) {
      const cryptoKey = await crypto.subtle.importKey(
        'spki',
        bytesToArrayBuffer(spkiBytes),
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
      verified = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        cryptoKey,
        bytesToArrayBuffer(sigBytes),
        bytesToArrayBuffer(signedData)
      );
    }

    if (!verified) {
      return {
        ok: false,
        errorAm: 'የጣት አሻራ ፊርማ ማረጋገጫ አልተሳካም።',
        errorEn: 'Fingerprint signature verification failed.'
      };
    }

    // Verify monotonic sign counter when non-zero
    const signCount =
      ((authData[33] << 24) | (authData[34] << 16) | (authData[35] << 8) | authData[36]) >>> 0;
    if (matched.signCount > 0 && signCount > 0 && signCount <= matched.signCount) {
      return {
        ok: false,
        errorAm: 'የጣት አሻራ መለያ ቆጣሪ ተዛብቷል። እባክዎ በPIN ገብተው አሻራዎን እንደገና ይመዝግቡ።',
        errorEn: 'Authenticator counter check failed. Please sign in with PIN and re-enroll.'
      };
    }

    const updated: StoredBiometricCredential = {
      ...matched,
      signCount: signCount > 0 ? signCount : matched.signCount,
      lastUsedAt: new Date().toISOString()
    };
    const nextList = readAllCredentials().map((c) =>
      c.credentialId === matched.credentialId ? updated : c
    );
    saveAllCredentials(nextList);

    return { ok: true, credential: updated };
  } catch (err) {
    const mapped = mapWebAuthnError(err, 'verify');
    return { ok: false, ...mapped };
  }
}
