import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlaneStore } from '../../store/usePlaneStore';
import { computeModel } from '../../core/model';
import { partCode } from '../../core/exporters/layout2d';
import { pointInside } from '../../core/parts/polygon';
import type { StructuralPart, Vec2 } from '../../core/parts/types';
import { CUTOUT_MIN_FACING, cutoutLocalPolygon, dimMeasure, itemPolygon, projectPart, snapToParts, viewLabel, type ProjectedPart, type SnapHit } from '../../core/sketch';
import type { SketchAnchor, SketchItem, SketchSheet } from '../../core/types';

type Tool = 'select' | SketchItem['shape'];
type Shown = ProjectedPart & { code: string; key: string };
type ViewBox = { x: number; y: number; w: number; h: number };

const TOOLS: [Tool, string, string][] = [
  ['select', 'Pilih', 'V'],
  ['rect', 'Persegi', 'R'],
  ['circle', 'Lingkaran', 'C'],
  ['poly', 'Poligon', 'P'],
  ['line', 'Garis', 'L'],
  ['text', 'Teks', 'T'],
  ['dim', 'Ukur', 'D'],
];
const SHAPE_NAME: Record<SketchItem['shape'], string> = { rect: 'Persegi', circle: 'Lingkaran', poly: 'Poligon', line: 'Garis', text: 'Teks', dim: 'Ukur' };
const NOTE_ONLY: SketchItem['shape'][] = ['line', 'text', 'dim'];
const AXIS_NAME = { h: 'horizontal', v: 'vertikal', a: 'miring' } as const;

// Concrete colours (not CSS vars) so an exported SVG renders the same on its own
const C = {
  bg: '#14171b',
  grid: '#232830',
  gridMajor: '#2e3540',
  region: '#e47e25',
  face: '#3b82f6',
  faceStroke: '#8fb4ff',
  edge: '#6b7486',
  label: '#c9d2df',
  code: '#f0a35e',
  cut: '#e47e25',
  note: '#60a5fa',
  sel: '#ffffff',
  dim: '#a7f3d0',
  snap: '#facc15',
  warn: '#f59e0b',
};

const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));
const toSvg = ([a, b]: Vec2): Vec2 => [a, -b];
const pathOf = (loops: Vec2[][]) =>
  loops.map((l) => 'M' + l.map((p) => toSvg(p).map((v) => v.toFixed(2)).join(' ')).join('L') + 'Z').join('');

function itemSize(it: SketchItem): string {
  const p = it.points;
  if (it.shape === 'dim') {
    const m = dimMeasure(it);
    return `${fmt(m.value)} mm ${AXIS_NAME[m.axis]}${it.targetMm != null ? ` → maunya ${fmt(it.targetMm)} mm` : ''}`;
  }
  if (it.shape === 'rect' && p.length >= 2) return `${fmt(Math.abs(p[1][0] - p[0][0]))} × ${fmt(Math.abs(p[1][1] - p[0][1]))} mm`;
  if (it.shape === 'circle' && p.length >= 2) return `Ø ${fmt(2 * Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]))} mm`;
  if (it.shape === 'line' && p.length >= 2) {
    let len = 0;
    for (let i = 1; i < p.length; i++) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    return `${fmt(len)} mm`;
  }
  if (it.shape === 'poly') {
    const as = p.map((q) => q[0]);
    const bs = p.map((q) => q[1]);
    return `${fmt(Math.max(...as) - Math.min(...as))} × ${fmt(Math.max(...bs) - Math.min(...bs))} mm`;
  }
  return '';
}

function anchorOf(it: SketchItem): Vec2 {
  const poly = itemPolygon(it);
  const pts = poly ?? it.points;
  if (!pts.length) return [0, 0];
  const as = pts.map((q) => q[0]);
  const bs = pts.map((q) => q[1]);
  return [(Math.min(...as) + Math.max(...as)) / 2, (Math.min(...bs) + Math.max(...bs)) / 2];
}

