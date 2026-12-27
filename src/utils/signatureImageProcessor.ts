export type ScannedInkMode = 'original' | 'navy' | 'blue' | 'black';

export interface SignatureScanOptions {
  /** 0..100 — higher values remove more light/gray background; lower values keep faint strokes. */
  threshold: number;
  /** Keep original photo ink colors or recolor cleanly to an official ink tone. */
  inkMode: ScannedInkMode;
  /** Rotate source image before scanning (multiples of 90 degrees). */
  rotationDeg: 0 | 90 | 180 | 270;
  /** Remove paper background to produce a crisp transparent PNG. */
  removeBackground: boolean;
  /** Boost stroke density/contrast slightly for faint ballpoint photos. */
  boostContrast: boolean;
}

export const DEFAULT_SCAN_OPTIONS: SignatureScanOptions = {
  threshold: 62,
  inkMode: 'navy',
  rotationDeg: 0,
  removeBackground: true,
  boostContrast: true
};

const INK_RGB_MAP: Record<Exclude<ScannedInkMode, 'original'>, [number, number, number]> = {
  navy: [15, 23, 42],
  blue: [29, 78, 216],
  black: [17, 24, 39]
};

/**
 * Loads an image data URL or object URL into an HTMLImageElement.
 */
export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode signature image'));
    img.src = src;
  });
}

/**
 * Converts a File (PNG, JPG, WEBP, phone photo, etc.) into a data URL.
 */
export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read image file'));
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Automatically estimates a smart background threshold for a paper signature photo
 * based on the upper brightness percentile (paper surface luminance).
 */
export function estimateAutoThreshold(img: HTMLImageElement, rotationDeg: 0 | 90 | 180 | 270): number {
  const sampleMax = 240;
  const swap = rotationDeg === 90 || rotationDeg === 270;
  const rawW = swap ? img.naturalHeight || img.height : img.naturalWidth || img.width;
  const rawH = swap ? img.naturalWidth || img.width : img.naturalHeight || img.height;
  if (!rawW || !rawH) return DEFAULT_SCAN_OPTIONS.threshold;

  const scale = Math.min(1, sampleMax / Math.max(rawW, rawH));
  const w = Math.max(1, Math.round(rawW * scale));
  const h = Math.max(1, Math.round(rawH * scale));

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return DEFAULT_SCAN_OPTIONS.threshold;

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  const drawW = swap ? h : w;
  const drawH = swap ? w : h;
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  const data = ctx.getImageData(0, 0, w, h).data;
  const hist = new Uint32Array(256);
  let opaqueCount = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 40) continue;
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    hist[lum]++;
    opaqueCount++;
  }

  if (opaqueCount === 0) return DEFAULT_SCAN_OPTIONS.threshold;

  // Estimate paper brightness from 80th percentile
  let acc = 0;
  let paperLum = 235;
  const target = opaqueCount * 0.8;
  for (let lum = 0; lum < 256; lum++) {
    acc += hist[lum];
    if (acc >= target) {
      paperLum = lum;
      break;
    }
  }

  // Darker photos (dim room) need a slightly higher removal aggressiveness
  if (paperLum < 150) return 52;
  if (paperLum < 190) return 58;
  if (paperLum > 235) return 68;
  return 62;
}

/**
 * Processes a photographed or uploaded signature image into a crisp, auto-cropped,
 * transparent-background PNG sized cleanly for official church documents & compact storage.
 */
