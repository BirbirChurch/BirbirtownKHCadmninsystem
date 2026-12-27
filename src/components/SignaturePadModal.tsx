import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Eraser,
  Eye,
  Loader2,
  PenTool,
  RotateCcw,
  RotateCw,
  ScanLine,
  Sparkles,
  Upload,
  X
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { DualDateInput } from './DualDate';
import { getTodayIsoDate } from '../utils/ethiopianDate';
import {
  DEFAULT_SCAN_OPTIONS,
  ScannedInkMode,
  SignatureScanOptions,
  estimateAutoThreshold,
  loadImageElement,
  processScannedSignature,
  readFileAsDataUrl
} from '../utils/signatureImageProcessor';

interface StrokePoint {
  x: number;
  y: number;
}

interface CanvasStroke {
  color: string;
  width: number;
  points: StrokePoint[];
}

type ModalMode = 'draw' | 'scan' | 'upload';

const PEN_COLORS = [
  { id: 'navy', labelAm: 'ጥቁር ሰማያዊ', hex: '#0f172a' },
  { id: 'blue', labelAm: 'ሰማያዊ እስክሪብቶ', hex: '#1d4ed8' },
  { id: 'black', labelAm: 'ጥቁር', hex: '#111827' }
];

const INK_MODE_OPTIONS: Array<{ id: ScannedInkMode; labelAm: string; labelEn: string; swatch?: string }> = [
  { id: 'navy', labelAm: 'ጥቁር ሰማያዊ', labelEn: 'Navy', swatch: '#0f172a' },
  { id: 'blue', labelAm: 'ሰማያዊ', labelEn: 'Blue', swatch: '#1d4ed8' },
  { id: 'black', labelAm: 'ጥቁር', labelEn: 'Black', swatch: '#111827' },
  { id: 'original', labelAm: 'ኦሪጅናል', labelEn: 'Original' }
];

const PEN_WIDTHS = [
  { id: 'thin', labelAm: 'ቀጭን', value: 2 },
  { id: 'medium', labelAm: 'መካከለኛ', value: 3.2 },
  { id: 'bold', labelAm: 'ወፍራም', value: 4.8 }
];

const CHECKER_BG_STYLE: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, #f1f5f9 25%, transparent 25%), linear-gradient(-45deg, #f1f5f9 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f1f5f9 75%), linear-gradient(-45deg, transparent 75%, #f1f5f9 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px'
};

