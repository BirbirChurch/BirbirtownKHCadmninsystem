export type DevicePerfTier = 'low' | 'balanced' | 'high';
export type NetworkSpeedTier = 'slow' | 'normal';
export type BrowserFamily = 'safari' | 'firefox' | 'chrome' | 'edge' | 'samsung' | 'other';

export interface AdaptiveDeviceProfile {
  tier: DevicePerfTier;
  network: NetworkSpeedTier;
  reducedMotion: boolean;
  isTouchDevice: boolean;
  isIOS: boolean;
  isLegacyBrowser: boolean;
  browser: BrowserFamily;
  deviceMemoryGB: number | null;
  cpuCores: number | null;
}

interface NetworkInfoLike {
  saveData?: boolean;
  effectiveType?: string;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorWithHints extends Navigator {
  deviceMemory?: number;
  connection?: NetworkInfoLike;
  mozConnection?: NetworkInfoLike;
  webkitConnection?: NetworkInfoLike;
}

let cachedProfile: AdaptiveDeviceProfile | null = null;
let listenersInstalled = false;

function detectBrowserFamily(ua: string): BrowserFamily {
  const lower = ua.toLowerCase();
  if (lower.includes('samsungbrowser')) return 'samsung';
  if (lower.includes('edg/') || lower.includes('edge/')) return 'edge';
  if (lower.includes('firefox') || lower.includes('fxios')) return 'firefox';
  if (lower.includes('chrome') || lower.includes('crios')) return 'chrome';
  if (lower.includes('safari') && !lower.includes('chrome') && !lower.includes('android')) {
    return 'safari';
  }
  return 'other';
}

function detectLegacyBrowser(ua: string): boolean {
  const lower = ua.toLowerCase();
  if (lower.includes('ucbrowser') || lower.includes('opera mini') || lower.includes('msie') || lower.includes('trident/')) {
    return true;
  }
  const iosMatch = lower.match(/os (\d+)_(\d+)/);
  if (iosMatch && Number(iosMatch[1]) < 15) return true;
  const androidMatch = lower.match(/android (\d+)(?:\.(\d+))?/);
  if (androidMatch && Number(androidMatch[1]) < 9) return true;
  const chromeMatch = lower.match(/chrome\/(\d+)/);
  if (chromeMatch && Number(chromeMatch[1]) < 90) return true;
  const ffMatch = lower.match(/firefox\/(\d+)/);
  if (ffMatch && Number(ffMatch[1]) < 88) return true;
  return false;
}

function getNetworkInfo(nav: NavigatorWithHints): NetworkInfoLike | undefined {
  return nav.connection || nav.mozConnection || nav.webkitConnection;
}

export function computeAdaptiveDeviceProfile(): AdaptiveDeviceProfile {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      tier: 'high',
      network: 'normal',
      reducedMotion: false,
      isTouchDevice: false,
      isIOS: false,
      isLegacyBrowser: false,
      browser: 'other',
      deviceMemoryGB: null,
      cpuCores: null
    };
  }

  const nav = navigator as NavigatorWithHints;
  const ua = nav.userAgent || '';
  const browser = detectBrowserFamily(ua);
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const isLegacyBrowser = detectLegacyBrowser(ua);
  const isTouchDevice = Boolean(
    window.matchMedia?.('(hover: none) and (pointer: coarse)').matches ||
      nav.maxTouchPoints > 0
  );

  const reducedMotion = Boolean(
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );

  const deviceMemoryGB =
    typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;
  const cpuCores =
    typeof nav.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency)
      ? nav.hardwareConcurrency
      : null;

  const conn = getNetworkInfo(nav);
  const effectiveType = (conn?.effectiveType || '').toLowerCase();
  const isSlowNetwork = Boolean(
    conn?.saveData ||
      effectiveType === 'slow-2g' ||
      effectiveType === '2g' ||
      effectiveType === '3g'
  );
  const network: NetworkSpeedTier = isSlowNetwork ? 'slow' : 'normal';

  const supportsBackdropFilter =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    (CSS.supports('backdrop-filter', 'blur(2px)') ||
      CSS.supports('-webkit-backdrop-filter', 'blur(2px)'));

  const isSmallViewport = window.innerWidth > 0 && window.innerWidth <= 480;

  let tier: DevicePerfTier = 'high';

  if (
    isLegacyBrowser ||
    reducedMotion ||
    !supportsBackdropFilter ||
    (deviceMemoryGB !== null && deviceMemoryGB <= 2) ||
    (cpuCores !== null && cpuCores <= 2) ||
    (isSlowNetwork && (conn?.saveData || effectiveType === 'slow-2g' || effectiveType === '2g'))
  ) {
    tier = 'low';
  } else if (
    (deviceMemoryGB !== null && deviceMemoryGB <= 4) ||
    (cpuCores !== null && cpuCores <= 4) ||
    isSlowNetwork ||
    (isTouchDevice && isSmallViewport) ||
    browser === 'firefox'
  ) {
    tier = 'balanced';
  }

  return {
    tier,
    network,
    reducedMotion,
    isTouchDevice,
    isIOS,
    isLegacyBrowser,
    browser,
    deviceMemoryGB,
    cpuCores
  };
}

