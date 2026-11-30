import * as THREE from 'three';

/**
 * Procedural display-only parts (propeller, spinner, canopy).
 * Axes follow the aircraft scene: nose at -X, up +Y, span along Z. Units: mm.
 */

/** Build an indexed tube from rings of equal point count, with optional fan caps at both ends. */
function loftRings(rings: THREE.Vector3[][], closed: boolean, capStart: boolean, capEnd: boolean): THREE.BufferGeometry {
  const K = rings[0].length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (const ring of rings) for (const p of ring) pos.push(p.x, p.y, p.z);
  const segs = closed ? K : K - 1;
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < segs; k++) {
      const kn = (k + 1) % K;
      const a = i * K + k;
      const b = i * K + kn;
      const c = (i + 1) * K + kn;
      const d = (i + 1) * K + k;
      idx.push(a, b, c, a, c, d);
    }
  }
  const addCap = (ring: THREE.Vector3[], base: number, flip: boolean) => {
    const center = ring.reduce((acc, p) => acc.add(p), new THREE.Vector3()).multiplyScalar(1 / ring.length);
    const ci = pos.length / 3;
    pos.push(center.x, center.y, center.z);
    for (let k = 0; k < segs; k++) {
      const a = base + k;
      const b = base + ((k + 1) % K);
      if (flip) idx.push(ci, b, a);
      else idx.push(ci, a, b);
    }
  };
  if (capStart) addCap(rings[0], 0, true);
  if (capEnd) addCap(rings[rings.length - 1], (rings.length - 1) * K, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Two-blade propeller lying in the YZ plane (spins about X).
 * Blades taper with a rounded tip and carry a real pitch twist: angle = atan(P / 2πr).
 */
export function buildPropellerGeometry(diaMm: number, hubRadiusMm: number): THREE.BufferGeometry {
  const R = diaMm / 2;
  const r0 = Math.min(hubRadiusMm, R * 0.4);
  const pitch = diaMm * 0.55;
  const cMax = Math.max(10, diaMm * 0.115);
  const M = 18; // spanwise stations
  const K = 14; // section points

  const blade = (sign: 1 | -1): THREE.BufferGeometry => {
    const rings: THREE.Vector3[][] = [];
    for (let i = 0; i <= M; i++) {
      const t = i / M;
      const r = r0 + (R - r0) * t;
      let chord = cMax * (0.62 + 1.1 * t - 1.3 * t * t);
      if (t > 0.82) chord *= Math.sqrt(Math.max(0, 1 - ((t - 0.82) / 0.18) ** 2));
      chord = Math.max(chord, 0.6);
      const thick = Math.max(0.5, chord * 0.14 * (1 - 0.55 * t));
      const theta = Math.atan(pitch / (2 * Math.PI * Math.max(r, 1)));
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      // Slight forward sweep of the leading edge toward the tip
      const sweep = -chord * 0.12 * t;
      const ring: THREE.Vector3[] = [];
      for (let k = 0; k < K; k++) {
        const a = (k / K) * Math.PI * 2;
        const u = Math.cos(a) * chord * 0.5 + sweep; // chordwise
        const v = Math.sin(a) * thick * 0.5; // thickness (thin lens section)
        // Rotate section by the local pitch angle (chord along Z, thickness along X)
        const z = u * cosT - v * sinT;
        const x = u * sinT + v * cosT;
        ring.push(new THREE.Vector3(x, sign * r, sign * z));
      }
      rings.push(ring);
    }
    return loftRings(rings, true, true, true);
  };

  const a = blade(1);
  const b = blade(-1);
  const merged = mergeIndexed([a, b]);
  a.dispose();
  b.dispose();
  return merged;
}

/** Bullet / ogive spinner pointing toward -X, base at x = 0. */
export function buildSpinnerGeometry(radiusMm: number): THREE.BufferGeometry {
  const L = radiusMm * 1.7;
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, 0)];
  const N = 20;
  for (let i = 0; i <= N; i++) {
    const y = (i / N) * L;
    const r = radiusMm * Math.pow(Math.max(0, 1 - (y / L) ** 2), 0.62);
    pts.push(new THREE.Vector2(Math.max(r, i === N ? 0 : 0.01), y));
  }
  const geo = new THREE.LatheGeometry(pts, 32);
  geo.rotateZ(Math.PI / 2); // +Y axis -> -X
  geo.computeVertexNormals();
  return geo;
}

export interface CanopyStation {
  x: number;
  yBase: number;
  halfW: number;
  h: number;
}

/** Canopy shell: half-elliptic sections lofted along X. `sample(t)` gives each station for t ∈ [0, 1]. */
export function buildCanopyGeometry(sample: (t: number) => CanopyStation, stations = 28): THREE.BufferGeometry {
  const K = 22;
  const rings: THREE.Vector3[][] = [];
  for (let i = 0; i <= stations; i++) {
    const s = sample(i / stations);
    const ring: THREE.Vector3[] = [];
    for (let k = 0; k < K; k++) {
      const a = (k / (K - 1)) * Math.PI; // 0..π: starboard -> top -> port
      ring.push(new THREE.Vector3(s.x, s.yBase + Math.sin(a) * s.h, Math.cos(a) * s.halfW));
    }
    rings.push(ring);
  }
  return loftRings(rings, false, true, true);
}

function mergeIndexed(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  for (const g of geos) {
    const base = pos.length / 3;
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nrm.push(n.getX(i), n.getY(i), n.getZ(i));
    }
    const gi = g.getIndex();
    if (gi) for (let i = 0; i < gi.count; i++) idx.push(base + gi.getX(i));
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  out.setIndex(idx);
  return out;
}
