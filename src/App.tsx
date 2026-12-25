/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  FolderOpen,
  GripHorizontal,
  Highlighter,
  Paintbrush,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  Plus,
  Redo2,
  Save,
  Droplets,
  Trash2,
  Type,
  Undo2,
  X,
  Pencil,
  Copy,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';

/* -------------------------------------------------------------------------- */
/*                                 Data Model                                 */
/* -------------------------------------------------------------------------- */

type ToolType = 'pen' | 'marker' | 'highlighter' | 'eraser' | 'splatter';
type ModeType = 'draw' | 'type';

interface Point {
  x: number;
  y: number;
}

interface Stroke {
  id: string;
  tool: ToolType;
  color: string;
  size: number;
  points: Point[];
}

interface TextBox {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
  fontFamily: string;
}

interface CanvasDoc {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  strokes: Stroke[];
  texts: TextBox[];
}

/* -------------------------------------------------------------------------- */
/*                                 Constants                                  */
/* -------------------------------------------------------------------------- */

const LOGICAL_WIDTH = 1200;
const LOGICAL_HEIGHT = 750;
const GALLERY_STORAGE_KEY = 'canvas_board_saved_v1';
const DRAFT_STORAGE_KEY = 'canvas_board_draft_v1';

const COLOR_SWATCHES = [
  '#141518', '#525866', '#E11D48', '#FF5A36', '#F59E0B', '#10B981', '#2563EB', '#7C3AED',
  '#FFFFFF', '#F43F5E', '#FB923C', '#FACC15', '#4ADE80', '#06B6D4', '#6366F1', '#EC4899',
];

const FONT_OPTIONS = [
  { label: 'Sans', value: '"DM Sans", ui-sans-serif, sans-serif' },
  { label: 'Serif', value: '"Fraunces", ui-serif, Georgia, serif' },
  { label: 'Marker', value: '"Caveat", cursive' },
  { label: 'Mono', value: '"JetBrains Mono", ui-monospace, monospace' },
];

const DRAW_TOOLS: { id: ToolType; label: string; icon: React.ComponentType<{ className?: string }>; shortcut: string }[] = [
  { id: 'pen', label: 'Pen', icon: PenTool, shortcut: 'P' },
  { id: 'marker', label: 'Marker', icon: Paintbrush, shortcut: 'M' },
  { id: 'highlighter', label: 'Highlighter', icon: Highlighter, shortcut: 'H' },
  { id: 'splatter', label: 'Splatter', icon: Droplets, shortcut: 'S' },
  { id: 'eraser', label: 'Eraser', icon: Eraser, shortcut: 'E' },
];

/* -------------------------------------------------------------------------- */
/*                             Utility Functions                              */
/* -------------------------------------------------------------------------- */

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function hashStringToSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeContentHash(strokes: Stroke[], texts: TextBox[], name: string): string {
  const strokeSummary = strokes
    .map((s) => `${s.id}:${s.tool}:${s.color}:${s.size}:${s.points.length}`)
    .join('|');
  const textSummary = texts
    .map((t) => `${t.id}:${Math.round(t.x)}:${Math.round(t.y)}:${t.color}:${t.fontSize}:${t.fontFamily}:${t.text}`)
    .join('|');
  return `${name}##${strokeSummary}##${textSummary}`;
}

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const date = new Date(timestamp);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '');
  if (cleaned.length !== 6 && cleaned.length !== 3) return hex;
  const full = cleaned.length === 3
    ? cleaned.split('').map((c) => c + c).join('')
    : cleaned;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function createFreshCanvas(name = 'Untitled Canvas'): CanvasDoc {
  const now = Date.now();
  return {
    id: makeId('canvas'),
    name,
    createdAt: now,
    updatedAt: now,
    strokes: [],
    texts: [],
  };
}

function loadGalleryFromStorage(): CanvasDoc[] {
  try {
    const raw = localStorage.getItem(GALLERY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CanvasDoc =>
        item &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        Array.isArray(item.strokes) &&
        Array.isArray(item.texts)
    );
  } catch {
    return [];
  }
}

function loadDraftFromStorage(): { doc: CanvasDoc; savedSnapshotHash: string; isSavedInGallery: boolean } | null {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.doc || !Array.isArray(parsed.doc.strokes) || !Array.isArray(parsed.doc.texts)) {
      return null;
    }
    return {
      doc: parsed.doc as CanvasDoc,
      savedSnapshotHash: typeof parsed.savedSnapshotHash === 'string' ? parsed.savedSnapshotHash : '',
      isSavedInGallery: Boolean(parsed.isSavedInGallery),
    };
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/*                       Organic Splatter & Stroke Engine                     */
/* -------------------------------------------------------------------------- */

function drawOrganicBlobPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rng: () => number,
  stretchAngle = 0,
  stretchFactor = 1
) {
  const segments = 10 + Math.floor(rng() * 5);
  const phase1 = rng() * Math.PI * 2;
  const phase2 = rng() * Math.PI * 2;
  const lobeFreq = 2 + Math.floor(rng() * 3);
  const pts: Point[] = [];

  const cosS = Math.cos(stretchAngle);
  const sinS = Math.sin(stretchAngle);

  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const wave =
      1 +
      0.18 * Math.sin(angle * lobeFreq + phase1) +
      0.1 * Math.cos(angle * (lobeFreq + 2) + phase2) +
      (rng() - 0.5) * 0.28;
    const r = Math.max(radius * 0.45, radius * wave);
    const lx = Math.cos(angle) * r * stretchFactor;
    const ly = Math.sin(angle) * r;
    pts.push({
      x: cx + lx * cosS - ly * sinS,
      y: cy + lx * sinS + ly * cosS,
    });
  }

  ctx.beginPath();
  const firstMidX = (pts[pts.length - 1].x + pts[0].x) / 2;
  const firstMidY = (pts[pts.length - 1].y + pts[0].y) / 2;
  ctx.moveTo(firstMidX, firstMidY);
  for (let i = 0; i < pts.length; i++) {
    const next = pts[(i + 1) % pts.length];
    const midX = (pts[i].x + next.x) / 2;
    const midY = (pts[i].y + next.y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  ctx.closePath();
}

function drawSplatterBurst(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  baseSize: number,
  color: string,
  rng: () => number,
  isPrimaryTap: boolean,
  moveAngle: number | null
) {
  const radius = Math.max(6, baseSize * 1.45);
  ctx.fillStyle = color;

  // Main organic paint puddle
  const coreRadius = isPrimaryTap ? radius * (1.05 + rng() * 0.55) : radius * (0.55 + rng() * 0.55);
  const coreAngle = moveAngle !== null ? moveAngle + (rng() - 0.5) * 0.6 : rng() * Math.PI * 2;
  const coreStretch = moveAngle !== null ? 1.1 + rng() * 0.35 : 1 + rng() * 0.25;

  ctx.globalAlpha = 0.85 + rng() * 0.14;
  drawOrganicBlobPath(ctx, x, y, coreRadius, rng, coreAngle, coreStretch);
  ctx.fill();

  // Connected radiating tendrils / splash lobes
  const tendrilCount = isPrimaryTap ? 4 + Math.floor(rng() * 5) : 1 + Math.floor(rng() * 3);
  for (let t = 0; t < tendrilCount; t++) {
    const angle =
      moveAngle !== null && rng() < 0.55
        ? moveAngle + (rng() - 0.5) * 1.5
        : rng() * Math.PI * 2;
    const dist = coreRadius * (0.75 + rng() * (isPrimaryTap ? 1.3 : 0.95));
    const tipX = x + Math.cos(angle) * dist;
    const tipY = y + Math.sin(angle) * dist;
    const tipRadius = Math.max(1.8, coreRadius * (0.14 + rng() * 0.26));

    // Tapered neck connecting puddle to lobe
    const perpX = -Math.sin(angle);
    const perpY = Math.cos(angle);
    const baseHalf = tipRadius * (0.55 + rng() * 0.45);

    ctx.globalAlpha = 0.72 + rng() * 0.26;
    ctx.beginPath();
    ctx.moveTo(x + perpX * baseHalf, y + perpY * baseHalf);
    ctx.quadraticCurveTo(
      (x + tipX) / 2 + perpX * tipRadius * 0.3,
      (y + tipY) / 2 + perpY * tipRadius * 0.3,
      tipX + perpX * tipRadius * 0.7,
      tipY + perpY * tipRadius * 0.7
    );
    ctx.lineTo(tipX - perpX * tipRadius * 0.7, tipY - perpY * tipRadius * 0.7);
    ctx.quadraticCurveTo(
      (x + tipX) / 2 - perpX * tipRadius * 0.3,
      (y + tipY) / 2 - perpY * tipRadius * 0.3,
      x - perpX * baseHalf,
      y - perpY * baseHalf
    );
    ctx.closePath();
    ctx.fill();

    // Rounded splash tip
    drawOrganicBlobPath(ctx, tipX, tipY, tipRadius, rng, angle, 1.15 + rng() * 0.35);
    ctx.fill();
  }

  // Medium & fine satellite droplets flung outward
  const dropletCount = isPrimaryTap ? 14 + Math.floor(rng() * 14) : 4 + Math.floor(rng() * 6);
  for (let d = 0; d < dropletCount; d++) {
    const spreadBias = moveAngle !== null && rng() < 0.45;
    const angle = spreadBias ? moveAngle + (rng() - 0.5) * 1.9 : rng() * Math.PI * 2;
    const distanceFactor = Math.pow(rng(), 0.75);
    const maxSpread = coreRadius * (isPrimaryTap ? 4.4 : 2.9);
    const dist = coreRadius * 0.9 + distanceFactor * maxSpread;
    const dx = x + Math.cos(angle) * dist;
    const dy = y + Math.sin(angle) * dist;

    // Bigger drops closer, smaller droplets further away
    const sizeScale = Math.max(0.06, (1 - distanceFactor * 0.65) * (0.1 + rng() * 0.28));
    const dr = Math.max(1.1, radius * sizeScale * (isPrimaryTap ? 1.15 : 0.85));
    const elongation = 1 + distanceFactor * rng() * 0.75;

    ctx.globalAlpha = 0.48 + rng() * 0.48;
    if (dr > 3.2) {
      drawOrganicBlobPath(ctx, dx, dy, dr, rng, angle, elongation);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.ellipse(dx, dy, dr * elongation, dr, angle, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Fine mist specks on taps
  if (isPrimaryTap) {
    const mistCount = 8 + Math.floor(rng() * 8);
    for (let m = 0; m < mistCount; m++) {
      const angle = rng() * Math.PI * 2;
      const dist = coreRadius * (1.5 + rng() * 4.2);
      const mx = x + Math.cos(angle) * dist;
      const my = y + Math.sin(angle) * dist;
      const mr = 0.7 + rng() * 1.9;
      ctx.globalAlpha = 0.25 + rng() * 0.45;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawSmoothPolyline(ctx: CanvasRenderingContext2D, points: Point[], width: number) {
  if (points.length === 0) return;
  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, width / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  if (points.length === 2) {
    ctx.lineTo(points[1].x, points[1].y);
  } else {
    for (let i = 1; i < points.length - 1; i++) {
      const midX = (points[i].x + points[i + 1].x) / 2;
      const midY = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x, last.y);
  }
  ctx.stroke();
}

function renderStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  const { tool, color, size, points } = stroke;
  if (!points.length) return;

  ctx.save();

  if (tool === 'pen') {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    drawSmoothPolyline(ctx, points, size);
  } else if (tool === 'marker') {
    const markerWidth = size * 2.35;
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Soft outer feather pass for juicy felt-tip edges
    ctx.globalAlpha = 0.28;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = markerWidth * 1.18;
    drawSmoothPolyline(ctx, points, markerWidth * 1.18);
    // Rich core marker body
    ctx.globalAlpha = 0.86;
    ctx.lineWidth = markerWidth;
    ctx.shadowColor = hexToRgba(color, 0.35);
    ctx.shadowBlur = Math.max(2, size * 0.45);
    drawSmoothPolyline(ctx, points, markerWidth);
  } else if (tool === 'highlighter') {
    const hlWidth = size * 3.1;
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 0.32;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = hlWidth;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    if (points.length === 1) {
      ctx.save();
      ctx.translate(points[0].x, points[0].y);
      ctx.rotate(-0.22);
      ctx.fillRect(-hlWidth * 0.28, -hlWidth * 0.5, hlWidth * 0.56, hlWidth);
      ctx.restore();
    } else {
      drawSmoothPolyline(ctx, points, hlWidth);
    }
  } else if (tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#000000';
    ctx.fillStyle = '#000000';
    ctx.lineWidth = size * 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    drawSmoothPolyline(ctx, points, size * 2.4);
  } else if (tool === 'splatter') {
    ctx.globalCompositeOperation = 'source-over';
    const rng = createRng(hashStringToSeed(stroke.id));
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const prev = i > 0 ? points[i - 1] : null;
      const moveAngle = prev ? Math.atan2(p.y - prev.y, p.x - prev.x) : null;
      drawSplatterBurst(ctx, p.x, p.y, size, color, rng, i === 0, moveAngle);
    }
  }

  ctx.restore();
}

function renderStrokesToLayer(layerCanvas: HTMLCanvasElement, strokes: Stroke[], dpr: number) {
  const targetW = Math.round(LOGICAL_WIDTH * dpr);
  const targetH = Math.round(LOGICAL_HEIGHT * dpr);
  if (layerCanvas.width !== targetW || layerCanvas.height !== targetH) {
    layerCanvas.width = targetW;
    layerCanvas.height = targetH;
  }
  const ctx = layerCanvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

  for (let i = 0; i < strokes.length; i++) {
    renderStroke(ctx, strokes[i]);
  }
}

/* -------------------------------------------------------------------------- */
/*                              Custom Cursors                                */
/* -------------------------------------------------------------------------- */

function getCanvasCursor(mode: ModeType, tool: ToolType, color: string, size: number, scale: number): string {
  if (mode === 'type') return 'text';

  if (tool === 'splatter') {
    const safeColor = encodeURIComponent(color);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
      <circle cx="18" cy="18" r="5" fill="${safeColor}" stroke="#ffffff" stroke-width="1.5"/>
      <circle cx="9" cy="12" r="2.2" fill="${safeColor}" opacity="0.85"/>
      <circle cx="27" cy="11" r="1.8" fill="${safeColor}" opacity="0.8"/>
      <circle cx="28" cy="24" r="2.6" fill="${safeColor}" opacity="0.75"/>
      <circle cx="11" cy="26" r="1.7" fill="${safeColor}" opacity="0.85"/>
      <circle cx="18" cy="6" r="1.4" fill="${safeColor}" opacity="0.7"/>
      <line x1="18" y1="12" x2="18" y2="24" stroke="#111216" stroke-width="1" opacity="0.35"/>
      <line x1="12" y1="18" x2="24" y2="18" stroke="#111216" stroke-width="1" opacity="0.35"/>
    </svg>`;
    return `url("data:image/svg+xml,${svg}") 18 18, crosshair`;
  }

  let diameter = size * scale;
  if (tool === 'marker') diameter = size * 2.35 * scale;
  if (tool === 'highlighter') diameter = size * 2.8 * scale;
  if (tool === 'eraser') diameter = size * 2.4 * scale;

  const clamped = Math.max(8, Math.min(64, Math.round(diameter)));
  const box = clamped + 6;
  const center = box / 2;
  const r = clamped / 2;
  const safeStroke = tool === 'eraser' ? encodeURIComponent('#1f2937') : encodeURIComponent(color === '#FFFFFF' ? '#475569' : color);
  const fill = tool === 'eraser'
    ? encodeURIComponent('rgba(255,255,255,0.75)')
    : tool === 'highlighter'
      ? encodeURIComponent(hexToRgba(color, 0.28))
      : encodeURIComponent(hexToRgba(color, 0.14));

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}" viewBox="0 0 ${box} ${box}">
    <circle cx="${center}" cy="${center}" r="${r}" fill="${fill}" stroke="#ffffff" stroke-width="2" opacity="0.9"/>
    <circle cx="${center}" cy="${center}" r="${r}" fill="none" stroke="${safeStroke}" stroke-width="1.25"/>
    <circle cx="${center}" cy="${center}" r="1.4" fill="${safeStroke}"/>
  </svg>`;

  return `url("data:image/svg+xml,${svg}") ${Math.round(center)} ${Math.round(center)}, crosshair`;
}

/* -------------------------------------------------------------------------- */
/*                         Gallery Preview Thumbnail                          */
/* -------------------------------------------------------------------------- */

const CanvasThumbnail = React.memo(function CanvasThumbnail({ doc }: { doc: CanvasDoc }) {
  const thumbRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = thumbRef.current;
    if (!canvas) return;
    const w = 240;
    const h = 150;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scale = w / LOGICAL_WIDTH;

    // White paper base
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);

    // Offscreen stroke layer so eraser/highlighter composite accurately
    const layer = document.createElement('canvas');
    layer.width = w;
    layer.height = h;
    const lctx = layer.getContext('2d');
    if (lctx) {
      lctx.scale(scale, scale);
      for (const stroke of doc.strokes) {
        renderStroke(lctx, stroke);
      }
      ctx.drawImage(layer, 0, 0, w, h);
    }

    // Text boxes on top
    ctx.save();
    ctx.scale(scale, scale);
    for (const tb of doc.texts) {
      if (!tb.text.trim()) continue;
      ctx.fillStyle = tb.color;
      ctx.font = `600 ${tb.fontSize}px ${tb.fontFamily}`;
      ctx.textBaseline = 'top';
      const lines = tb.text.split('\n');
      lines.forEach((line, idx) => {
        ctx.fillText(line, tb.x + 8, tb.y + 6 + idx * tb.fontSize * 1.25);
      });
    }
    ctx.restore();
  }, [doc]);

  return (
    <canvas
      ref={thumbRef}
      className="w-full h-full block bg-white"
      aria-label={`Preview of ${doc.name}`}
    />
  );
});

/* -------------------------------------------------------------------------- */
/*                                 Main App                                   */
/* -------------------------------------------------------------------------- */

export default function App() {
  // Gallery & Active Document State
  const [gallery, setGallery] = useState<CanvasDoc[]>(() => loadGalleryFromStorage());
  const [activeDoc, setActiveDoc] = useState<CanvasDoc>(() => {
    const draft = loadDraftFromStorage();
    return draft ? draft.doc : createFreshCanvas();
  });
  const [isSavedInGallery, setIsSavedInGallery] = useState<boolean>(() => {
    const draft = loadDraftFromStorage();
    return draft ? draft.isSavedInGallery : false;
  });
  const [savedSnapshotHash, setSavedSnapshotHash] = useState<string>(() => {
    const draft = loadDraftFromStorage();
    if (draft) return draft.savedSnapshotHash;
    return computeContentHash([], [], 'Untitled Canvas');
  });

  // Undo / Redo (stroke-level)
  const [redoStack, setRedoStack] = useState<Stroke[]>([]);

  // Mode & Tool State
  const [mode, setMode] = useState<ModeType>('draw');
  const [tool, setTool] = useState<ToolType>('splatter');
  const [brushSize, setBrushSize] = useState<number>(12);
  const [color, setColor] = useState<string>('#FF5A36');

  // Type Mode Settings
  const [fontSize, setFontSize] = useState<number>(30);
  const [fontFamily, setFontFamily] = useState<string>(FONT_OPTIONS[0].value);
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);

  // Layout & UI State
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [renderScale, setRenderScale] = useState<number>(1);
  const [toast, setToast] = useState<{ message: string; tone?: 'info' | 'error' } | null>(null);

  // Modal State
  const [saveModalOpen, setSaveModalOpen] = useState<boolean>(false);
  const [saveModalMode, setSaveModalMode] = useState<'save' | 'saveAs'>('save');
  const [saveNameInput, setSaveNameInput] = useState<string>('');
  const [confirmClearOpen, setConfirmClearOpen] = useState<boolean>(false);
  const [deleteTarget, setDeleteTarget] = useState<CanvasDoc | null>(null);
  const [pendingAction, setPendingAction] = useState<
    | { type: 'new' }
    | { type: 'load'; doc: CanvasDoc }
    | null
  >(null);

  // Inline Rename in Gallery
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameInput, setRenameInput] = useState<string>('');

  // Refs for High-Performance Drawing
  const stageRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokeLayerRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const isDrawingRef = useRef<boolean>(false);
  const textareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  // Refs for Text Dragging
  const dragStateRef = useRef<{
    id: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  // Compute unsaved state
  const currentHash = useMemo(
    () => computeContentHash(activeDoc.strokes, activeDoc.texts, activeDoc.name),
    [activeDoc.strokes, activeDoc.texts, activeDoc.name]
  );

  const hasContent = activeDoc.strokes.length > 0 || activeDoc.texts.length > 0;
  const isDirty = isSavedInGallery ? currentHash !== savedSnapshotHash : hasContent;

  const showToast = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Resize observer so artboard always fits generously with exact 16:10 aspect ratio
  useEffect(() => {
    const updateSize = () => {
      const stage = stageRef.current;
      const board = boardRef.current;
      if (!stage || !board) return;
      const padX = window.innerWidth < 640 ? 20 : 48;
      const padY = window.innerWidth < 640 ? 20 : 40;
      const availW = Math.max(260, stage.clientWidth - padX);
      const availH = Math.max(180, stage.clientHeight - padY);
      const aspect = LOGICAL_WIDTH / LOGICAL_HEIGHT;
      let w = availW;
      let h = w / aspect;
      if (h > availH) {
        h = availH;
        w = h * aspect;
      }
      board.style.width = `${Math.floor(w)}px`;
      board.style.height = `${Math.floor(h)}px`;
      setRenderScale(w / LOGICAL_WIDTH);
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    if (stageRef.current) ro.observe(stageRef.current);
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, [sidebarOpen]);

  // Debounced localStorage writes for gallery and draft workspace
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(GALLERY_STORAGE_KEY, JSON.stringify(gallery));
      } catch {
        showToast('Storage is full — try deleting an old canvas.', 'error');
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [gallery, showToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({
            doc: activeDoc,
            savedSnapshotHash,
            isSavedInGallery,
          })
        );
      } catch {
        // Ignore silent draft quota errors
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [activeDoc, savedSnapshotHash, isSavedInGallery]);

  // Paint canvas helper
  const repaintMainCanvas = useCallback(
    (includeActiveStroke = false) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(LOGICAL_WIDTH * dpr);
      const targetH = Math.round(LOGICAL_HEIGHT * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      if (!strokeLayerRef.current) {
        strokeLayerRef.current = document.createElement('canvas');
      }

      const layer = strokeLayerRef.current;
      const strokesToDraw =
        includeActiveStroke && activeStrokeRef.current
          ? [...activeDoc.strokes, activeStrokeRef.current]
          : activeDoc.strokes;

      renderStrokesToLayer(layer, strokesToDraw, dpr);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(layer, 0, 0);
    },
    [activeDoc.strokes]
  );

  // Redraw whenever committed strokes change
  useEffect(() => {
    repaintMainCanvas(false);
  }, [repaintMainCanvas]);

  // Convert pointer event to logical canvas coordinates
  const getLogicalPoint = (e: React.PointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>): Point => {
    const board = boardRef.current;
    if (!board) return { x: 0, y: 0 };
    const rect = board.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
    const y = ((e.clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
    return {
      x: Math.max(0, Math.min(LOGICAL_WIDTH, x)),
      y: Math.max(0, Math.min(LOGICAL_HEIGHT, y)),
    };
  };

  /* -------------------------- Draw Mode Handlers -------------------------- */

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== 'draw' || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);

    const pt = getLogicalPoint(e);
    const newStroke: Stroke = {
      id: makeId('stroke'),
      tool,
      color,
      size: brushSize,
      points: [pt],
    };

    activeStrokeRef.current = newStroke;
    isDrawingRef.current = true;
    repaintMainCanvas(true);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    e.preventDefault();

    const pt = getLogicalPoint(e);
    const stroke = activeStrokeRef.current;
    const last = stroke.points[stroke.points.length - 1];
    const dist = Math.hypot(pt.x - last.x, pt.y - last.y);

    // Organic spacing for splatter trails; tight precision for brushes
    const minStep = stroke.tool === 'splatter' ? Math.max(8, stroke.size * 0.65) : 1.5;
    if (dist < minStep) return;

    stroke.points.push(pt);
    repaintMainCanvas(true);
  };

  const finishStroke = useCallback(
    (e?: React.PointerEvent<HTMLCanvasElement>) => {
      if (!isDrawingRef.current || !activeStrokeRef.current) return;
      if (e && e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }

      const committed = activeStrokeRef.current;
      activeStrokeRef.current = null;
      isDrawingRef.current = false;

      setRedoStack([]);
      setActiveDoc((prev) => ({
        ...prev,
        updatedAt: Date.now(),
        strokes: [...prev.strokes, committed],
      }));
    },
    []
  );

  /* ------------------------- Undo / Redo / Clear -------------------------- */

  const handleUndo = useCallback(() => {
    setActiveDoc((prev) => {
      if (prev.strokes.length === 0) return prev;
      const last = prev.strokes[prev.strokes.length - 1];
      setRedoStack((r) => [...r, last]);
      return {
        ...prev,
        updatedAt: Date.now(),
        strokes: prev.strokes.slice(0, -1),
      };
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((prevRedo) => {
      if (prevRedo.length === 0) return prevRedo;
      const next = prevRedo[prevRedo.length - 1];
      setActiveDoc((prevDoc) => ({
        ...prevDoc,
        updatedAt: Date.now(),
        strokes: [...prevDoc.strokes, next],
      }));
      return prevRedo.slice(0, -1);
    });
  }, []);

  const handleConfirmClear = () => {
    setActiveDoc((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      strokes: [],
      texts: [],
    }));
    setRedoStack([]);
    setSelectedTextId(null);
    setEditingTextId(null);
    setConfirmClearOpen(false);
    showToast('Canvas cleared');
  };

  /* -------------------------- Type Mode Handlers -------------------------- */

  const focusTextarea = useCallback((id: string) => {
    requestAnimationFrame(() => {
      const el = textareaRefs.current[id];
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    });
  }, []);

  const cleanupEmptyTexts = useCallback((keepId?: string) => {
    setActiveDoc((prev) => {
      const filtered = prev.texts.filter((t) => t.id === keepId || t.text.trim().length > 0);
      if (filtered.length === prev.texts.length) return prev;
      return { ...prev, texts: filtered };
    });
  }, []);

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'type' || e.target !== e.currentTarget) return;

    // Clicking empty canvas finishes any active edit and spawns a new text box
    if (editingTextId) {
      cleanupEmptyTexts();
      setEditingTextId(null);
      setSelectedTextId(null);
      return;
    }

    const pt = getLogicalPoint(e);
    const clampedX = Math.max(12, Math.min(LOGICAL_WIDTH - 140, pt.x - 8));
    const clampedY = Math.max(12, Math.min(LOGICAL_HEIGHT - 60, pt.y - 16));

    const newBox: TextBox = {
      id: makeId('txt'),
      x: clampedX,
      y: clampedY,
      text: '',
      color: color === '#FFFFFF' ? '#141518' : color,
      fontSize,
      fontFamily,
    };

    setActiveDoc((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      texts: [...prev.texts, newBox],
    }));
    setSelectedTextId(newBox.id);
    setEditingTextId(newBox.id);
    focusTextarea(newBox.id);
  };

  const handleTextChange = (id: string, value: string) => {
    setActiveDoc((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      texts: prev.texts.map((t) => (t.id === id ? { ...t, text: value } : t)),
    }));
  };

  const handleDeleteTextBox = (id: string) => {
    setActiveDoc((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      texts: prev.texts.filter((t) => t.id !== id),
    }));
    if (selectedTextId === id) setSelectedTextId(null);
    if (editingTextId === id) setEditingTextId(null);
  };

  const startTextDrag = (e: React.PointerEvent<HTMLElement>, box: TextBox) => {
    if (mode !== 'type' || e.button !== 0) return;
    e.stopPropagation();
    setSelectedTextId(box.id);
    setFontSize(box.fontSize);
    setFontFamily(box.fontFamily);
    setColor(box.color);

    dragStateRef.current = {
      id: box.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: box.x,
      originY: box.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const moveTextDrag = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const dxClient = e.clientX - drag.startClientX;
    const dyClient = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dxClient, dyClient) < 3) return;
    drag.moved = true;

    const nextX = Math.max(8, Math.min(LOGICAL_WIDTH - 48, drag.originX + dxClient / renderScale));
    const nextY = Math.max(8, Math.min(LOGICAL_HEIGHT - 32, drag.originY + dyClient / renderScale));

    setActiveDoc((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      texts: prev.texts.map((t) => (t.id === drag.id ? { ...t, x: nextX, y: nextY } : t)),
    }));
  };

  const endTextDrag = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
  };

  // Sync style changes immediately to selected text box
  const applyColor = (nextColor: string) => {
    setColor(nextColor);
    if (mode === 'type' && selectedTextId) {
      setActiveDoc((prev) => ({
        ...prev,
        updatedAt: Date.now(),
        texts: prev.texts.map((t) => (t.id === selectedTextId ? { ...t, color: nextColor } : t)),
      }));
    }
  };

  const applyFontSize = (nextSize: number) => {
    setFontSize(nextSize);
    if (selectedTextId) {
      setActiveDoc((prev) => ({
        ...prev,
        updatedAt: Date.now(),
        texts: prev.texts.map((t) => (t.id === selectedTextId ? { ...t, fontSize: nextSize } : t)),
      }));
    }
  };

  const applyFontFamily = (nextFamily: string) => {
    setFontFamily(nextFamily);
    if (selectedTextId) {
      setActiveDoc((prev) => ({
        ...prev,
        updatedAt: Date.now(),
        texts: prev.texts.map((t) => (t.id === selectedTextId ? { ...t, fontFamily: nextFamily } : t)),
      }));
    }
  };

  /* --------------------- Save / Gallery / New Actions --------------------- */

  const commitSave = useCallback(
    (nameRaw: string, asNewCopy = false): CanvasDoc => {
      const trimmed = nameRaw.trim() || `Canvas ${gallery.length + 1}`;
      const now = Date.now();
      const targetId = asNewCopy || !isSavedInGallery ? makeId('canvas') : activeDoc.id;

      const cleanedTexts = activeDoc.texts.filter((t) => t.text.trim().length > 0);
      const savedDoc: CanvasDoc = {
        id: targetId,
        name: trimmed,
        createdAt: asNewCopy || !isSavedInGallery ? now : activeDoc.createdAt,
        updatedAt: now,
        strokes: activeDoc.strokes.map((s) => ({ ...s, points: [...s.points] })),
        texts: cleanedTexts.map((t) => ({ ...t })),
      };

      setGallery((prev) => {
        const exists = prev.some((c) => c.id === savedDoc.id);
        const updated = exists
          ? prev.map((c) => (c.id === savedDoc.id ? savedDoc : c))
          : [savedDoc, ...prev];
        return updated.sort((a, b) => b.updatedAt - a.updatedAt);
      });

      setActiveDoc(savedDoc);
      setIsSavedInGallery(true);
      setSavedSnapshotHash(computeContentHash(savedDoc.strokes, savedDoc.texts, savedDoc.name));
      setSaveModalOpen(false);
      showToast(asNewCopy ? `Saved copy "${trimmed}"` : `Saved "${trimmed}"`);
      return savedDoc;
    },
    [activeDoc, gallery.length, isSavedInGallery, showToast]
  );

  const openSaveModal = useCallback(
    (modeOverride: 'save' | 'saveAs' = 'save') => {
      setSaveModalMode(modeOverride);
      const suggestion =
        modeOverride === 'saveAs'
          ? `${activeDoc.name} Copy`
          : isSavedInGallery
            ? activeDoc.name
            : activeDoc.name === 'Untitled Canvas'
              ? `Studio Sketch ${gallery.length + 1}`
              : activeDoc.name;
      setSaveNameInput(suggestion);
      setSaveModalOpen(true);
    },
    [activeDoc.name, gallery.length, isSavedInGallery]
  );

  const handleSaveButtonClick = useCallback(() => {
    if (isSavedInGallery) {
      commitSave(activeDoc.name, false);
    } else {
      openSaveModal('save');
    }
  }, [activeDoc.name, commitSave, isSavedInGallery, openSaveModal]);

  const executeNewCanvas = useCallback(() => {
    const fresh = createFreshCanvas();
    setActiveDoc(fresh);
    setRedoStack([]);
    setSelectedTextId(null);
    setEditingTextId(null);
    setIsSavedInGallery(false);
    setSavedSnapshotHash(computeContentHash([], [], fresh.name));
    setPendingAction(null);
    showToast('Started a fresh canvas');
  }, [showToast]);

  const executeLoadCanvas = useCallback(
    (doc: CanvasDoc) => {
      const cloned: CanvasDoc = {
        ...doc,
        strokes: doc.strokes.map((s) => ({ ...s, points: [...s.points] })),
        texts: doc.texts.map((t) => ({ ...t })),
      };
      setActiveDoc(cloned);
      setRedoStack([]);
      setSelectedTextId(null);
      setEditingTextId(null);
      setIsSavedInGallery(true);
      setSavedSnapshotHash(computeContentHash(cloned.strokes, cloned.texts, cloned.name));
      setPendingAction(null);
      if (window.innerWidth < 960) setSidebarOpen(false);
    },
    []
  );

  const requestNewCanvas = () => {
    if (isDirty) {
      setPendingAction({ type: 'new' });
    } else {
      executeNewCanvas();
    }
  };

  const requestLoadCanvas = (doc: CanvasDoc) => {
    if (doc.id === activeDoc.id && isSavedInGallery && !isDirty) return;
    if (isDirty) {
      setPendingAction({ type: 'load', doc });
    } else {
      executeLoadCanvas(doc);
    }
  };

  const handleRenameSubmit = (id: string) => {
    const trimmed = renameInput.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    const now = Date.now();
    setGallery((prev) =>
      prev.map((c) => (c.id === id ? { ...c, name: trimmed, updatedAt: now } : c))
    );
    if (activeDoc.id === id && isSavedInGallery) {
      setActiveDoc((prev) => {
        const updated = { ...prev, name: trimmed, updatedAt: now };
        setSavedSnapshotHash(computeContentHash(updated.strokes, updated.texts, updated.name));
        return updated;
      });
    }
    setRenamingId(null);
    showToast(`Renamed to "${trimmed}"`);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    setGallery((prev) => prev.filter((c) => c.id !== deleteTarget.id));
    if (activeDoc.id === deleteTarget.id && isSavedInGallery) {
      setIsSavedInGallery(false);
      setSavedSnapshotHash('');
    }
    showToast(`Deleted "${deleteTarget.name}"`);
    setDeleteTarget(null);
  };

  /* -------------------------- Keyboard Shortcuts -------------------------- */

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveButtonClick();
        return;
      }

      if (e.key === 'Escape') {
        if (saveModalOpen) setSaveModalOpen(false);
        else if (confirmClearOpen) setConfirmClearOpen(false);
        else if (deleteTarget) setDeleteTarget(null);
        else if (pendingAction) setPendingAction(null);
        else if (editingTextId) {
          cleanupEmptyTexts();
          setEditingTextId(null);
        } else if (selectedTextId) {
          setSelectedTextId(null);
        }
        return;
      }

      if (isInput) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if ((e.key === 'Backspace' || e.key === 'Delete') && mode === 'type' && selectedTextId) {
        e.preventDefault();
        handleDeleteTextBox(selectedTextId);
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'p') { setMode('draw'); setTool('pen'); }
      else if (key === 'm') { setMode('draw'); setTool('marker'); }
      else if (key === 'h') { setMode('draw'); setTool('highlighter'); }
      else if (key === 's') { setMode('draw'); setTool('splatter'); }
      else if (key === 'e') { setMode('draw'); setTool('eraser'); }
      else if (key === 't') { setMode('type'); }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    cleanupEmptyTexts,
    confirmClearOpen,
    deleteTarget,
    editingTextId,
    handleRedo,
    handleSaveButtonClick,
    handleUndo,
    mode,
    pendingAction,
    saveModalOpen,
    selectedTextId,
  ]);

  const canvasCursor = useMemo(
    () => getCanvasCursor(mode, tool, color, brushSize, renderScale),
    [mode, tool, color, brushSize, renderScale]
  );

  /* ------------------------------------------------------------------------ */
  /*                                  Render                                  */
  /* ------------------------------------------------------------------------ */

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0E0F12] text-[#F4F4F6] overflow-hidden">
      {/* ------------------------------ Top Bar ------------------------------ */}
      <header className="h-14 shrink-0 px-4 border-b border-[#23262F] bg-[#14161B] flex items-center justify-between gap-4 z-30">
        {/* Left: Sidebar Toggle & Brand */}
        <div className="flex items-center gap-3 min-w-0 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((o) => !o)}
            className="h-9 w-9 flex items-center justify-center rounded-lg text-[#9CA3AF] hover:text-white hover:bg-[#22252E] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A36]"
            title={sidebarOpen ? 'Hide gallery' : 'Show gallery'}
            aria-label={sidebarOpen ? 'Hide gallery sidebar' : 'Show gallery sidebar'}
          >
            {sidebarOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
          </button>

          <span
            className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Canvas Board
          </span>
        </div>

        {/* Center: Active Canvas Name & Quiet Save Status */}
        <div className="hidden sm:flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => openSaveModal(isSavedInGallery ? 'save' : 'save')}
            className="text-sm font-medium text-[#E5E7EB] hover:text-white truncate max-w-[260px] transition-colors"
            title="Rename or save canvas"
          >
            {activeDoc.name}
          </button>
          <span className="text-[#4B5563]" aria-hidden="true">·</span>
          <span className={`text-xs whitespace-nowrap shrink-0 ${isDirty ? 'text-[#FB923C]' : 'text-[#8B93A3]'}`}>
            {isDirty ? 'Unsaved changes' : isSavedInGallery ? 'Saved' : 'Empty canvas'}
          </span>
        </div>

        {/* Right: Save Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {isSavedInGallery && (
            <button
              type="button"
              onClick={() => openSaveModal('saveAs')}
              className="hidden md:flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium text-[#C5CBD6] hover:text-white hover:bg-[#22252E] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A36]"
              title="Save as a new canvas copy"
            >
              <Copy className="w-3.5 h-3.5" />
              Save As
            </button>
          )}
          <button
            type="button"
            onClick={handleSaveButtonClick}
            className="h-9 px-4 rounded-lg bg-[#FF5A36] hover:bg-[#FF6C4B] active:scale-[0.98] text-white text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            <Save className="w-3.5 h-3.5" />
            Save Canvas
          </button>
        </div>
      </header>

      {/* --------------------------- Main Workspace -------------------------- */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Mobile Backdrop for Gallery */}
        {sidebarOpen && (
          <div
            className="md:hidden fixed inset-0 bg-black/55 z-20"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* ------------------------- Gallery Sidebar ------------------------- */}
        <aside
          className={`${
            sidebarOpen ? 'translate-x-0 w-[272px] border-r border-[#23262F]' : '-translate-x-full md:translate-x-0 md:w-0 md:border-r-0'
          } fixed md:relative top-14 md:top-0 bottom-0 left-0 z-20 bg-[#14161B] flex flex-col shrink-0 transition-[width,transform] duration-200 ease-out overflow-hidden`}
          aria-label="Saved Canvases Gallery"
        >
          <div className="w-[272px] h-full flex flex-col">
            <div className="p-4 border-b border-[#23262F] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-baseline gap-2 min-w-0">
                <h2 className="text-sm font-semibold text-white tracking-tight">Gallery</h2>
                <span className="text-xs text-[#7E8799] tabular-nums">{gallery.length}</span>
              </div>
              <button
                type="button"
                onClick={requestNewCanvas}
                className="h-8 px-2.5 rounded-lg bg-[#222630] hover:bg-[#2C313E] text-[#F4F4F6] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A36]"
              >
                <Plus className="w-3.5 h-3.5" />
                New Canvas
              </button>
            </div>

            <div className="flex-1 overflow-y-auto studio-scroll p-3 space-y-2.5">
              {gallery.length === 0 ? (
                <div className="px-3 py-10 text-center space-y-2.5">
                  <div className="w-10 h-10 mx-auto rounded-xl bg-[#1D2028] flex items-center justify-center text-[#6B7280]">
                    <FolderOpen className="w-5 h-5" />
                  </div>
                  <p className="text-sm font-medium text-[#D1D5DB]">No saved canvases yet</p>
                  <p className="text-xs text-[#7E8799] leading-relaxed">
                    Paint, splatter, or add notes, then press Save Canvas to keep them in your gallery.
                  </p>
                </div>
              ) : (
                gallery.map((item) => {
                  const isActive = isSavedInGallery && item.id === activeDoc.id;
                  const isRenaming = renamingId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`group rounded-xl p-2 transition-colors border ${
                        isActive
                          ? 'bg-[#1E222B] border-[#FF5A36]/70'
                          : 'bg-[#181B22] border-[#23262F] hover:border-[#343947] hover:bg-[#1C1F28]'
                      }`}
                    >
                      {/* Thumbnail (Click to Load) */}
                      <button
                        type="button"
                        onClick={() => requestLoadCanvas(item)}
                        className="w-full aspect-[16/10] rounded-lg overflow-hidden block border border-white/10 mb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A36]"
                        title={`Load "${item.name}"`}
                      >
                        <CanvasThumbnail doc={item} />
                      </button>

                      {/* Name & Actions */}
                      <div className="flex items-start justify-between gap-2 px-0.5">
                        <div className="min-w-0 flex-1">
                          {isRenaming ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleRenameSubmit(item.id);
                              }}
                              className="flex items-center gap-1"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={renameInput}
                                onChange={(e) => setRenameInput(e.target.value)}
                                onBlur={() => handleRenameSubmit(item.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') setRenamingId(null);
                                }}
                                className="w-full h-6 px-1.5 rounded bg-[#0E0F12] border border-[#FF5A36] text-xs text-white focus:outline-none"
                                maxLength={60}
                              />
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => requestLoadCanvas(item)}
                              className="block w-full text-left text-xs font-semibold text-[#F4F4F6] hover:text-white truncate"
                              title={item.name}
                            >
                              {item.name}
                            </button>
                          )}

                          <div className="flex items-center gap-1.5 text-[11px] text-[#7E8799] mt-0.5 tabular-nums">
                            <span>{formatRelativeTime(item.updatedAt)}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {item.strokes.length + item.texts.length}{' '}
                              {item.strokes.length + item.texts.length === 1 ? 'item' : 'items'}
                            </span>
                          </div>
                        </div>

                        {!isRenaming && (
                          <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(item.id);
                                setRenameInput(item.name);
                              }}
                              className="w-6 h-6 rounded-md flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-[#2A2F3B] transition-colors"
                              title="Rename canvas"
                              aria-label={`Rename ${item.name}`}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(item)}
                              className="w-6 h-6 rounded-md flex items-center justify-center text-[#9CA3AF] hover:text-[#FB7185] hover:bg-[#3A2229] transition-colors"
                              title="Delete canvas"
                              aria-label={`Delete ${item.name}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* ---------------------- Studio Canvas + Toolbar -------------------- */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Primary Toolbar */}
          <div className="shrink-0 bg-[#14161B] border-b border-[#23262F] px-3 sm:px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-2 z-10">
            {/* Mode Toggle: Draw / Type */}
            <div className="flex items-center p-1 bg-[#0E0F12] rounded-lg border border-[#23262F] shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMode('draw');
                  setEditingTextId(null);
                  cleanupEmptyTexts();
                }}
                className={`h-8 px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'draw'
                    ? 'bg-[#FF5A36] text-white'
                    : 'text-[#9CA3AF] hover:text-white'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" />
                Draw
              </button>
              <button
                type="button"
                onClick={() => setMode('type')}
                className={`h-8 px-3 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'type'
                    ? 'bg-[#FF5A36] text-white'
                    : 'text-[#9CA3AF] hover:text-white'
                }`}
              >
                <Type className="w-3.5 h-3.5" />
                Type
              </button>
            </div>

            <div className="hidden sm:block h-6 w-px bg-[#262A34] shrink-0" />

            {/* Mode-Specific Tool Controls */}
            {mode === 'draw' ? (
              <>
                {/* Draw Tools */}
                <div className="flex items-center gap-1 shrink-0">
                  {DRAW_TOOLS.map(({ id, label, icon: Icon, shortcut }) => {
                    const active = tool === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setTool(id)}
                        title={`${label} (${shortcut})`}
                        className={`h-9 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                          active
                            ? id === 'splatter'
                              ? 'bg-[#2C2020] text-[#FF7A59] ring-1 ring-[#FF5A36]/70'
                              : 'bg-[#262A34] text-white ring-1 ring-white/15'
                            : 'text-[#9CA3AF] hover:text-white hover:bg-[#1E212A]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden lg:inline">{label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="hidden sm:block h-6 w-px bg-[#262A34] shrink-0" />

                {/* Brush Size Slider */}
                <label className="flex items-center gap-2.5 shrink-0">
                  <span className="text-xs text-[#9CA3AF] whitespace-nowrap">Size</span>
                  <input
                    type="range"
                    min={tool === 'splatter' ? 6 : 2}
                    max={tool === 'splatter' ? 38 : 40}
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    className="studio-slider w-24"
                    aria-label="Brush size"
                  />
                  <span className="text-xs text-[#D1D5DB] font-mono tabular-nums w-6 text-right">
                    {brushSize}
                  </span>
                </label>
              </>
            ) : (
              <>
                {/* Font Family Segmented Selector */}
                <div className="flex items-center gap-1 shrink-0">
                  {FONT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => applyFontFamily(opt.value)}
                      className={`h-9 px-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        fontFamily === opt.value
                          ? 'bg-[#262A34] text-white ring-1 ring-white/15'
                          : 'text-[#9CA3AF] hover:text-white hover:bg-[#1E212A]'
                      }`}
                      style={{ fontFamily: opt.value }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="hidden sm:block h-6 w-px bg-[#262A34] shrink-0" />

                {/* Font Size Slider */}
                <label className="flex items-center gap-2.5 shrink-0">
                  <span className="text-xs text-[#9CA3AF] whitespace-nowrap">Size</span>
                  <input
                    type="range"
                    min={14}
                    max={96}
                    value={fontSize}
                    onChange={(e) => applyFontSize(Number(e.target.value))}
                    className="studio-slider w-24"
                    aria-label="Font size"
                  />
                  <span className="text-xs text-[#D1D5DB] font-mono tabular-nums w-8 text-right">
                    {fontSize}px
                  </span>
                </label>
              </>
            )}

            <div className="hidden sm:block h-6 w-px bg-[#262A34] shrink-0" />

            {/* Color Picker + Swatch Grid */}
            <div className="flex items-center gap-2.5 shrink-0">
              <label
                className="relative flex items-center gap-1.5 cursor-pointer"
                title="Pick any custom color"
              >
                <input
                  type="color"
                  value={color}
                  onChange={(e) => applyColor(e.target.value)}
                  className="studio-color-input w-8 h-8 rounded-lg"
                  aria-label="Custom color picker"
                />
              </label>

              <div className="grid grid-cols-8 gap-1" role="group" aria-label="Color swatches">
                {COLOR_SWATCHES.map((swatch) => {
                  const active = color.toLowerCase() === swatch.toLowerCase();
                  return (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => applyColor(swatch)}
                      title={swatch}
                      aria-label={`Select color ${swatch}`}
                      className={`w-4 h-4 rounded-[4px] transition-transform ${
                        active
                          ? 'scale-110 ring-2 ring-white ring-offset-1 ring-offset-[#14161B]'
                          : 'ring-1 ring-white/15 hover:scale-110'
                      }`}
                      style={{ backgroundColor: swatch }}
                    />
                  );
                })}
              </div>
            </div>

            {/* Right Actions: Undo / Redo / Clear */}
            <div className="flex items-center gap-1 ml-auto shrink-0">
              <button
                type="button"
                onClick={handleUndo}
                disabled={activeDoc.strokes.length === 0}
                title="Undo stroke (Ctrl+Z)"
                aria-label="Undo last stroke"
                className="h-9 w-9 rounded-lg flex items-center justify-center text-[#C5CBD6] hover:text-white hover:bg-[#22252E] disabled:opacity-30 disabled:pointer-events-none transition-colors"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                title="Redo stroke (Ctrl+Shift+Z)"
                aria-label="Redo stroke"
                className="h-9 w-9 rounded-lg flex items-center justify-center text-[#C5CBD6] hover:text-white hover:bg-[#22252E] disabled:opacity-30 disabled:pointer-events-none transition-colors"
              >
                <Redo2 className="w-4 h-4" />
              </button>
              <div className="h-5 w-px bg-[#262A34] mx-1" />
              <button
                type="button"
                onClick={() => setConfirmClearOpen(true)}
                disabled={!hasContent}
                title="Clear canvas"
                aria-label="Clear canvas"
                className="h-9 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium text-[#C5CBD6] hover:text-[#FB7185] hover:bg-[#331F25] disabled:opacity-30 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Clear</span>
              </button>
            </div>
          </div>

          {/* Studio Desk & Bright White Artboard */}
          <main
            ref={stageRef}
            className="flex-1 studio-desk flex items-center justify-center overflow-hidden relative select-none"
          >
            <div
              ref={boardRef}
              className="relative bg-white rounded-md shadow-[0_24px_64px_rgba(0,0,0,0.58),0_2px_10px_rgba(0,0,0,0.3)] ring-1 ring-white/15 overflow-hidden"
              style={{ width: 960, height: 600 }}
            >
              {/* HTML5 Drawing Canvas */}
              <canvas
                ref={canvasRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={finishStroke}
                onPointerCancel={finishStroke}
                onPointerLeave={finishStroke}
                className="absolute inset-0 w-full h-full touch-none block"
                style={{ cursor: canvasCursor }}
              />

              {/* Subtle Empty-Canvas Guidance */}
              {!hasContent && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
                  <p
                    className="text-xl sm:text-2xl font-semibold text-[#181A20]/25 tracking-tight"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    {mode === 'draw'
                      ? tool === 'splatter'
                        ? 'Tap for a splat burst, or drag for a trail'
                        : 'Start sketching directly on the canvas'
                      : 'Click anywhere to place a draggable note'}
                  </p>
                </div>
              )}

              {/* DOM Overlay for Text Boxes (Always above strokes) */}
              <div
                onPointerDown={handleOverlayPointerDown}
                className={`absolute inset-0 ${
                  mode === 'type' ? 'pointer-events-auto cursor-text' : 'pointer-events-none'
                }`}
              >
                {activeDoc.texts.map((box) => {
                  const isSelected = mode === 'type' && selectedTextId === box.id;
                  const isEditing = mode === 'type' && editingTextId === box.id;
                  const scaledFontPx = Math.max(8, box.fontSize * renderScale);

                  return (
                    <div
                      key={box.id}
                      style={{
                        left: `${(box.x / LOGICAL_WIDTH) * 100}%`,
                        top: `${(box.y / LOGICAL_HEIGHT) * 100}%`,
                      }}
                      className={`group absolute max-w-[85%] ${
                        mode === 'type' ? 'pointer-events-auto' : 'pointer-events-none'
                      }`}
                      onPointerDown={(e) => {
                        if (!isEditing) startTextDrag(e, box);
                        else e.stopPropagation();
                      }}
                      onPointerMove={moveTextDrag}
                      onPointerUp={endTextDrag}
                      onPointerCancel={endTextDrag}
                      onDoubleClick={(e) => {
                        if (mode !== 'type') return;
                        e.stopPropagation();
                        setSelectedTextId(box.id);
                        setEditingTextId(box.id);
                        focusTextarea(box.id);
                      }}
                    >
                      {/* Drag handle bar shown when editing so user can reposition while typing */}
                      {isEditing && (
                        <div
                          onPointerDown={(e) => startTextDrag(e, box)}
                          onPointerMove={moveTextDrag}
                          onPointerUp={endTextDrag}
                          onPointerCancel={endTextDrag}
                          className="absolute -top-6 left-0 h-5 px-2 rounded-t-md bg-[#FF5A36] text-white flex items-center gap-1 cursor-grab active:cursor-grabbing text-[10px] font-medium select-none"
                          title="Drag to move"
                        >
                          <GripHorizontal className="w-3 h-3" />
                          <span>Move</span>
                        </div>
                      )}

                      {/* Delete (×) button on hover / select */}
                      {mode === 'type' && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteTextBox(box.id);
                          }}
                          title="Delete text box"
                          aria-label="Delete text box"
                          className={`absolute -top-2.5 -right-2.5 w-5 h-5 rounded-full bg-[#181A20] text-white hover:bg-[#E11D48] flex items-center justify-center shadow-md transition-opacity z-20 ${
                            isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}

                      {/* Editable vs Display View */}
                      <div
                        className={`rounded-md transition-shadow ${
                          isEditing
                            ? 'ring-2 ring-[#FF5A36] bg-white/85 shadow-sm'
                            : isSelected
                              ? 'ring-2 ring-[#FF5A36]/75 bg-white/30 cursor-grab active:cursor-grabbing'
                              : mode === 'type'
                                ? 'hover:ring-1 hover:ring-dashed hover:ring-[#475569]/60 cursor-grab active:cursor-grabbing'
                                : ''
                        }`}
                        style={{
                          padding: `${Math.max(2, 5 * renderScale)}px ${Math.max(4, 8 * renderScale)}px`,
                        }}
                      >
                        {isEditing ? (
                          <textarea
                            ref={(el) => {
                              textareaRefs.current[box.id] = el;
                            }}
                            value={box.text}
                            onChange={(e) => handleTextChange(box.id, e.target.value)}
                            onBlur={() => {
                              setEditingTextId((curr) => (curr === box.id ? null : curr));
                              if (box.text.trim().length === 0) {
                                handleDeleteTextBox(box.id);
                              }
                            }}
                            rows={Math.max(1, box.text.split('\n').length)}
                            placeholder="Type here..."
                            className="bg-transparent border-0 outline-none resize-none overflow-hidden whitespace-pre-wrap leading-[1.22] min-w-[90px] placeholder:text-[#9CA3AF]"
                            style={{
                              color: box.color,
                              fontSize: `${scaledFontPx}px`,
                              fontFamily: box.fontFamily,
                              fontWeight: 600,
                              width: `${Math.max(
                                110,
                                Math.max(...box.text.split('\n').map((l) => l.length), 8) * scaledFontPx * 0.58 + 20
                              )}px`,
                            }}
                          />
                        ) : (
                          <div
                            className="whitespace-pre-wrap leading-[1.22] select-none break-words"
                            style={{
                              color: box.color,
                              fontSize: `${scaledFontPx}px`,
                              fontFamily: box.fontFamily,
                              fontWeight: 600,
                            }}
                          >
                            {box.text || (
                              <span className="text-[#9CA3AF] italic">Empty note</span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Subtle Toast Feedback */}
            {toast && (
              <div
                role="status"
                aria-live="polite"
                className={`absolute bottom-5 left-1/2 -translate-x-1/2 px-4 py-2 rounded-lg text-xs font-medium shadow-xl border flex items-center gap-2 z-40 pointer-events-none ${
                  toast.tone === 'error'
                    ? 'bg-[#2C1A1F] border-[#E11D48]/60 text-[#FECDD3]'
                    : 'bg-[#1A1D24] border-[#303542] text-[#F4F4F6]'
                }`}
              >
                {toast.tone === 'error' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-[#FB7185]" />
                ) : (
                  <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
                )}
                <span>{toast.message}</span>
              </div>
            )}

            <span
              className="pointer-events-none select-none absolute bottom-3 right-4 z-10 text-base font-semibold tracking-wide text-[#FF7A59] drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
              style={{ fontFamily: 'var(--font-hand)' }}
            >
              made by roy ;)
            </span>
          </main>
        </div>
      </div>

      {/* --------------------------- Save Modal ------------------------------ */}
      {saveModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setSaveModalOpen(false)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              commitSave(saveNameInput, saveModalMode === 'saveAs');
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-[#181B22] border border-[#2A2F3B] p-6 shadow-2xl space-y-5"
          >
            <div className="space-y-1">
              <h3
                className="text-lg font-semibold text-white tracking-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {saveModalMode === 'saveAs' ? 'Save a Copy' : 'Save Canvas'}
              </h3>
              <p className="text-xs text-[#9CA3AF]">
                Give your canvas a name to keep it in your local gallery.
              </p>
            </div>

            <div className="space-y-2">
              <label htmlFor="canvas-name-input" className="block text-xs font-medium text-[#D1D5DB]">
                Canvas Name
              </label>
              <input
                id="canvas-name-input"
                type="text"
                autoFocus
                value={saveNameInput}
                onChange={(e) => setSaveNameInput(e.target.value)}
                placeholder="e.g. Afternoon Splatter Study"
                maxLength={60}
                className="w-full h-10 px-3 rounded-lg bg-[#0E0F12] border border-[#2F3544] focus:border-[#FF5A36] focus:outline-none text-sm text-white placeholder:text-[#6B7280]"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                className="h-9 px-4 rounded-lg text-xs font-medium text-[#C5CBD6] hover:text-white hover:bg-[#242833] transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 rounded-lg bg-[#FF5A36] hover:bg-[#FF6C4B] text-white text-xs font-semibold transition-colors"
              >
                Save to Gallery
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ------------------------ Confirm Clear Modal ------------------------ */}
      {confirmClearOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setConfirmClearOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-[#181B22] border border-[#2A2F3B] p-6 shadow-2xl space-y-5"
          >
            <div className="space-y-1.5">
              <h3
                className="text-lg font-semibold text-white tracking-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Clear this canvas?
              </h3>
              <p className="text-xs text-[#9CA3AF] leading-relaxed">
                This will remove all strokes, splatters, and text boxes currently on the board. Saved gallery versions won’t be affected until you save again.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="h-9 px-4 rounded-lg text-xs font-medium text-[#C5CBD6] hover:text-white hover:bg-[#242833] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmClear}
                className="h-9 px-4 rounded-lg bg-[#E11D48] hover:bg-[#F43F5E] text-white text-xs font-semibold transition-colors"
              >
                Clear Canvas
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ----------------------- Confirm Delete Modal ------------------------ */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-[#181B22] border border-[#2A2F3B] p-6 shadow-2xl space-y-5"
          >
            <div className="space-y-1.5">
              <h3
                className="text-lg font-semibold text-white tracking-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Delete “{deleteTarget.name}”?
              </h3>
              <p className="text-xs text-[#9CA3AF] leading-relaxed">
                This permanently removes the canvas from your browser’s local gallery.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-9 px-4 rounded-lg text-xs font-medium text-[#C5CBD6] hover:text-white hover:bg-[#242833] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="h-9 px-4 rounded-lg bg-[#E11D48] hover:bg-[#F43F5E] text-white text-xs font-semibold transition-colors"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------------------- Unsaved Changes Modal ------------------------ */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setPendingAction(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-[#181B22] border border-[#2A2F3B] p-6 shadow-2xl space-y-5"
          >
            <div className="space-y-1.5">
              <h3
                className="text-lg font-semibold text-white tracking-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Unsaved changes
              </h3>
              <p className="text-xs text-[#9CA3AF] leading-relaxed">
                Save your changes to “{activeDoc.name}” before switching canvases?
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="h-9 px-3 rounded-lg text-xs font-medium text-[#C5CBD6] hover:text-white hover:bg-[#242833] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pendingAction.type === 'new') executeNewCanvas();
                  else executeLoadCanvas(pendingAction.doc);
                }}
                className="h-9 px-3 rounded-lg text-xs font-medium text-[#FB7185] hover:bg-[#331F25] transition-colors"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => {
                  commitSave(activeDoc.name, false);
                  if (pendingAction.type === 'new') executeNewCanvas();
                  else executeLoadCanvas(pendingAction.doc);
                }}
                className="h-9 px-4 rounded-lg bg-[#FF5A36] hover:bg-[#FF6C4B] text-white text-xs font-semibold transition-colors"
              >
                Save & Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