export async function processScannedSignature(
  sourceDataUrl: string,
  options: SignatureScanOptions
): Promise<string> {
  const img = await loadImageElement(sourceDataUrl);
  const swap = options.rotationDeg === 90 || options.rotationDeg === 270;
  const rawW = swap ? img.naturalHeight || img.height : img.naturalWidth || img.width;
  const rawH = swap ? img.naturalWidth || img.width : img.naturalHeight || img.height;
  if (!rawW || !rawH) throw new Error('Invalid image dimensions');

  // Work at balanced resolution (fast on low-end phones, sharp on printed certificates)
  const MAX_WORK_DIM = 900;
  const scale = Math.min(1, MAX_WORK_DIM / Math.max(rawW, rawH));
  const w = Math.max(1, Math.round(rawW * scale));
  const h = Math.max(1, Math.round(rawH * scale));

  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas unavailable');

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((options.rotationDeg * Math.PI) / 180);
  const drawW = swap ? h : w;
  const drawH = swap ? w : h;
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Estimate local illumination via coarse block grid (removes uneven phone shadows!)
  const GRID = 8;
  const blockW = Math.max(1, Math.ceil(w / GRID));
  const blockH = Math.max(1, Math.ceil(h / GRID));
  const localPaper = new Float32Array(GRID * GRID);

  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      const x0 = gx * blockW;
      const y0 = gy * blockH;
      const x1 = Math.min(w, x0 + blockW);
      const y1 = Math.min(h, y0 + blockH);
      const samples: number[] = [];
      const step = Math.max(1, Math.floor(((x1 - x0) * (y1 - y0)) / 180));
      let idx = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          if (idx++ % step !== 0) continue;
          const p = (y * w + x) * 4;
          if (data[p + 3] < 32) continue;
          samples.push(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
        }
      }
      if (samples.length === 0) {
        localPaper[gy * GRID + gx] = 245;
      } else {
        samples.sort((a, b) => a - b);
        // 85th percentile approximates clean paper luminance even inside shadowed corners
        localPaper[gy * GRID + gx] = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.85))];
      }
    }
  }

  // Softly blend grid to avoid visible tile edges
  const getBgLum = (x: number, y: number): number => {
    const fx = (x / Math.max(1, w)) * GRID - 0.5;
    const fy = (y / Math.max(1, h)) * GRID - 0.5;
    const gx0 = Math.max(0, Math.min(GRID - 1, Math.floor(fx)));
    const gy0 = Math.max(0, Math.min(GRID - 1, Math.floor(fy)));
    const gx1 = Math.min(GRID - 1, gx0 + 1);
    const gy1 = Math.min(GRID - 1, gy0 + 1);
    const tx = Math.max(0, Math.min(1, fx - gx0));
    const ty = Math.max(0, Math.min(1, fy - gy0));
    const v00 = localPaper[gy0 * GRID + gx0];
    const v10 = localPaper[gy0 * GRID + gx1];
    const v01 = localPaper[gy1 * GRID + gx0];
    const v11 = localPaper[gy1 * GRID + gx1];
    return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
  };

  // Map user slider (10..95) to relative ink darkness cutoff vs local paper background
  const tNorm = Math.max(0.05, Math.min(0.95, options.threshold / 100));
  const minDiff = 0.08 + (1 - tNorm) * 0.34; // higher threshold -> smaller diff required to keep ink
  const fullInkDiff = minDiff + (options.boostContrast ? 0.14 : 0.24);

  const recolorRgb = options.inkMode === 'original' ? null : INK_RGB_MAP[options.inkMode];

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const a = data[p + 3];

      if (a < 25) {
        data[p + 3] = 0;
        continue;
      }

      if (!options.removeBackground) {
        if (options.boostContrast) {
          const factor = 1.25;
          data[p] = Math.max(0, Math.min(255, (r - 128) * factor + 128));
          data[p + 1] = Math.max(0, Math.min(255, (g - 128) * factor + 128));
          data[p + 2] = Math.max(0, Math.min(255, (b - 128) * factor + 128));
        }
        continue;
      }

      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const bg = Math.max(90, getBgLum(x, y));
      const relDiff = (bg - lum) / bg;

      // Also detect colorful blue/red pen ink on dim paper where luminance difference is smaller
      const maxCh = Math.max(r, g, b);
      const minCh = Math.min(r, g, b);
      const chroma = (maxCh - minCh) / 255;
      const effectiveDiff = relDiff + chroma * 0.22;

      if (effectiveDiff <= minDiff) {
        data[p + 3] = 0;
        continue;
      }

      let alphaFactor = (effectiveDiff - minDiff) / Math.max(0.05, fullInkDiff - minDiff);
      alphaFactor = Math.max(0, Math.min(1, alphaFactor));
      if (options.boostContrast) {
        alphaFactor = Math.min(1, Math.pow(alphaFactor, 0.78));
      }
      const outAlpha = Math.round(alphaFactor * (a / 255) * 255);

      if (outAlpha < 18) {
        data[p + 3] = 0;
        continue;
      }

      if (recolorRgb) {
        data[p] = recolorRgb[0];
        data[p + 1] = recolorRgb[1];
        data[p + 2] = recolorRgb[2];
      } else if (options.boostContrast) {
        // Darken original ink slightly while preserving its hue
        data[p] = Math.max(0, Math.round(r * 0.72));
        data[p + 1] = Math.max(0, Math.round(g * 0.72));
        data[p + 2] = Math.max(0, Math.round(b * 0.72));
      }
      data[p + 3] = outAlpha;

      if (outAlpha > 45) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // If background removed and ink bounding box found, tightly auto-crop with clean margin
  const hasCropBox = options.removeBackground && maxX > minX + 4 && maxY > minY + 4;
  const srcX = hasCropBox ? Math.max(0, minX - 10) : 0;
  const srcY = hasCropBox ? Math.max(0, minY - 10) : 0;
  const srcW = hasCropBox ? Math.min(w - srcX, maxX - minX + 20) : w;
  const srcH = hasCropBox ? Math.min(h - srcY, maxY - minY + 20) : h;

  const OUT_W = 460;
  const OUT_H = 170;
  const pad = 10;
  const out = document.createElement('canvas');
  out.width = OUT_W;
  out.height = OUT_H;
  const outCtx = out.getContext('2d');
  if (!outCtx) return work.toDataURL('image/png');

  const fitScale = Math.min((OUT_W - pad * 2) / srcW, (OUT_H - pad * 2) / srcH);
  const drawOutW = srcW * fitScale;
  const drawOutH = srcH * fitScale;
  const offsetX = (OUT_W - drawOutW) / 2;
  const offsetY = (OUT_H - drawOutH) / 2;

  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(work, srcX, srcY, srcW, srcH, offsetX, offsetY, drawOutW, drawOutH);

  return out.toDataURL('image/png');
}