function download(data: string, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const safeName = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'sketsa';

/**
 * 2D drawing sheet over a region of the airframe picked in the 3D view. Shows every part in the
 * region with its engraving code and name, and lets the user draw cutouts (applied to the target
 * part) or notes (spec only), then save into the design or export SVG/JSON.
 */
export const SketchEditor: React.FC = () => {
  const draft = usePlaneStore((s) => s.sketchDraft)!;
  const config = usePlaneStore((s) => s.config);
  const saveSketch = usePlaneStore((s) => s.saveSketch);
  const closeSketch = usePlaneStore((s) => s.closeSketch);
  const deleteSketch = usePlaneStore((s) => s.deleteSketch);

  const [sheet, setSheet] = useState<SketchSheet>(draft);
  const [tool, setTool] = useState<Tool>('rect');
  const [mode, setMode] = useState<SketchItem['mode']>('cutout');
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState<{ shape: SketchItem['shape']; points: Vec2[]; anchors: (SketchAnchor | null)[] } | null>(null);
  const [snap, setSnap] = useState<SnapHit | null>(null);
  const [cursor, setCursor] = useState<Vec2 | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<
    | { kind: 'pan'; x: number; y: number; vb: ViewBox }
    | { kind: 'move'; id: string; start: Vec2; orig: [number, number][] }
    | { kind: 'shape' }
    | null
  >(null);

  const [a0, b0, a1, b1] = sheet.region;
  const [vb, setVb] = useState<ViewBox>(() => {
    const pad = Math.max(a1 - a0, b1 - b0) * 0.1 + 5;
    return { x: a0 - pad, y: -b1 - pad, w: a1 - a0 + 2 * pad, h: b1 - b0 + 2 * pad };
  });

  const saved = config.sketches?.find((s) => s.id === sheet.id);
  const dirty = JSON.stringify(saved ?? null) !== JSON.stringify(sheet);

  // Parts as built without this sheet's own cutouts (they are drawn as items on top)
  const parts = useMemo<StructuralPart[]>(() => {
    const own = config.sketches?.find((s) => s.id === sheet.id);
    if (!own?.items.some((i) => i.mode === 'cutout' && i.targetPartId)) return computeModel(config).parts;
    const others = (config.sketches ?? []).filter((s) => s.id !== sheet.id);
    return computeModel({ ...config, sketches: others.length ? others : undefined }).parts;
  }, [config, sheet.id]);

  const shown = useMemo<Shown[]>(() => {
    const pad = Math.max(a1 - a0, b1 - b0) * 0.1;
    const out: Shown[] = [];
    for (const p of parts) {
      const code = partCode(p);
      for (const pp of projectPart(p, sheet.view)) {
        const [c0, d0, c1, d1] = pp.bbox;
        if (c1 < a0 - pad || c0 > a1 + pad || d1 < b0 - pad || d0 > b1 + pad) continue;
        out.push({ ...pp, code, key: `${pp.partId}#${pp.instance}` });
      }
    }
    // Far first, so nearer parts draw on top
    return out.sort((x, y) => x.depth - y.depth);
  }, [parts, sheet.view, a0, b0, a1, b1]);

  const partById = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const components = useMemo(() => {
    const m = new Map<string, Shown>();
    for (const s of shown) if (!m.has(s.partId) || s.facing > m.get(s.partId)!.facing) m.set(s.partId, s);
    return [...m.values()].sort((x, y) => x.code.localeCompare(y.code, undefined, { numeric: true }));
  }, [shown]);

  const unmapped = useMemo(() => {
    const bad = new Set<string>();
    for (const it of sheet.items) {
      if (it.mode !== 'cutout') continue;
      const part = it.targetPartId ? partById.get(it.targetPartId) : undefined;
      if (!part || !cutoutLocalPolygon(part, sheet, it)) bad.add(it.id);
    }
    return bad;
  }, [sheet, partById]);

  // ---- coordinates ----
  const toView = useCallback((e: { clientX: number; clientY: number }, snap = true): Vec2 => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    const a = q.x;
    const b = -q.y;
    return snap ? [Math.round(a), Math.round(b)] : [a, b];
  }, []);

  /** Pointer → sheet point: snapped to a part corner/edge within ~10 px, else to the 1 mm grid (Alt: free). */
  const pick = (e: { clientX: number; clientY: number; altKey: boolean }): { p: Vec2; anchor: SketchAnchor | null; hit: SnapHit | null } => {
    if (e.altKey) return { p: toView(e, false), anchor: null, hit: null };
    const raw = toView(e, false);
    const px = svgRef.current!.getBoundingClientRect();
    const mmPerPx = Math.max(vb.w / px.width, vb.h / px.height);
    const hit = snapToParts(shown, raw, 10 * mmPerPx);
    if (hit) return { p: [+hit.point[0].toFixed(2), +hit.point[1].toFixed(2)], anchor: hit.anchor, hit };
    return { p: [Math.round(raw[0]), Math.round(raw[1])], anchor: null, hit: null };
  };

  // Wheel zoom around the cursor (non-passive so the page doesn't scroll)
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const [a, b] = toView(e, false);
      const f = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      setVb((v) => {
        const w = Math.min(Math.max(v.w * f, 5), 20000);
        const k = w / v.w;
        return { x: a - (a - v.x) * k, y: -b - (-b - v.y) * k, w, h: v.h * k };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [toView]);

  // ---- items ----
  const updateItem = (id: string, patch: Partial<SketchItem>) =>
    setSheet((s) => ({ ...s, items: s.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) }));
  const removeItem = (id: string) => {
    setSheet((s) => ({ ...s, items: s.items.filter((it) => it.id !== id) }));
    setSelected((cur) => (cur === id ? null : cur));
  };

  const targetCandidates = (forMode: SketchItem['mode']) =>
    shown.filter((s) => (forMode === 'cutout' ? s.facing >= CUTOUT_MIN_FACING : true));

  const defaultTarget = (it: SketchItem): Shown | undefined => {
    const c = anchorOf(it);
    const hits = shown.filter((s) => pointInside(c, s.outline));
    const facing = hits.filter((s) => s.facing >= CUTOUT_MIN_FACING);
    const pool = it.mode === 'cutout' ? facing : facing.length ? facing : hits;
    return pool.reduce<Shown | undefined>((best, s) => (!best || s.depth > best.depth ? s : best), undefined);
  };

  const addItem = (shape: SketchItem['shape'], points: Vec2[], text?: string, anchors?: (SketchAnchor | null)[]) => {
    const n = sheet.items.length + 1;
    const item: SketchItem = {
      id: `it_${Date.now().toString(36)}_${n}`,
      name: `${SHAPE_NAME[shape]} ${n}`,
      mode: NOTE_ONLY.includes(shape) ? 'note' : mode,
      shape,
      points: points.map(([a, b]) => [a, b]),
      text,
    };
    if (anchors?.some(Boolean)) item.anchors = anchors.map((a) => a ?? null);
    const t = shape === 'dim' ? undefined : defaultTarget(item);
    if (t) {
      item.targetPartId = t.partId;
      item.targetInstance = t.instance;
    }
    setSheet((s) => ({ ...s, items: [...s.items, item] }));
    setSelected(item.id);
  };

  const finishPending = () => {
    const p = pending;
    setPending(null);
    if (!p) return;
    const keep = p.points.map((q, i) => i === 0 || q[0] !== p.points[i - 1][0] || q[1] !== p.points[i - 1][1]);
    const pts = p.points.filter((_, i) => keep[i]);
    const anchors = p.anchors.filter((_, i) => keep[i]);
    if (p.shape === 'poly' && pts.length >= 3) addItem('poly', pts, undefined, anchors);
    if (p.shape === 'line' && pts.length >= 2) addItem('line', pts, undefined, anchors);
  };

  // ---- keyboard ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return;
      if (e.key === 'Escape') {
        if (pending) setPending(null);
        else setSelected(null);
      } else if (e.key === 'Enter') finishPending();
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) removeItem(selected);
      else if (selected && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const d = e.shiftKey ? 10 : 1;
        const [da, db] = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] }[e.key] ?? [0, 0];
        setSheet((s) => ({
          ...s,
          items: s.items.map((it) =>
            it.id === selected ? { ...it, points: it.points.map(([a, b]) => [a + da, b + db]), anchors: undefined } : it
          ),
        }));
      } else {
        const t = TOOLS.find(([, , k]) => k.toLowerCase() === e.key.toLowerCase());
        if (t && !e.metaKey && !e.ctrlKey) {
          setTool(t[0]);
          setPending(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- pointer ----
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 1 || e.button === 2) {
      e.preventDefault();
      drag.current = { kind: 'pan', x: e.clientX, y: e.clientY, vb };
      svgRef.current!.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const { p, anchor } = pick(e);
    if (tool === 'select') {
      setSelected(null);
      return;
    }
    if (tool === 'rect' || tool === 'circle' || tool === 'dim') {
      setPending({ shape: tool, points: [p, p], anchors: [anchor, null] });
      drag.current = { kind: 'shape' };
      svgRef.current!.setPointerCapture(e.pointerId);
    } else if (tool === 'poly' || tool === 'line') {
      if (pending && tool === 'poly' && pending.points.length >= 3) {
        // Clicking near the first point closes the loop
        const [fa, fb] = pending.points[0];
        if (Math.hypot(p[0] - fa, p[1] - fb) < vb.w / 120) {
          finishPending();
          return;
        }
      }
      setPending((cur) =>
        cur ? { ...cur, points: [...cur.points, p], anchors: [...cur.anchors, anchor] } : { shape: tool, points: [p], anchors: [anchor] }
      );
    } else if (tool === 'text') {
      const text = window.prompt('Teks catatan:');
      if (text?.trim()) addItem('text', [p], text.trim(), [anchor]);
    }
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    const drawing = tool !== 'select' && d?.kind !== 'pan' && d?.kind !== 'move';
    const picked = drawing ? pick(e) : { p: toView(e, !e.altKey), anchor: null, hit: null };
    const p = picked.p;
    setCursor(p);
    setSnap(picked.hit);
    if (!d) return;
    if (d.kind === 'pan') {
      const svg = svgRef.current!;
      const scale = d.vb.w / svg.getBoundingClientRect().width;
      // preserveAspectRatio meet: the same scale on both axes
      const s = Math.max(scale, d.vb.h / svg.getBoundingClientRect().height);
      setVb({ ...d.vb, x: d.vb.x - (e.clientX - d.x) * s, y: d.vb.y - (e.clientY - d.y) * s });
    } else if (d.kind === 'shape') {
      setPending((cur) => (cur ? { ...cur, points: [cur.points[0], p], anchors: [cur.anchors[0], picked.anchor] } : cur));
    } else if (d.kind === 'move') {
      const da = p[0] - d.start[0];
      const db = p[1] - d.start[1];
      updateItem(d.id, { points: d.orig.map(([a, b]) => [a + da, b + db]), anchors: undefined });
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'shape' && pending) {
      const it: SketchItem = { id: '', name: '', mode, shape: pending.shape, points: pending.points };
      const [q0, q1] = pending.points;
      const ok = pending.shape === 'dim' ? Math.hypot(q1[0] - q0[0], q1[1] - q0[1]) > 0.5 : !!itemPolygon(it);
      if (ok) addItem(pending.shape, pending.points, undefined, pending.anchors);
      setPending(null);
    }
  };

  const startMove = (e: React.PointerEvent, it: SketchItem) => {
    if (tool !== 'select' || e.button !== 0) return;
    e.stopPropagation();
    setSelected(it.id);
    drag.current = { kind: 'move', id: it.id, start: toView(e, !e.altKey), orig: it.points.map(([a, b]) => [a, b]) };
    svgRef.current!.setPointerCapture(e.pointerId);
  };

  // ---- export ----
  const codeOf = (id: string) => {
    const part = partById.get(id);
    return part ? partCode(part) : id;
  };
  const anchorText = (a?: SketchAnchor | null) => (a ? `${codeOf(a.partId)} (${a.kind === 'corner' ? 'sudut' : 'tepi'})` : 'titik bebas');
  /** One plain line per item, the way you'd say it to the builder. */
  const describe = (it: SketchItem): string => {
    if (it.shape === 'dim') {
      const m = dimMeasure(it);
      const want = it.targetMm != null ? `; MAUNYA ${fmt(it.targetMm)} mm` : '';
      return `UKUR ${it.name}: ${fmt(m.value)} mm ${AXIS_NAME[m.axis]}, dari ${anchorText(it.anchors?.[0])} ke ${anchorText(it.anchors?.[1])}${want}`;
    }
    const part = it.targetPartId ? partById.get(it.targetPartId) : undefined;
    const tgt = part ? ` → ${partCode(part)} ${part.label}` : '';
    const what = it.mode === 'cutout' ? 'POTONG' : 'CATATAN';
    const snapped = it.anchors?.filter(Boolean).length
      ? ` (titik nempel ke ${[...new Set(it.anchors.filter(Boolean).map((a) => anchorText(a)))].join(', ')})`
      : '';
    return `${what} ${SHAPE_NAME[it.shape]} "${it.name}"${it.text ? ` "${it.text}"` : ''} ${itemSize(it)}${tgt}${snapped}`;
  };

  const specData = () => {
    const comp = (id?: string, inst?: number) => {
      if (!id) return null;
      const s = shown.find((x) => x.partId === id && x.instance === (inst ?? 0)) ?? shown.find((x) => x.partId === id);
      const part = partById.get(id);
      return { id, code: s?.code ?? (part ? partCode(part) : id), label: part?.label ?? id, instance: inst ?? 0 };
    };
    const data = {
      format: 'aerocad-sketch',
      version: 1,
      plane: { name: config.name, planeType: config.planeType, buildStyle: config.buildStyle ?? 'hybrid' },
      sheet: sheet.name,
      view: {
        ...sheet.view,
        label: viewLabel(sheet.view),
        note: 'Koordinat (a, b) dalam mm di sumbu dunia: a sepanjang view.right, b sepanjang view.up. Dunia: X hidung→ekor, Y atas, Z bentang (kanan pesawat = −Z).',
      },
      region: sheet.region,
      items: sheet.items.map((it) => ({
        name: it.name,
        spec: describe(it),
        mode: it.mode === 'cutout' ? 'cutout (dipotong dari part)' : 'note (catatan/spek)',
        shape: it.shape,
        points: it.points.map(([a, b], i) => {
          const an = it.anchors?.[i];
          return an ? { a, b, snap: { ...comp(an.partId, an.instance), at: an.kind === 'corner' ? 'sudut' : 'tepi' } } : { a, b };
        }),
        size: itemSize(it) || undefined,
        dimension: it.shape === 'dim' ? { ...dimMeasure(it), axisName: AXIS_NAME[dimMeasure(it).axis], targetMm: it.targetMm } : undefined,
        text: it.text,
        target: comp(it.targetPartId, it.targetInstance),
        mapped: it.mode === 'cutout' ? !unmapped.has(it.id) : undefined,
      })),
      components: components.map((s) => ({ id: s.partId, code: s.code, label: s.label, kind: s.kind, bbox: s.bbox.map((v) => +v.toFixed(1)) })),
    };
    return data;
  };
  const exportJSON = () => download(JSON.stringify(specData(), null, 2), `${safeName(sheet.name)}.json`, 'application/json');

  const [copied, setCopied] = useState(false);
  const copyForClaude = async () => {
    const text = [
      `Sketsa "${sheet.name}" — ${config.name} (${config.planeType}), tampilan ${viewLabel(sheet.view)}`,
      ...sheet.items.map((it) => `- ${describe(it)}`),
      '',
      '```json',
      JSON.stringify(specData(), null, 1),
      '```',
    ].join('\n');
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const exportSVG = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const pad = Math.max(a1 - a0, b1 - b0) * 0.05 + 5;
    const w = a1 - a0 + 2 * pad;
    const h = b1 - b0 + 2 * pad;
    clone.setAttribute('viewBox', `${a0 - pad} ${-b1 - pad} ${w} ${h}`);
    // 1:1 in mm when printed
    clone.setAttribute('width', `${w.toFixed(1)}mm`);
    clone.setAttribute('height', `${h.toFixed(1)}mm`);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.removeAttribute('class');
    clone.removeAttribute('style');
    const NS = 'http://www.w3.org/2000/svg';
    const title = document.createElementNS(NS, 'title');
    title.textContent = `${sheet.name} — ${viewLabel(sheet.view)}`;
    clone.insertBefore(title, clone.firstChild);
    // Legend: what each code and drawn item is, so the drawing reads on its own
    const lfs = Math.max(w, h) / 70;
    const legend = document.createElementNS(NS, 'g');
    legend.setAttribute('font-family', 'Inter, sans-serif');
    legend.setAttribute('font-size', lfs.toFixed(2));
    const lines: [string, string][] = [
      [C.label, `${sheet.name} — ${viewLabel(sheet.view)} (mm, 1:1)`],
      ...sheet.items.map((it): [string, string] => [it.shape === 'dim' ? C.dim : it.mode === 'cutout' ? C.cut : C.note, describe(it)]),
      ...components.map((c): [string, string] => [C.code, `${c.code}  ${c.label}`]),
    ];
    lines.forEach(([fill, text], i) => {
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', (a1 + pad + lfs).toFixed(2));
      t.setAttribute('y', (-b1 - pad + lfs * 1.4 * (i + 1)).toFixed(2));
      t.setAttribute('fill', fill);
      t.textContent = text;
      legend.appendChild(t);
    });
    clone.appendChild(legend);
    // Widen the sheet for the legend column
    const lw = lfs * 34;
    clone.setAttribute('viewBox', `${a0 - pad} ${-b1 - pad} ${w + lw} ${Math.max(h, lfs * 1.4 * (lines.length + 1))}`);
    clone.setAttribute('width', `${(w + lw).toFixed(1)}mm`);
    clone.setAttribute('height', `${Math.max(h, lfs * 1.4 * (lines.length + 1)).toFixed(1)}mm`);
    // The on-screen background and grid only cover the current zoom; give the sheet its own background
    clone.querySelectorAll('[data-screen-only]').forEach((el) => el.remove());
    const [vx, vy, vw, vh] = clone.getAttribute('viewBox')!.split(' ').map(Number);
    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('x', `${vx}`);
    bg.setAttribute('y', `${vy}`);
    bg.setAttribute('width', `${vw}`);
    bg.setAttribute('height', `${vh}`);
    bg.setAttribute('fill', C.bg);
    clone.insertBefore(bg, title.nextSibling);
    download(new XMLSerializer().serializeToString(clone), `${safeName(sheet.name)}.svg`, 'image/svg+xml');
  };

  // ---- render helpers ----
  const fs = vb.w / 75; // label size, constant on screen
  const grid = useMemo(() => {
    const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500];
    const step = steps.find((s) => vb.w / s <= 90) ?? 1000;
    const lines: React.ReactNode[] = [];
    const x0 = Math.floor(vb.x / step) * step;
    const y0 = Math.floor(vb.y / step) * step;
    for (let x = x0; x <= vb.x + vb.w; x += step) {
      const major = Math.round(x / step) % 5 === 0;
      lines.push(<line key={`x${x}`} x1={x} y1={vb.y} x2={x} y2={vb.y + vb.h} stroke={major ? C.gridMajor : C.grid} vectorEffect="non-scaling-stroke" />);
    }
    for (let y = y0; y <= vb.y + vb.h; y += step) {
      const major = Math.round(y / step) % 5 === 0;
      lines.push(<line key={`y${y}`} x1={vb.x} y1={y} x2={vb.x + vb.w} y2={y} stroke={major ? C.gridMajor : C.grid} vectorEffect="non-scaling-stroke" />);
    }
    return { lines, step };
  }, [vb]);

  const selItem = sheet.items.find((it) => it.id === selected) ?? null;
  const highlight = new Set<string>();
  if (hover) highlight.add(hover);
  if (selItem?.targetPartId) highlight.add(`${selItem.targetPartId}#${selItem.targetInstance ?? 0}`);

  // One label per code and place (mirrored copies overlap in side/top views)
  const labels = useMemo(() => {
    const out: { key: string; code: string; label: string; at: Vec2; facing: boolean; big: boolean }[] = [];
    const ra0 = Math.max(a0, vb.x);
    const ra1 = Math.min(a1, vb.x + vb.w);
    const rb0 = Math.max(b0, -(vb.y + vb.h));
    const rb1 = Math.min(b1, -vb.y);
    // Nearest first, so a label hidden behind another part's gives way
    for (const s of [...shown].reverse()) {
      const [c0, d0, c1, d1] = s.bbox;
      const x0 = Math.max(c0, ra0);
      const x1 = Math.min(c1, ra1);
      const y0 = Math.max(d0, rb0);
      const y1 = Math.min(d1, rb1);
      if (x1 < x0 || y1 < y0) continue;
      const facing = s.facing >= CUTOUT_MIN_FACING;
      const at: Vec2 = facing ? [(x0 + x1) / 2, (y0 + y1) / 2] : [(x0 + x1) / 2, y1];
      if (out.some((o) => Math.abs(o.at[0] - at[0]) < fs * 2.2 && Math.abs(o.at[1] - at[1]) < fs * 1.2)) continue;
      const label = s.label.length > 38 ? s.label.slice(0, 36) + '…' : s.label;
      const lw = label.length * fs * 0.4; // ~glyph width at 0.7 fs
      const roomy = facing && x1 - x0 > lw && y1 - y0 > fs * 3;
      const big =
        roomy && !out.some((o) => o.big && Math.abs(o.at[0] - at[0]) < (lw + o.label.length * fs * 0.4) / 2 && Math.abs(o.at[1] - at[1]) < fs * 2.4);
      out.push({ key: s.key, code: s.code, label, at, facing, big });
    }
    return out;
  }, [shown, vb, a0, a1, b0, b1, fs]);

  const drawItem = (it: SketchItem, isPending = false) => {
    const isSel = it.id === selected && !isPending;
    const col = it.mode === 'cutout' ? C.cut : C.note;
    const sw = isSel ? 2.5 : 1.6;
    const poly = itemPolygon(it);
    const common = {
      vectorEffect: 'non-scaling-stroke' as const,
      onPointerDown: isPending ? undefined : (e: React.PointerEvent) => startMove(e, it),
      style: { cursor: tool === 'select' ? 'move' : undefined },
    };
    let shape: React.ReactNode = null;
    if (it.shape === 'dim') return drawDim(it, isPending, isSel);
    if (it.shape === 'text') {
      const [a, b] = it.points[0] ?? [0, 0];
      shape = (
        <text x={a} y={-b} fontSize={fs * 1.15} fill={col} fontFamily="Inter, sans-serif" {...common} stroke={isSel ? C.sel : 'none'} strokeWidth={isSel ? 0.4 : 0}>
          {it.text}
        </text>
      );
    } else if (it.shape === 'line' || (isPending && it.shape === 'poly')) {
      const pts = it.points.map((p) => toSvg(p).join(',')).join(' ');
      shape = (
        <g {...common}>
          <polyline points={pts} fill="none" stroke="transparent" strokeWidth={10} vectorEffect="non-scaling-stroke" />
          <polyline points={pts} fill="none" stroke={isSel ? C.sel : col} strokeWidth={sw} strokeDasharray={it.mode === 'note' ? '6 4' : undefined} vectorEffect="non-scaling-stroke" />
        </g>
      );
    } else if (poly) {
      shape = (
        <path
          d={pathOf([poly])}
          fill={it.mode === 'cutout' ? col : 'transparent'}
          fillOpacity={it.mode === 'cutout' ? 0.28 : 1}
          stroke={isSel ? C.sel : col}
          strokeWidth={sw}
          strokeDasharray={it.mode === 'note' ? '6 4' : undefined}
          pointerEvents="all"
          {...common}
        />
      );
    }
    const [la, lb] = anchorOf(it);
    return (
      <g key={isPending ? 'pending' : it.id}>
        {shape}
        {!isPending && it.shape !== 'text' && (
          <text x={la} y={-lb} fontSize={fs * 0.85} fill={unmapped.has(it.id) ? C.warn : col} textAnchor="middle" dominantBaseline="middle" fontFamily="Inter, sans-serif" pointerEvents="none" stroke={C.bg} strokeWidth={fs * 0.25} paintOrder="stroke">
            {it.name}
            {unmapped.has(it.id) ? ' ⚠' : ''}
          </text>
        )}
      </g>
    );
  };

  /** Linear dimension: extension line(s), the dimension line with ticks, and the value. */
  function drawDim(it: SketchItem, isPending: boolean, isSel: boolean) {
    const [p, q] = it.points;
    if (!p || !q) return null;
    const m = dimMeasure(it);
    // Dimension line ends: horizontal/vertical dims run level with the first point
    const e0: Vec2 = p;
    const e1: Vec2 = m.axis === 'h' ? [q[0], p[1]] : m.axis === 'v' ? [p[0], q[1]] : q;
    const col = isSel ? C.sel : C.dim;
    const dx = e1[0] - e0[0];
    const dy = e1[1] - e0[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const tk = fs * 0.45;
    const tick = (c: Vec2, k: number) => (
      <line
        key={k}
        x1={c[0] - (nx + dx / len) * tk}
        y1={-(c[1] - (ny + dy / len) * tk)}
        x2={c[0] + (nx + dx / len) * tk}
        y2={-(c[1] + (ny + dy / len) * tk)}
        stroke={col}
        strokeWidth={1.6}
        vectorEffect="non-scaling-stroke"
      />
    );
    const mid: Vec2 = [(e0[0] + e1[0]) / 2 + nx * fs * 0.7, (e0[1] + e1[1]) / 2 + ny * fs * 0.7];
    const label = `${fmt(m.value)}${it.targetMm != null ? ` → ${fmt(it.targetMm)}` : ''}`;
    const angle = m.axis === 'v' ? -90 : m.axis === 'a' ? (-Math.atan2(dy, dx) * 180) / Math.PI : 0;
    const upright = angle > 90 || angle < -90 ? angle + 180 : angle;
    return (
      <g
        key={isPending ? 'pending' : it.id}
        onPointerDown={isPending ? undefined : (e) => startMove(e, it)}
        style={{ cursor: tool === 'select' ? 'move' : undefined }}
      >
        <line x1={e0[0]} y1={-e0[1]} x2={e1[0]} y2={-e1[1]} stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke" />
        {(e1[0] !== q[0] || e1[1] !== q[1]) && (
          <line x1={q[0]} y1={-q[1]} x2={e1[0]} y2={-e1[1]} stroke={col} strokeOpacity={0.6} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        )}
        <line x1={e0[0]} y1={-e0[1]} x2={e1[0]} y2={-e1[1]} stroke={col} strokeWidth={isSel ? 2 : 1.3} vectorEffect="non-scaling-stroke" />
        {tick(e0, 0)}
        {tick(e1, 1)}
        <text
          x={mid[0]}
          y={-mid[1]}
          fontSize={fs * 0.95}
          fill={it.targetMm != null ? C.snap : col}
          fontWeight={600}
          textAnchor="middle"
          dominantBaseline="middle"
          fontFamily="Inter, sans-serif"
          stroke={C.bg}
          strokeWidth={fs * 0.25}
          paintOrder="stroke"
          transform={upright ? `rotate(${upright} ${mid[0]} ${-mid[1]})` : undefined}
        >
          {label}
        </text>
      </g>
    );
  }

  const pendingItem: SketchItem | null = pending
    ? {
        id: 'pending',
        name: '',
        mode: NOTE_ONLY.includes(pending.shape) ? 'note' : mode,
        shape: pending.shape,
        points: (pending.shape === 'poly' || pending.shape === 'line') && cursor ? [...pending.points, cursor] : pending.points,
      }
    : null;

  const hoverPart = hover ? shown.find((s) => s.key === hover) : undefined;
  const status = [
    cursor ? `a ${fmt(cursor[0])}  b ${fmt(cursor[1])} mm` : '',
    `grid ${grid.step} mm`,
    pendingItem ? itemSize(pendingItem) : selItem ? `${selItem.name}: ${itemSize(selItem)}` : '',
    snap ? `nempel: ${anchorText(snap.anchor)} · ${partById.get(snap.anchor.partId)?.label ?? ''}` : hoverPart ? `${hoverPart.code} · ${hoverPart.label}` : '',
    tool === 'poly' || tool === 'line' ? 'klik titik · Enter/klik dobel selesai · Esc batal' : '',
    tool === 'dim' ? 'seret dari titik ke titik (nempel ke sudut/tepi part) · Alt: lepas' : '',
  ]
    .filter(Boolean)
    .join('   •   ');

  const close = () => {
    if (dirty && !window.confirm('Tutup tanpa menyimpan perubahan sketsa ini?')) return;
    closeSketch();
  };

  return (
    <div className="sketch-editor">
      <div className="sketch-topbar">
        <input className="cad-input" style={{ width: 220 }} value={sheet.name} onChange={(e) => setSheet({ ...sheet, name: e.target.value })} />
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          {viewLabel(sheet.view)} · {fmt(a1 - a0)} × {fmt(b1 - b0)} mm
        </span>
        <div className="hud-divider" />
        {TOOLS.map(([t, label, key]) => (
          <button
            key={t}
            className={`seg-btn ${tool === t ? 'active' : ''}`}
            onClick={() => {
              setTool(t);
              setPending(null);
            }}
            title={`${label} (${key})`}
          >
            {label}
          </button>
        ))}
        <div className="hud-divider" />
        <button className={`seg-btn ${mode === 'cutout' ? 'active' : ''}`} onClick={() => setMode('cutout')} title="Bentuk baru dipotong dari part target (3D, template, berat)">
          ✂ Potong
        </button>
        <button className={`seg-btn ${mode === 'note' ? 'active' : ''}`} onClick={() => setMode('note')} title="Bentuk baru hanya catatan/spek (diekspor)">
          📝 Catatan
        </button>
        <div style={{ flex: 1 }} />
        <button className="btn btn-sm" onClick={copyForClaude} title="Salin spesifikasi (teks + JSON) ke clipboard, tinggal tempel di chat Claude">
          {copied ? '✓ Tersalin' : '📋 Salin untuk Claude'}
        </button>
        <button className="btn btn-sm" onClick={exportSVG} title="Gambar 1:1 (mm) dengan nama komponen">
          Export SVG
        </button>
        <button className="btn btn-sm" onClick={exportJSON} title="Spesifikasi lengkap (komponen, koordinat, ukuran) untuk dikirim ke Claude">
          Export JSON
        </button>
        {saved && (
          <button
            className="btn btn-sm"
            onClick={() => window.confirm(`Hapus sketsa "${saved.name}"? Potongan dari sketsa ini ikut hilang.`) && deleteSketch(saved.id)}
          >
            Hapus
          </button>
        )}
        <button className="btn btn-sm" onClick={close}>
          Tutup
        </button>
        <button className="btn btn-sm btn-primary" onClick={() => saveSketch(sheet)} disabled={!dirty && !!saved}>
          Simpan
        </button>
      </div>

      <div className="sketch-body">
        <div className="sketch-canvas">
          <svg
            ref={svgRef}
            viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
            preserveAspectRatio="xMidYMid meet"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => setCursor(null)}
            onDoubleClick={() => finishPending()}
            onContextMenu={(e) => e.preventDefault()}
            style={{ cursor: tool === 'select' ? 'default' : 'crosshair', background: C.bg }}
          >
            <rect data-screen-only x={vb.x - vb.w} y={vb.y - vb.h} width={vb.w * 3} height={vb.h * 3} fill={C.bg} />
            <g data-screen-only>{grid.lines}</g>
            <rect
              x={a0}
              y={-b1}
              width={a1 - a0}
              height={b1 - b0}
              fill="none"
              stroke={C.region}
              strokeOpacity={0.6}
              strokeDasharray="8 5"
              vectorEffect="non-scaling-stroke"
            />
            {/* Parts */}
            <g>
              {shown.map((s) => {
                const facing = s.facing >= CUTOUT_MIN_FACING;
                const hl = highlight.has(s.key);
                return (
                  <path
                    key={s.key}
                    d={pathOf([s.outline, ...s.holes])}
                    fillRule="evenodd"
                    fill={hl ? C.cut : facing ? C.face : C.edge}
                    fillOpacity={hl ? 0.22 : facing ? 0.1 : 0.12}
                    stroke={hl ? C.cut : facing ? C.faceStroke : C.edge}
                    strokeOpacity={hl ? 1 : facing ? 0.85 : 0.7}
                    strokeWidth={hl ? 2 : 1}
                    vectorEffect="non-scaling-stroke"
                    onPointerEnter={() => setHover(s.key)}
                    onPointerLeave={() => setHover((h) => (h === s.key ? null : h))}
                  />
                );
              })}
            </g>
            {/* Component names */}
            <g pointerEvents="none" fontFamily="Inter, sans-serif">
              {labels.map((l) => (
                <g key={l.key}>
                  <text
                    x={l.at[0]}
                    y={-l.at[1]}
                    fontSize={l.facing ? fs : fs * 0.75}
                    fill={C.code}
                    fontWeight={600}
                    textAnchor="middle"
                    dominantBaseline={l.facing ? 'middle' : 'auto'}
                    stroke={C.bg}
                    strokeWidth={fs * 0.22}
                    paintOrder="stroke"
                    dy={l.facing ? 0 : -fs * 0.3}
                  >
                    {l.code}
                  </text>
                  {l.big && (
                    <text
                      x={l.at[0]}
                      y={-l.at[1] + fs * 1.1}
                      fontSize={fs * 0.7}
                      fill={C.label}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      stroke={C.bg}
                      strokeWidth={fs * 0.2}
                      paintOrder="stroke"
                    >
                      {l.label}
                    </text>
                  )}
                </g>
              ))}
            </g>
            {/* Drawn items */}
            <g>
              {sheet.items.map((it) => drawItem(it))}
              {pendingItem && drawItem(pendingItem, true)}
            </g>
            {/* Snap marker: square on a corner, cross on an edge */}
            {snap && tool !== 'select' && (
              <g pointerEvents="none">
                {snap.anchor.kind === 'corner' ? (
                  <rect
                    x={snap.point[0] - fs * 0.35}
                    y={-snap.point[1] - fs * 0.35}
                    width={fs * 0.7}
                    height={fs * 0.7}
                    fill="none"
                    stroke={C.snap}
                    strokeWidth={1.8}
                    vectorEffect="non-scaling-stroke"
                  />
                ) : (
                  <path
                    d={`M${snap.point[0] - fs * 0.3} ${-snap.point[1] - fs * 0.3}L${snap.point[0] + fs * 0.3} ${-snap.point[1] + fs * 0.3}M${snap.point[0] - fs * 0.3} ${-snap.point[1] + fs * 0.3}L${snap.point[0] + fs * 0.3} ${-snap.point[1] - fs * 0.3}`}
                    stroke={C.snap}
                    strokeWidth={1.8}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <text
                  x={snap.point[0] + fs * 0.6}
                  y={-snap.point[1] - fs * 0.6}
                  fontSize={fs * 0.75}
                  fill={C.snap}
                  fontFamily="Inter, sans-serif"
                  stroke={C.bg}
                  strokeWidth={fs * 0.2}
                  paintOrder="stroke"
                >
                  {codeOf(snap.anchor.partId)} {snap.anchor.kind === 'corner' ? 'sudut' : 'tepi'}
                </text>
              </g>
            )}
          </svg>
          <div className="sketch-status">{status || 'Scroll: zoom · klik kanan/tengah + seret: geser · Alt: tanpa snap'}</div>
        </div>

        <div className="sketch-side">
          <h4>Item ({sheet.items.length})</h4>
          {sheet.items.length === 0 && (
            <div style={{ color: 'var(--text-muted)' }}>
              Pilih alat di atas lalu gambar di kanvas. Mode <strong>Potong</strong> langsung melubangi part target; <strong>Catatan</strong> hanya
              spek (diekspor).
            </div>
          )}
          {sheet.items.map((it) => {
            const cands = targetCandidates(it.mode);
            const tgtKey = it.targetPartId ? `${it.targetPartId}#${it.targetInstance ?? 0}` : '';
            return (
              <div key={it.id} className={`sketch-item ${it.id === selected ? 'selected' : ''}`} onClick={() => setSelected(it.id)}>
                <div className="sketch-item-row">
                  <input className="cad-input" value={it.name} onChange={(e) => updateItem(it.id, { name: e.target.value })} />
                  <button className="btn btn-sm btn-icon-only" onClick={() => removeItem(it.id)} title="Hapus item">
                    ✕
                  </button>
                </div>
                <div className="sketch-item-row">
                  <select
                    className="cad-select"
                    value={it.mode}
                    disabled={NOTE_ONLY.includes(it.shape)}
                    onChange={(e) => updateItem(it.id, { mode: e.target.value as SketchItem['mode'] })}
                  >
                    <option value="cutout">✂ Potong</option>
                    <option value="note">📝 Catatan</option>
                  </select>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    {itemSize(it)}
                  </span>
                </div>
                {it.shape !== 'dim' && (
                <div className="sketch-item-row">
                  <select
                    className="cad-select"
                    value={tgtKey}
                    onChange={(e) => {
                      const [id, inst] = e.target.value.split('#');
                      updateItem(it.id, id ? { targetPartId: id, targetInstance: Number(inst) || 0 } : { targetPartId: undefined, targetInstance: undefined });
                    }}
                  >
                    <option value="">— tanpa komponen —</option>
                    {tgtKey && !cands.some((c) => c.key === tgtKey) && <option value={tgtKey}>{it.targetPartId}</option>}
                    {cands.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.code} · {c.label}
                        {partById.get(c.partId)!.instances.length > 1 ? ` (salinan ${c.instance + 1})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                )}
                {it.shape === 'dim' && (
                  <>
                    <div className="sketch-item-row">
                      <span style={{ color: 'var(--text-muted)', fontSize: 11, whiteSpace: 'nowrap' }}>Maunya (mm)</span>
                      <input
                        className="cad-input"
                        type="number"
                        step="0.5"
                        placeholder={fmt(dimMeasure(it).value)}
                        value={it.targetMm ?? ''}
                        onChange={(e) => updateItem(it.id, { targetMm: e.target.value === '' ? undefined : Number(e.target.value) })}
                      />
                    </div>
                    <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                      dari {anchorText(it.anchors?.[0])} ke {anchorText(it.anchors?.[1])}
                    </div>
                  </>
                )}
                {it.shape === 'text' && (
                  <div className="sketch-item-row">
                    <input className="cad-input" value={it.text ?? ''} onChange={(e) => updateItem(it.id, { text: e.target.value })} />
                  </div>
                )}
                {it.mode === 'cutout' && unmapped.has(it.id) && (
                  <div style={{ color: 'var(--warn)', fontSize: 11 }}>
                    ⚠ Tidak dipotong: pilih komponen yang menghadap tampilan ini (bukan yang terlihat dari samping/tepi).
                  </div>
                )}
                {it.mode === 'cutout' && !unmapped.has(it.id) && it.targetPartId && (partById.get(it.targetPartId)?.instances.length ?? 1) > 1 && (
                  <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>Berlaku untuk semua salinan part ini.</div>
                )}
              </div>
            );
          })}

          <h4>Komponen di area ({components.length})</h4>
          <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>
            {selItem ? 'Klik komponen untuk jadi target item terpilih.' : 'Arahkan kursor untuk menyorot di gambar.'}
          </div>
          <div>
            {components.map((c) => (
              <div
                key={c.partId}
                className={`sketch-comp ${hover?.startsWith(c.partId + '#') ? 'hover' : ''}`}
                onPointerEnter={() => setHover(c.key)}
                onPointerLeave={() => setHover(null)}
                onClick={() => selItem && updateItem(selItem.id, { targetPartId: c.partId, targetInstance: c.instance })}
                style={{ cursor: selItem ? 'pointer' : 'default', opacity: c.facing >= CUTOUT_MIN_FACING ? 1 : 0.6 }}
                title={c.facing >= CUTOUT_MIN_FACING ? 'Menghadap tampilan: bisa dipotong' : 'Terlihat dari tepi: hanya untuk catatan'}
              >
                <span className="code">{c.code}</span>
                <span>{c.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