function drawSmoothStroke(ctx: CanvasRenderingContext2D, stroke: CanvasStroke) {
  const pts = stroke.points;
  if (pts.length === 0) return;

  ctx.save();
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, stroke.width / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

export interface SignaturePadModalProps {
  isOpen: boolean;
  subtitle: string;
  title: string;
  initialSignerName?: string;
  initialSignedDate?: string;
  initialNote?: string;
  initialSignatureDataUrl?: string;
  initialMode?: ModalMode;
  quickNameCandidates?: string[];
  reusableSignature?: {
    signerName?: string;
    signatureDataUrl?: string;
  } | null;
  requireDrawnSignature?: boolean;
  onClose: () => void;
  onSave: (payload: {
    signerName: string;
    signedAt: string;
    note?: string;
    signatureDataUrl?: string;
  }) => void;
}

export const SignaturePadModal: React.FC<SignaturePadModalProps> = ({
  isOpen,
  subtitle,
  title,
  initialSignerName = '',
  initialSignedDate,
  initialNote = '',
  initialSignatureDataUrl,
  initialMode = 'draw',
  quickNameCandidates = [],
  reusableSignature = null,
  requireDrawnSignature = false,
  onClose,
  onSave
}) => {
  const { t } = useLanguage();

  const [mode, setMode] = useState<ModalMode>(initialMode);
  const [signerName, setSignerName] = useState(initialSignerName);
  const [signedDate, setSignedDate] = useState(initialSignedDate || getTodayIsoDate());
  const [signNote, setSignNote] = useState(initialNote);
  const [penColor, setPenColor] = useState(PEN_COLORS[0].hex);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[1].value);
  const [reusedExistingDataUrl, setReusedExistingDataUrl] = useState<string | undefined>(
    initialSignatureDataUrl
  );
  const [formError, setFormError] = useState('');

  // Draw canvas state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const [strokes, setStrokes] = useState<CanvasStroke[]>([]);
  const activeStrokeRef = useRef<CanvasStroke | null>(null);
  const isDrawingRef = useRef(false);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 520,
    height: 210
  });

  // Scan / Upload state
  const [rawScanSource, setRawScanSource] = useState<string | null>(null);
  const [processedScanUrl, setProcessedScanUrl] = useState<string | null>(null);
  const [scanOptions, setScanOptions] = useState<SignatureScanOptions>(DEFAULT_SCAN_OPTIONS);
  const [isProcessingScan, setIsProcessingScan] = useState(false);
  const [showOriginalPreview, setShowOriginalPreview] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);

  // Live camera scanner state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [isStartingCamera, setIsStartingCamera] = useState(false);

  const stopCamera = useCallback(() => {
    const s = streamRef.current;
    if (s) {
      s.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setIsStartingCamera(false);
  }, []);

  // Reset modal state on open
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return;
    }
    setMode(initialMode);
    setSignerName(initialSignerName);
    setSignedDate(initialSignedDate || getTodayIsoDate());
    setSignNote(initialNote);
    setReusedExistingDataUrl(initialSignatureDataUrl);
    setStrokes([]);
    activeStrokeRef.current = null;
    isDrawingRef.current = false;
    setRawScanSource(null);
    setProcessedScanUrl(null);
    setScanOptions(DEFAULT_SCAN_OPTIONS);
    setShowOriginalPreview(false);
    setCameraError('');
    setFormError('');
  }, [isOpen, initialMode, initialSignerName, initialSignedDate, initialNote, initialSignatureDataUrl, stopCamera]);

  // Ensure camera always stops when switching away from scan mode or unmounting
  useEffect(() => {
    if (!isOpen || mode !== 'scan' || rawScanSource) {
      stopCamera();
    }
  }, [isOpen, mode, rawScanSource, stopCamera]);

  useEffect(() => stopCamera, [stopCamera]);

  // Re-run scanner whenever raw source or options change
  useEffect(() => {
    if (!rawScanSource) {
      setProcessedScanUrl(null);
      return;
    }
    let cancelled = false;
    setIsProcessingScan(true);
    const timer = window.setTimeout(() => {
      processScannedSignature(rawScanSource, scanOptions)
        .then((out) => {
          if (!cancelled) {
            setProcessedScanUrl(out);
            setFormError('');
          }
        })
        .catch(() => {
          if (!cancelled) {
            setFormError(
              t(
                'የፊርማ ምስሉን ማስኬድ አልተቻለም። እባክዎ ሌላ ግልጽ ፎቶ ይሞክሩ።',
                'Could not process signature image. Please try another clear photo.'
              )
            );
          }
        })
        .finally(() => {
          if (!cancelled) setIsProcessingScan(false);
        });
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [rawScanSource, scanOptions, t]);

  // Attach MediaStream to <video> when mounted
  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {});
    }
  }, [cameraActive]);

  // ResizeObserver for Draw canvas
  useEffect(() => {
    if (!isOpen || mode !== 'draw') return;
    const el = canvasWrapRef.current;
    if (!el) return;

    const updateDims = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(260, Math.round(rect.width));
      const h = Math.max(180, Math.round(rect.height));
      setCanvasSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };

    updateDims();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateDims) : null;
    ro?.observe(el);
    window.addEventListener('resize', updateDims);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateDims);
    };
  }, [isOpen, mode]);

  const redrawCanvas = useCallback(
    (extraStroke?: CanvasStroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const targetW = Math.round(canvasSize.width * dpr);
      const targetH = Math.round(canvasSize.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvasSize.width, canvasSize.height);

      const scaleToCanvas = (pt: StrokePoint): StrokePoint => ({
        x: pt.x * canvasSize.width,
        y: pt.y * canvasSize.height
      });

      strokes.forEach((st) => {
        drawSmoothStroke(ctx, {
          ...st,
          points: st.points.map(scaleToCanvas)
        });
      });

      if (extraStroke) {
        drawSmoothStroke(ctx, {
          ...extraStroke,
          points: extraStroke.points.map(scaleToCanvas)
        });
      }
    },
    [canvasSize, strokes]
  );

  useEffect(() => {
    if (!isOpen || mode !== 'draw') return;
    redrawCanvas(activeStrokeRef.current);
  }, [isOpen, mode, redrawCanvas]);

  const ingestImageDataUrl = useCallback(
    async (dataUrl: string) => {
      setFormError('');
      setCameraError('');
      setShowOriginalPreview(false);
      setRawScanSource(dataUrl);
      try {
        const img = await loadImageElement(dataUrl);
        const smartThreshold = estimateAutoThreshold(img, 0);
        setScanOptions({
          ...DEFAULT_SCAN_OPTIONS,
          threshold: smartThreshold
        });
      } catch {
        setScanOptions(DEFAULT_SCAN_OPTIONS);
      }
    },
    []
  );

  const handleIncomingFile = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        setFormError(
          t(
            'እባክዎ ትክክለኛ የምስል ፋይል (PNG, JPG, WEBP) ይምረጡ።',
            'Please choose a valid image file (PNG, JPG, WEBP).'
          )
        );
        return;
      }
      if (file.size > 12 * 1024 * 1024) {
        setFormError(
          t('የምስሉ መጠን ከ12MB መብለጥ የለበትም።', 'Image size must be under 12MB.')
        );
        return;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        await ingestImageDataUrl(dataUrl);
      } catch {
        setFormError(t('ምስሉን ማንበብ አልተቻለም።', 'Could not read image file.'));
      }
    },
    [ingestImageDataUrl, t]
  );

  const startLiveCamera = useCallback(async () => {
    setCameraError('');
    setFormError('');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        t(
          'በዚህ ብራውዘር ላይ ቀጥታ ካሜራ አልተገኘም። እባክዎ ከታች «ከስልክ ካሜራ / ፎቶ ምረጥ» የሚለውን ይጠቀሙ።',
          'Live camera is not available in this browser. Use "Camera / Photo" below instead.'
        )
      );
      return;
    }
    setIsStartingCamera(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
      streamRef.current = stream;
      setCameraActive(true);
    } catch {
      setCameraError(
        t(
          'ካሜራውን መክፈት አልተቻለም (ፈቃድ ወይም ካሜራ ላይኖር ይችላል)። «ከስልክ ካሜራ / ፎቶ ምረጥ» የሚለውን ይጠቀሙ።',
          'Could not open camera (permission denied or no camera). Use "Camera / Photo" below.'
        )
      );
    } finally {
      setIsStartingCamera(false);
    }
  }, [t]);

  const handleCaptureFrame = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    // Crop cleanly to the dashed guide box region (center 86% x 54%)
    const cropX = Math.round(vw * 0.07);
    const cropY = Math.round(vh * 0.23);
    const cropW = Math.round(vw * 0.86);
    const cropH = Math.round(vh * 0.54);

    const captureCanvas = document.createElement('canvas');
    captureCanvas.width = cropW;
    captureCanvas.height = cropH;
    const ctx = captureCanvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    const dataUrl = captureCanvas.toDataURL('image/jpeg', 0.92);
    stopCamera();
    void ingestImageDataUrl(dataUrl);
  }, [stopCamera, ingestImageDataUrl]);

  if (!isOpen) return null;

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
    if (reusedExistingDataUrl) {
      setReusedExistingDataUrl(undefined);
    }
    setFormError('');
    isDrawingRef.current = true;
    const pt = getNormalizedPoint(e);
    const nextStroke: CanvasStroke = {
      color: penColor,
      width: penWidth,
      points: [pt]
    };
    activeStrokeRef.current = nextStroke;
    redrawCanvas(nextStroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    e.preventDefault();
    const pt = getNormalizedPoint(e);
    const pts = activeStrokeRef.current.points;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.0015) {
      return;
    }
    activeStrokeRef.current.points.push(pt);
    redrawCanvas(activeStrokeRef.current);
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    e.preventDefault();
    isDrawingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (completed && completed.points.length > 0) {
      setStrokes((prev) => [...prev, completed]);
    }
  };

  const exportDrawnSignaturePng = (): string | undefined => {
    if (strokes.length === 0) return undefined;
    const exportW = 460;
    const exportH = 170;
    const offscreen = document.createElement('canvas');
    offscreen.width = exportW;
    offscreen.height = exportH;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return undefined;

    strokes.forEach((st) => {
      drawSmoothStroke(ctx, {
        ...st,
        points: st.points.map((p) => ({ x: p.x * exportW, y: p.y * exportH }))
      });
    });

    return offscreen.toDataURL('image/png');
  };

  const resolveActiveSignaturePng = (): string | undefined => {
    if (processedScanUrl && (mode === 'scan' || mode === 'upload')) {
      return processedScanUrl;
    }
    const drawn = exportDrawnSignaturePng();
    if (drawn) return drawn;
    if (processedScanUrl) return processedScanUrl;
    return reusedExistingDataUrl;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = signerName.trim();
    const signaturePng = resolveActiveSignaturePng();

    if (requireDrawnSignature && !signaturePng) {
      setFormError(
        t(
          'እባክዎ ፊርማዎን በእጅ ይፈርሙ፣ በካሜራ ስካን ያድርጉ ወይም ፎቶ ያስገቡ።',
          'Please draw, scan with camera, or upload your signature image.'
        )
      );
      return;
    }

    if (!cleanName && !signaturePng) {
      setFormError(
        t(
          'እባክዎ የፈራሚውን ስም ያስገቡ ወይም ፊርማዎን ይፈርሙ / ስካን ያድርጉ።',
          'Please enter the signer name or draw/scan a signature.'
        )
      );
      return;
    }

    stopCamera();
    onSave({
      signerName: cleanName || t('ያልተጠቀሰ ፈራሚ', 'Unnamed Signatory'),
      signedAt: signedDate || getTodayIsoDate(),
      note: signNote.trim() || undefined,
      signatureDataUrl: signaturePng
    });
  };

  const renderScanEnhancer = () => (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-extrabold text-emerald-800">
          <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
          <span>{t('ስካን የተደረገ ፊርማ — ዳራው በራስ-ሰር ጸድቷል', 'Scanned Signature — Smart Preview')}</span>
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowOriginalPreview((p) => !p)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{showOriginalPreview ? t('የጸዳውን እይ', 'Show Scanned') : t('ኦሪጅናሉን እይ', 'Original')}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              setScanOptions((prev) => ({
                ...prev,
                rotationDeg: (((prev.rotationDeg + 90) % 360) as 0 | 90 | 180 | 270)
              }))
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
            title={t('90° አዙር', 'Rotate 90°')}
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>90°</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setRawScanSource(null);
              setProcessedScanUrl(null);
              setShowOriginalPreview(false);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-[11px] font-bold text-rose-700 cursor-pointer"
          >
            <Eraser className="w-3.5 h-3.5" />
            <span>{t('ቀይር / አጽዳ', 'Retake')}</span>
          </button>
        </div>
      </div>

      {/* Transparent checkerboard preview */}
      <div
        className="relative w-full h-[180px] sm:h-[200px] rounded-xl border-2 border-emerald-300 overflow-hidden flex items-center justify-center p-4"
        style={showOriginalPreview ? { backgroundColor: '#f8fafc' } : CHECKER_BG_STYLE}
      >
        {isProcessingScan && (
          <div className="absolute inset-0 bg-white/75 backdrop-blur-[1px] flex items-center justify-center z-10 text-xs font-extrabold text-blue-900 gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>{t('ፊርማው እየጸዳ ነው...', 'Cleaning scan...')}</span>
          </div>
        )}
        {(showOriginalPreview ? rawScanSource : processedScanUrl) && (
          <img
            src={(showOriginalPreview ? rawScanSource : processedScanUrl) || ''}
            alt={t('ስካን የተደረገ ፊርማ', 'Scanned signature')}
            className="max-h-full max-w-full object-contain"
            style={
              showOriginalPreview
                ? { transform: `rotate(${scanOptions.rotationDeg}deg)` }
                : undefined
            }
          />
        )}
      </div>

      {/* Enhancement controls */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={scanOptions.removeBackground}
                onChange={(e) =>
                  setScanOptions((p) => ({ ...p, removeBackground: e.target.checked }))
                }
                className="w-4 h-4 rounded text-blue-800"
              />
              <span>{t('የወረቀት ዳራ አጽዳ', 'Remove Paper BG')}</span>
            </label>
            <label className="inline-flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={scanOptions.boostContrast}
                onChange={(e) =>
                  setScanOptions((p) => ({ ...p, boostContrast: e.target.checked }))
                }
                className="w-4 h-4 rounded text-blue-800"
              />
              <span>{t('ቀለም አድምቅ', 'Enhance Ink')}</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-500">{t('ቀለም፦', 'Ink:')}</span>
            {INK_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScanOptions((p) => ({ ...p, inkMode: opt.id }))}
                className={`px-2 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition ${
                  scanOptions.inkMode === opt.id
                    ? 'bg-blue-900 text-white border-blue-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {opt.swatch && (
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-white/60"
                    style={{ backgroundColor: opt.swatch }}
                  />
                )}
                <span>{t(opt.labelAm, opt.labelEn)}</span>
              </button>
            ))}
          </div>
        </div>

        {scanOptions.removeBackground && (
          <div className="flex items-center gap-3 pt-1">
            <span className="text-[11px] font-bold text-slate-600 shrink-0">
              {t('የዳራ ማጽጃ ስሱነት፦', 'Clean Sensitivity:')}
            </span>
            <input
              type="range"
              min={15}
              max={92}
              value={scanOptions.threshold}
              onChange={(e) =>
                setScanOptions((p) => ({ ...p, threshold: Number(e.target.value) }))
              }
              className="flex-1 accent-blue-900 cursor-pointer"
            />
            <span className="w-8 text-right font-mono text-[11px] font-extrabold text-blue-950 tabular-nums">
              {scanOptions.threshold}
            </span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4 overscroll-contain print:hidden"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full sm:max-w-xl bg-white sm:rounded-2xl rounded-t-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[95dvh] flex flex-col"
      >
        <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="text-[11px] text-amber-300 font-bold truncate">{subtitle}</div>
            <h4 className="text-sm sm:text-base font-extrabold truncate">{title}</h4>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="w-10 h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer shrink-0"
            aria-label={t('ዝጋ', 'Close')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {/* Signer name */}
          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              {t('የፈራሚው ሙሉ ስም', 'Signatory Full Name')}
            </label>
            <input
              type="text"
              value={signerName}
              onChange={(e) => setSignerName(e.target.value)}
              placeholder={t('ሙሉ ስም ያስገቡ...', 'Enter full name...')}
              className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
            {quickNameCandidates.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] text-slate-500 font-semibold">
                  {t('ፈጣን ምርጫ፦', 'Quick select:')}
                </span>
                {quickNameCandidates.slice(0, 5).map((cand) => (
                  <button
                    key={cand}
                    type="button"
                    onClick={() => setSignerName(cand)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                      signerName === cand
                        ? 'bg-blue-900 text-white border-blue-900'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {cand}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Mode Tabs: Draw | Scan with Camera | Upload Photo */}
          <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setMode('draw');
                setFormError('');
              }}
              className={`min-h-[40px] rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
                mode === 'draw'
                  ? 'bg-white text-blue-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>{t('በእጅ ፈርም', 'Draw')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('scan');
                setFormError('');
                if (!rawScanSource) {
                  void startLiveCamera();
                }
              }}
              className={`min-h-[40px] rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
                mode === 'scan'
                  ? 'bg-white text-blue-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>{t('ስካን / ካሜራ', 'Scan')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('upload');
                setFormError('');
              }}
              className={`min-h-[40px] rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
                mode === 'upload'
                  ? 'bg-white text-blue-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t('ፎቶ አስገባ', 'Upload')}</span>
            </button>
          </div>

          {/* MODE 1: DRAW */}
          {mode === 'draw' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-600">{t('ቀለም፦', 'Ink:')}</span>
                  {PEN_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setPenColor(c.hex)}
                      className={`w-7 h-7 rounded-full border-2 cursor-pointer transition ${
                        penColor === c.hex ? 'border-amber-500 scale-110' : 'border-white shadow-xs'
                      }`}
                      style={{ backgroundColor: c.hex }}
                      title={c.labelAm}
                    />
                  ))}
                  <span className="text-slate-300 mx-0.5">|</span>
                  <span className="text-[11px] font-bold text-slate-600">{t('ውፍረት፦', 'Size:')}</span>
                  {PEN_WIDTHS.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setPenWidth(w.value)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                        penWidth === w.value
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {w.labelAm}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                    disabled={strokes.length === 0}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 text-xs font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t('ቀልብስ', 'Undo')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStrokes([]);
                      activeStrokeRef.current = null;
                      setReusedExistingDataUrl(undefined);
                      setRawScanSource(null);
                      setProcessedScanUrl(null);
                    }}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 text-xs font-bold text-rose-700 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>{t('አጽዳ', 'Clear')}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-700">
                    {t(
                      'እዚህ ሳጥን ውስጥ በማውዝ ወይም በስልክ ጣት ይፈርሙ',
                      'Draw signature below with mouse or touch'
                    )}
                  </span>
                  {reusableSignature?.signatureDataUrl && strokes.length === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setReusedExistingDataUrl(reusableSignature.signatureDataUrl);
                        if (!signerName.trim() && reusableSignature.signerName) {
                          setSignerName(reusableSignature.signerName);
                        }
                      }}
                      className="text-[11px] font-bold text-blue-800 hover:underline cursor-pointer"
                    >
                      {t('ቀድሞ የነበረውን ፊርማ አምጣ', 'Load previous signature')}
                    </button>
                  )}
                </div>

                <div
                  ref={canvasWrapRef}
                  className="relative w-full h-[200px] sm:h-[220px] rounded-xl border-2 border-slate-300 bg-white overflow-hidden select-none"
                  style={{ touchAction: 'none' }}
                >
                  <div className="absolute left-6 right-6 bottom-9 border-b border-dashed border-slate-200 pointer-events-none" />

                  {strokes.length === 0 && (processedScanUrl || reusedExistingDataUrl) && (
                    <div className="absolute inset-0 flex items-center justify-center p-4 pointer-events-none">
                      <img
                        src={processedScanUrl || reusedExistingDataUrl}
                        alt="Saved signature"
                        className="max-h-full max-w-full object-contain opacity-90"
                      />
                    </div>
                  )}

                  {strokes.length === 0 && !processedScanUrl && !reusedExistingDataUrl && (
                    <div className="absolute inset-0 flex items-center justify-center text-xs font-semibold text-slate-300 pointer-events-none">
                      {t('ፊርማዎን እዚህ ይጻፉ (Mouse / Touch)...', 'Sign here (Mouse / Touch)...')}
                    </div>
                  )}

                  <canvas
                    ref={canvasRef}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={finishStroke}
                    onPointerCancel={finishStroke}
                    className="relative z-10 w-full h-full block cursor-crosshair touch-none"
                    style={{ touchAction: 'none', userSelect: 'none' }}
                  />
                </div>
              </div>
            </>
          )}

          {/* MODE 2: LIVE CAMERA SCAN */}
          {mode === 'scan' && (
            rawScanSource ? (
              renderScanEnhancer()
            ) : (
              <div className="space-y-3">
                <input
                  ref={nativeCameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    void handleIncomingFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />

                <div className="relative w-full h-[230px] sm:h-[260px] rounded-xl bg-slate-900 overflow-hidden flex items-center justify-center border-2 border-slate-800">
                  {cameraActive ? (
                    <>
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="w-full h-full object-cover"
                      />
                      {/* Framing guide matching capture crop (86% x 54%) */}
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div className="w-[86%] h-[54%] rounded-xl border-2 border-dashed border-amber-300 shadow-[0_0_0_9999px_rgba(15,23,42,0.45)] flex items-end justify-center pb-2">
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-950/70 text-[10px] font-bold text-amber-200">
                            {t('ፊርማውን በዚህ ሳጥን ውስጥ ያድርጉ', 'Align signature inside frame')}
                          </span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="px-6 text-center space-y-2 text-slate-200">
                      {isStartingCamera ? (
                        <>
                          <Loader2 className="w-8 h-8 mx-auto animate-spin text-amber-300" />
                          <p className="text-xs font-bold">{t('ካሜራ እየተከፈተ ነው...', 'Opening camera...')}</p>
                        </>
                      ) : (
                        <>
                          <ScanLine className="w-9 h-9 mx-auto text-amber-300" />
                          <p className="text-xs font-bold">
                            {t(
                              'ፊርማዎን በነጭ ወረቀት ላይ ፈርመው በካሜራ ስካን ያድርጉ',
                              'Sign on white paper and scan with your camera'
                            )}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {t(
                              'ስካነሩ የወረቀቱን ዳራ እና ጥላ በራስ-ሰር አጽድቶ ግልጽ ፊርማ ያወጣል።',
                              'The scanner automatically removes paper background and shadows.'
                            )}
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {cameraError && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-900">
                    {cameraError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2">
                  {cameraActive ? (
                    <button
                      type="button"
                      onClick={handleCaptureFrame}
                      className="min-h-[44px] px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer shadow-sm"
                    >
                      <Camera className="w-4 h-4" />
                      <span>{t('ፊርማውን አንሳ (Scan)', 'Capture Scan')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startLiveCamera()}
                      disabled={isStartingCamera}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      <span>{t('ካሜራ ክፈት', 'Open Camera')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => nativeCameraInputRef.current?.click()}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>{t('ከስልክ ካሜራ / ፎቶ ምረጥ', 'Use Device Camera / Photo')}</span>
                  </button>
                </div>
              </div>
            )
          )}

          {/* MODE 3: UPLOAD PHOTO */}
          {mode === 'upload' && (
            rawScanSource ? (
              renderScanEnhancer()
            ) : (
              <div className="space-y-3">
                <input
                  ref={uploadInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    void handleIncomingFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(false);
                    void handleIncomingFile(e.dataTransfer.files?.[0]);
                  }}
                  onClick={() => uploadInputRef.current?.click()}
                  className={`w-full h-[210px] rounded-xl border-2 border-dashed flex flex-col items-center justify-center p-6 text-center cursor-pointer transition ${
                    isDraggingFile
                      ? 'border-blue-600 bg-blue-50'
                      : 'border-slate-300 bg-slate-50 hover:bg-blue-50/40 hover:border-blue-400'
                  }`}
                >
                  <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-900 flex items-center justify-center mb-3">
                    <Upload className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-extrabold text-slate-800">
                    {t('የፊርማ ፎቶ እዚህ ይጣሉ ወይም ይምረጡ', 'Drop signature image here or click to browse')}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 max-w-sm">
                    {t(
                      'PNG, JPG, WEBP — በወረቀት ላይ የተነሳ ፊርማ ቢሆንም ዳራውን በራስ-ሰር አጽድቶ ለሰርተፍኬትና ደብዳቤ ዝግጁ ያደርገዋል።',
                      'PNG, JPG, WEBP — Paper background and shadows are automatically removed.'
                    )}
                  </p>
                </div>
                {reusableSignature?.signatureDataUrl && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        setReusedExistingDataUrl(reusableSignature.signatureDataUrl);
                        setMode('draw');
                        if (!signerName.trim() && reusableSignature.signerName) {
                          setSignerName(reusableSignature.signerName);
                        }
                      }}
                      className="text-xs font-bold text-blue-800 hover:underline cursor-pointer"
                    >
                      {t('ቀድሞ የነበረውን ፊርማ አምጣ', 'Load previous signature')}
                    </button>
                  </div>
                )}
              </div>
            )
          )}

          {/* Date & Optional Note */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-extrabold text-slate-700 mb-1">
                {t('የተፈረመበት ቀን', 'Date Signed')}
              </label>
              <DualDateInput value={signedDate} onChange={setSignedDate} compact />
            </div>
            <div>
              <label className="block text-xs font-extrabold text-slate-700 mb-1">
                {t('አጭር ማስታወሻ (አማራጭ)', 'Optional Note')}
              </label>
              <input
                type="text"
                value={signNote}
                onChange={(e) => setSignNote(e.target.value)}
                placeholder={t('ለምሳሌ፦ በስብሰባ ጸድቋል', 'e.g. Approved at council')}
                className="w-full min-h-[40px] px-3 py-1.5 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          {formError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
              {formError}
            </div>
          )}
        </div>

        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
          >
            {t('ተው', 'Cancel')}
          </button>
          <button
            type="submit"
            disabled={isProcessingScan}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>{t('ፊርማውን አስቀምጥ', 'Save Signature')}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