export function getDeviceProfile(): AdaptiveDeviceProfile {
  if (!cachedProfile) {
    cachedProfile = computeAdaptiveDeviceProfile();
  }
  return cachedProfile;
}

export function applyAdaptiveDeviceProfile(): AdaptiveDeviceProfile {
  const profile = computeAdaptiveDeviceProfile();
  cachedProfile = profile;

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('data-perf-tier', profile.tier);
    root.setAttribute('data-network', profile.network);
    root.setAttribute('data-motion', profile.reducedMotion ? 'reduced' : 'full');
    root.setAttribute('data-browser', profile.browser);
    if (profile.isTouchDevice) {
      root.setAttribute('data-input', 'touch');
    } else {
      root.setAttribute('data-input', 'pointer');
    }
    if (profile.isIOS) {
      root.setAttribute('data-os', 'ios');
    }
    if (profile.isLegacyBrowser) {
      root.setAttribute('data-legacy-browser', 'true');
    }
  }

  if (!listenersInstalled && typeof window !== 'undefined') {
    listenersInstalled = true;
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq) {
      const onMotionChange = () => applyAdaptiveDeviceProfile();
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', onMotionChange);
      } else if (typeof (mq as MediaQueryList & { addListener?: (fn: () => void) => void }).addListener === 'function') {
        (mq as MediaQueryList & { addListener: (fn: () => void) => void }).addListener(onMotionChange);
      }
    }
    const nav = navigator as NavigatorWithHints;
    const conn = getNetworkInfo(nav);
    if (conn && typeof conn.addEventListener === 'function') {
      conn.addEventListener('change', () => applyAdaptiveDeviceProfile());
    }
  }

  return profile;
}

export function getAdaptivePageSize(defaultSize: number, lowSize?: number, balancedSize?: number): number {
  const { tier } = getDeviceProfile();
  if (tier === 'low') return lowSize ?? Math.max(15, Math.floor(defaultSize * 0.4));
  if (tier === 'balanced') return balancedSize ?? Math.max(25, Math.floor(defaultSize * 0.6));
  return defaultSize;
}

export function canUseHoverEffects(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export function installBrowserCompatGuards(): void {
  if (typeof window === 'undefined') return;

  // Fallback for crypto.randomUUID on older Safari (<15.4) / Android WebView / non-HTTPS local LAN
  try {
    const c = window.crypto as Crypto & { randomUUID?: () => `${string}-${string}-${string}-${string}-${string}` };
    if (c && typeof c.randomUUID !== 'function' && typeof c.getRandomValues === 'function') {
      Object.defineProperty(c, 'randomUUID', {
        configurable: true,
        value: () => {
          const bytes = new Uint8Array(16);
          c.getRandomValues(bytes);
          bytes[6] = (bytes[6] & 0x0f) | 0x40;
          bytes[8] = (bytes[8] & 0x3f) | 0x80;
          const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
          return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
        }
      });
    }
  } catch {
    // Ignore read-only crypto objects
  }

  // Fallback for Object.hasOwn on Chrome <93, Safari <15.4, Firefox <92
  if (typeof (Object as unknown as { hasOwn?: unknown }).hasOwn !== 'function') {
    Object.defineProperty(Object, 'hasOwn', {
      configurable: true,
      writable: true,
      value: (obj: object, prop: PropertyKey) => Object.prototype.hasOwnProperty.call(obj, prop)
    });
  }

  // Fallback for String.prototype.replaceAll on older mobile browsers
  if (typeof String.prototype.replaceAll !== 'function') {
    Object.defineProperty(String.prototype, 'replaceAll', {
      configurable: true,
      writable: true,
      value: function (
        this: string,
        search: string | RegExp,
        replaceValue: string | ((substring: string, ...args: unknown[]) => string)
      ) {
        if (search instanceof RegExp) {
          if (!search.global) {
            throw new TypeError('replaceAll must be called with a global RegExp');
          }
          return this.replace(search, replaceValue as string);
        }
        return this.split(search).join(typeof replaceValue === 'function' ? replaceValue(search) : replaceValue);
      }
    });
  }

  // Fallback for Array.prototype.at on Safari <15.4 / Android Chrome <92
  if (typeof Array.prototype.at !== 'function') {
    Object.defineProperty(Array.prototype, 'at', {
      configurable: true,
      writable: true,
      value: function <T>(this: T[], index: number): T | undefined {
        const len = this.length;
        const n = Math.trunc(index) || 0;
        const k = n >= 0 ? n : len + n;
        if (k < 0 || k >= len) return undefined;
        return this[k];
      }
    });
  }

  // Suppress benign ResizeObserver loop notifications common on older WebKit/Chrome
  window.addEventListener(
    'error',
    (e) => {
      if (
        e.message &&
        (e.message.includes('ResizeObserver loop completed') ||
          e.message.includes('ResizeObserver loop limit exceeded'))
      ) {
        e.stopImmediatePropagation();
      }
    },
    true
  );
}
