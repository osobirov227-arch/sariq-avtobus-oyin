// World: terrain heightmap, road network, buildings, vegetation, colliders, zones.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as TEX from './textures.js';

// ---------------------------------------------------------------- constants
export const ROADS = [-240, -120, 0, 120, 240];
export const ROAD_W = 10;          // town road width (2 lanes)
export const LANE = 2.6;           // lane centre offset from road centre
export const WALK = 3.2;           // sidewalk width
export const EDGE = ROAD_W / 2 + WALK; // road centre -> block interior
const MTN_W = 9;                   // mountain road width
const HS = 3200, HR = 4, HN = HS / HR + 1; // heightmap size / resolution

// ---------------------------------------------------------------- utilities
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// 2D simplex noise
const perm = new Uint8Array(512);
(() => { const p = [...Array(256).keys()]; let s = 1337; for (let i = 255; i > 0; i--) { s = (s * 16807) % 2147483647; const j = s % (i + 1); [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) perm[i] = p[i & 255]; })();
const G2D = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
const F2 = 0.5 * (Math.sqrt(3) - 1), G2 = (3 - Math.sqrt(3)) / 6;
function simplex(xin, yin) {
  const s = (xin + yin) * F2, i = Math.floor(xin + s), j = Math.floor(yin + s), t = (i + j) * G2;
  const x0 = xin - (i - t), y0 = yin - (j - t);
  const i1 = x0 > y0 ? 1 : 0, j1 = 1 - i1;
  const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
  const ii = i & 255, jj = j & 255; let n = 0, tt, g;
  tt = 0.5 - x0 * x0 - y0 * y0; if (tt > 0) { g = G2D[perm[ii + perm[jj]] & 7]; tt *= tt; n += tt * tt * (g[0] * x0 + g[1] * y0); }
  tt = 0.5 - x1 * x1 - y1 * y1; if (tt > 0) { g = G2D[perm[ii + i1 + perm[jj + j1]] & 7]; tt *= tt; n += tt * tt * (g[0] * x1 + g[1] * y1); }
  tt = 0.5 - x2 * x2 - y2 * y2; if (tt > 0) { g = G2D[perm[ii + 1 + perm[jj + 1]] & 7]; tt *= tt; n += tt * tt * (g[0] * x2 + g[1] * y2); }
  return 70 * n;
}
export function fbm(x, y, oct = 4) { let a = 1, f = 1, s = 0, n = 0; for (let i = 0; i < oct; i++) { s += a * simplex(x * f, y * f); n += a; a *= 0.5; f *= 2.03; } return s / n; }

// geometry helpers ---------------------------------------------------------
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
function xf(geo, x, y, z, rx = 0, ry = 0, rz = 0, parent = null) {
  _e.set(rx, ry, rz); _q.setFromEuler(_e); _m.compose(_p.set(x, y, z), _q, _s);
  if (parent) _m.premultiply(parent);
  geo.applyMatrix4(_m); return geo;
}
function scaleUV(geo, su, sv) { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv); return geo; }
// Box with base at y=0 and UVs scaled to world size / ts metres.
function box(w, h, d, ts = 0) {
  const g = new THREE.BoxGeometry(w, h, d); g.translate(0, h / 2, 0);
  if (ts) {
    const uv = g.attributes.uv; const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * dims[f][0] / ts, uv.getY(i) * dims[f][1] / ts); }
  }
  return g;
}
function cyl(rt, rb, h, seg = 10) { const g = new THREE.CylinderGeometry(rt, rb, h, seg); g.translate(0, h / 2, 0); return g; }

class Batch {
  constructor() { this.lists = {}; }
  add(key, geo, color = '#ffffff') {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    const n = g.attributes.position.count, arr = new Float32Array(n * 3), c = new THREE.Color(color);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    (this.lists[key] ||= []).push(g);
  }
  build(group, materials, shadows = true) {
    for (const [key, list] of Object.entries(this.lists)) {
      for (let i = 0; i < list.length; i += 4000) {
        const merged = mergeGeometries(list.slice(i, i + 4000), false);
        const mesh = new THREE.Mesh(merged, materials[key]);
        mesh.castShadow = shadows && key !== 'flat'; mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false; mesh.updateMatrix();
        group.add(mesh);
      }
      list.forEach((g) => g.dispose());
    }
    this.lists = {};
  }
}

// ---------------------------------------------------------------- World
export class World {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group(); scene.add(this.group);
    this.colliders = []; this.grid = new Map();
    this.zones = {}; this.houses = []; this.trees = []; this.blockRings = [];
    this.animated = [];
    this.H = new Float32Array(HN * HN);
    this.core = new Uint8Array(HN * HN);
    this.roadDist = new Float32Array(HN * HN).fill(1e9);
    this.makeMaterials();
    this.buildMountainRoadCurve();
    this.buildHeightmap();
    this.buildTerrain();
    this.buildTownRoads();
    this.batch = new Batch();
    this.buildBlocks();
    this.buildMountainDecor();
    this.batch.build(this.group, this.mats);
    this.buildVegetation();
    this.buildStreetLamps();
    this.buildDistantMountains();
    this.buildGraph();
    // winter: one shared uniform whitens every up-facing surface (0 = no snow, 1 = full cover)
    this.snowU = { value: 0 };
    const M = this.mats;
    for (const [mat, k] of [[this.terrain.material, 1], [M.roof, 1], [M.plain, 0.75], [M.flat, 0.7], [M.wood, 0.6], [M.siding, 0.8], [M.brick, 0.8],
      [M.metal, 0.6], [this.foliageMat, 0.8], [this.rockMat, 0.9], [this.fieldMat, 0.95], [this.walkMat, 0.75], [this.roadMat, 0.3], [this.asphaltMat, 0.3]]) if (mat) addSnow(mat, this.snowU, k);
  }

  // ------------------------------------------------------------ materials
  makeMaterials() {
    const std = (o) => new THREE.MeshStandardMaterial(o);
    const sid = TEX.get('siding'), roof = TEX.get('roof'), brick = TEX.get('brick'), wood = TEX.get('wood');
    this.glassMat = std({ map: TEX.get('window'), roughness: 0.15, metalness: 0.3, emissive: 0xffd89a, emissiveMap: TEX.get('windowLit'), emissiveIntensity: 0, vertexColors: true });
    this.lampMat = std({ color: 0xfff4d6, emissive: 0xffe2a8, emissiveIntensity: 0 });
    this.mats = {
      siding: std({ map: sid, vertexColors: true, roughness: 0.85 }),
      roof: std({ map: roof, vertexColors: true, roughness: 0.9 }),
      brick: std({ map: brick, vertexColors: true, roughness: 0.92 }),
      wood: std({ map: wood, vertexColors: true, roughness: 0.8 }),
      plain: std({ vertexColors: true, roughness: 0.75 }),
      metal: std({ vertexColors: true, roughness: 0.35, metalness: 0.7 }),
      flat: std({ vertexColors: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      glass: this.glassMat,
      lamp: this.lampMat,
    };
    this.roadMat = std({ map: TEX.get('road'), roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this.asphaltMat = std({ map: TEX.get('asphalt'), roughness: 0.93, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this.walkMat = std({ map: TEX.get('sidewalk'), roughness: 0.9 });
    this.waterMat = std({ color: 0x2b6a80, map: TEX.get('water'), roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.9 });
    this.wetMats = [this.roadMat, this.asphaltMat, this.walkMat];
  }

  // ------------------------------------------------------------ mountain road
  buildMountainRoadCurve() {
    const P = [[0, -240], [0, -320], [-30, -420], [-110, -500], [-160, -600], [-90, -690], [40, -720], [150, -780], [170, -880], [80, -950], [-40, -980], [-150, -1030], [-190, -1130], [-110, -1210], [30, -1240], [150, -1290], [210, -1370]];
    const curve = new THREE.CatmullRomCurve3(P.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const L = curve.getLength(), N = Math.ceil(L / 2);
    const pts = curve.getSpacedPoints(N), tans = [];
    for (let i = 0; i <= N; i++) tans.push(curve.getTangentAt(i / N).setY(0).normalize());
    // height profile: flat in town, ~7.5% climb, plateau at lake, final summit plateau
    let lakeI = 0, best = 1e9;
    pts.forEach((p, i) => { const d = Math.hypot(p.x + 40, p.z + 980); if (d < best) { best = d; lakeI = i; } });
    const ds = L / N, sLake = lakeI * ds, a = sLake - 50, b = sLake + 50, G = 0.075;
    const prof = (s) => {
      if (s < 110) return 0;
      if (s < a) return (s - 110) * G;
      const hA = (a - 110) * G;
      if (s < b) return hA;
      return hA + (Math.min(s, L - 70) - b) * G;
    };
    const raw = pts.map((_, i) => prof(i * ds));
    const h = raw.map((_, i) => { let s = 0, n = 0; for (let k = -12; k <= 12; k++) { const j = clamp(i + k, 0, N); s += raw[j]; n++; } return s / n; });
    pts.forEach((p, i) => { p.y = h[i]; });
    this.mtn = { curve, pts, tans, L, N, ds, lakeI, h };
  }
  mtnRight(i) { const t = this.mtn.tans[i]; return new THREE.Vector3(-t.z, 0, t.x); }

  // ------------------------------------------------------------ heightmap
  natural(x, z) {
    const r = Math.max(Math.abs(x), Math.abs(z));
    const out = smooth(300, 470, r);
    if (out <= 0) return 0;
    let h = fbm(x / 350, z / 350, 4) * 22 + fbm(x / 90, z / 90, 3) * 4 + 7;
    const north = smooth(-330, -1150, z);
    if (north > 0) {
      const ridge = 1 - Math.abs(fbm(x / 260, z / 260, 4));
      h += north * (80 + ridge * ridge * 240 + fbm(x / 500 + 5, z / 500, 3) * 90);
    }
    return h * out;
  }

  buildHeightmap() {
    const { H, core, roadDist } = this;
    const near = new Float32Array(HN * HN).fill(1e9), nearH = new Float32Array(HN * HN), nearFall = new Float32Array(HN * HN);
    const infl = (x, z, h, c, fall) => {
      const R = c + fall, i0 = Math.max(0, Math.floor((x - R + HS / 2) / HR)), i1 = Math.min(HN - 1, Math.ceil((x + R + HS / 2) / HR));
      const j0 = Math.max(0, Math.floor((z - R + HS / 2) / HR)), j1 = Math.min(HN - 1, Math.ceil((z + R + HS / 2) / HR));
      for (let j = j0; j <= j1; j++) {
        const wz = -HS / 2 + j * HR;
        for (let i = i0; i <= i1; i++) {
          const wx = -HS / 2 + i * HR, d = Math.hypot(wx - x, wz - z), k = j * HN + i, e = d - c;
          if (e < near[k]) { near[k] = e; nearH[k] = h; nearFall[k] = fall; }
          if (c < 10 && d < roadDist[k]) roadDist[k] = d;
        }
      }
    };
    const m = this.mtn;
    for (let i = 0; i <= m.N; i++) { const p = m.pts[i]; if (p.z < -300) infl(p.x, p.z, p.y, MTN_W / 2 + 3, 130); }
    // summit pad & lake plateau
    const e = m.pts[m.N], te = m.tans[m.N];
    this.summitPad = new THREE.Vector3(e.x + te.x * 22, e.y, e.z + te.z * 22);
    infl(this.summitPad.x, this.summitPad.z, e.y, 40, 110);
    const li = m.lakeI, lp = m.pts[li], lr = this.mtnRight(li);
    this.lakeCenter = new THREE.Vector3(lp.x + lr.x * 62, lp.y - 0.9, lp.z + lr.z * 62);
    infl(lp.x + lr.x * 30, lp.z + lr.z * 30, lp.y, 22, 90);
    for (let j = 0; j < HN; j++) {
      const z = -HS / 2 + j * HR;
      for (let i = 0; i < HN; i++) {
        const x = -HS / 2 + i * HR, k = j * HN + i, nat = this.natural(x, z);
        if (near[k] <= 0) { H[k] = nearH[k]; core[k] = 1; }
        else if (near[k] < nearFall[k]) { const w = Math.pow(smooth(0, nearFall[k], near[k]), 1.15); H[k] = nearH[k] + (nat - nearH[k]) * w; }
        else H[k] = nat;
      }
    }
    // lake basin
    const LR = 40, lc = this.lakeCenter;
    for (let j = 0; j < HN; j++) for (let i = 0; i < HN; i++) {
      const x = -HS / 2 + i * HR, z = -HS / 2 + j * HR, d = Math.hypot(x - lc.x, z - lc.z);
      if (d < LR + 14) { const k = j * HN + i; const bed = d < LR ? lc.y - 0.4 - 4 * (1 - (d / LR) ** 2) : lc.y + 0.3 + (d - LR) * 0.08; if (!core[k]) H[k] = Math.min(H[k], bed); }
    }
    this.lakeRadius = LR;
  }

  cell(x, z) { const i = Math.round((x + HS / 2) / HR), j = Math.round((z + HS / 2) / HR); if (i < 0 || j < 0 || i >= HN || j >= HN) return -1; return j * HN + i; }
  heightAt(x, z) {
    const fx = (x + HS / 2) / HR, fz = (z + HS / 2) / HR, i = Math.floor(fx), j = Math.floor(fz);
    if (i < 0 || j < 0 || i >= HN - 1 || j >= HN - 1) return 0;
    const tx = fx - i, tz = fz - j, H = this.H, k = j * HN + i;
    return (H[k] * (1 - tx) + H[k + 1] * tx) * (1 - tz) + (H[k + HN] * (1 - tx) + H[k + HN + 1] * tx) * tz;
  }
  mtnRoadDist(x, z) { const k = this.cell(x, z); return k < 0 ? 1e9 : this.roadDist[k]; }
  onMountain(x, z) { return z < -300 && this.mtnRoadDist(x, z) < 12; }

  buildTerrain() {
    const SEG = 640, geo = new THREE.PlaneGeometry(HS, HS, SEG, SEG);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i), k = this.cell(x, z);
      pos.setY(i, this.heightAt(x, z) - (k >= 0 && this.core[k] ? 0.6 : 0) - (Math.max(Math.abs(x), Math.abs(z)) < 290 ? 0.02 : 0));
    }
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal, col = new Float32Array(pos.count * 3);
    const grass = new THREE.Color('#5f8a3c'), dry = new THREE.Color('#8e9a52'), rock = new THREE.Color('#aca496'), snow = new THREE.Color('#eef2f5'), dirt = new THREE.Color('#7d6a4f'), lawn = new THREE.Color('#4f8a35'), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), slope = 1 - nrm.getY(i);
      const town = Math.max(Math.abs(x), Math.abs(z)) < 300;
      c.copy(town ? lawn : grass).lerp(dry, clamp(fbm(x / 160, z / 160, 2) * 0.8 + 0.3, 0, 1) * (town ? 0.25 : 0.6));
      c.lerp(rock, smooth(0.18, 0.42, slope));
      c.lerp(snow, smooth(215, 275, y + fbm(x / 60, z / 60, 2) * 25) * (1 - smooth(0.42, 0.7, slope)));
      const rd = this.mtnRoadDist(x, z);
      if (rd < 14) c.lerp(dirt, 1 - smooth(6, 14, rd));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const tex = TEX.get('ground').clone(); tex.needsUpdate = true; tex.repeat.set(HS / 6, HS / 6);
    const tmat = new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 0.97 });
    // steep slopes get photo rock projected from the side (triplanar), so cliffs don't show stretched grass
    const rockTex = TEX.get('rock');
    tmat.onBeforeCompile = (sh) => {
      sh.uniforms.rockMap = { value: rockTex };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D rockMap; varying vec3 vWP; varying vec3 vWN;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          float slope = 1.0 - vWN.y;
          float rk = smoothstep(0.16, 0.38, slope) * (1.0 - smoothstep(0.0, 1.0, 0.0));
          if (rk > 0.001) {
            vec3 an = abs(vWN);
            vec3 rx = texture2D(rockMap, vWP.zy / 9.0).rgb, rz = texture2D(rockMap, vWP.xy / 9.0).rgb, ry = texture2D(rockMap, vWP.xz / 9.0).rgb;
            vec3 rock = (rx * an.x + rz * an.z + ry * an.y * 0.6) / (an.x + an.z + an.y * 0.6);
            diffuseColor.rgb = mix(diffuseColor.rgb, rock * 2.2, rk);
          }
          // large-scale brightness variation breaks up texture tiling at a distance
          diffuseColor.rgb *= 0.88 + 0.24 * texture2D(rockMap, vWP.xz / 230.0).r;`);
    };
    const mesh = new THREE.Mesh(geo, tmat);
    mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    this.group.add(mesh); this.terrain = mesh;

    // mountain road ribbon + guard rails
    const m = this.mtn, rp = [], ruv = [], idx = [];
    let v = 0;
    const i0 = m.pts.findIndex((q) => q.z < -244);
    for (let i = i0; i <= m.N; i++) {
      const p = m.pts[i], r = this.mtnRight(i), y = p.y + 0.06;
      rp.push(p.x - r.x * MTN_W / 2, y, p.z - r.z * MTN_W / 2, p.x + r.x * MTN_W / 2, y, p.z + r.z * MTN_W / 2);
      ruv.push(0, v, 1, v); v += m.ds / 12;
      if (i < m.N) { const a = (i - i0) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
    rg.setAttribute('uv', new THREE.Float32BufferAttribute(ruv, 2));
    rg.setIndex(idx); rg.computeVertexNormals();
    const road = new THREE.Mesh(rg, this.roadMat); road.receiveShadow = true; this.group.add(road);
  }

  // ------------------------------------------------------------ town roads
  buildTownRoads() {
    const segs = [], inter = [], marks = [];
    const len = 120 - ROAD_W;
    for (const a of ROADS) for (let k = 0; k < ROADS.length - 1; k++) {
      const mid = (ROADS[k] + ROADS[k + 1]) / 2;
      // along Z at x=a
      const g1 = new THREE.PlaneGeometry(ROAD_W, len); g1.rotateX(-Math.PI / 2); scaleUV(g1, 1, len / 12); g1.translate(a, 0.03, mid); segs.push(g1);
      // along X at z=a
      const g2 = new THREE.PlaneGeometry(ROAD_W, len); g2.rotateX(-Math.PI / 2); scaleUV(g2, 1, len / 12); g2.rotateY(Math.PI / 2); g2.translate(mid, 0.03, a); segs.push(g2);
    }
    for (const x of ROADS) for (const z of ROADS) {
      const g = new THREE.PlaneGeometry(ROAD_W, ROAD_W); g.rotateX(-Math.PI / 2); scaleUV(g, ROAD_W / 8, ROAD_W / 8); g.translate(x, 0.03, z); inter.push(g);
      // crosswalks + stop lines at interior intersections
      if (Math.abs(x) < 200 && Math.abs(z) < 200) {
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          for (let s = -4; s <= 4; s += 1.1) {
            const st = new THREE.PlaneGeometry(dx ? 2.6 : 0.55, dx ? 0.55 : 2.6); st.rotateX(-Math.PI / 2);
            st.translate(x + dx * (ROAD_W / 2 + 1.6) + (dz ? s : 0), 0.045, z + dz * (ROAD_W / 2 + 1.6) + (dx ? s : 0)); marks.push(st);
          }
          // stop line on the incoming (right-hand) lane
          const sl = new THREE.PlaneGeometry(dx ? 0.4 : ROAD_W / 2, dx ? ROAD_W / 2 : 0.4); sl.rotateX(-Math.PI / 2);
          // traffic arriving from +dx side travels -dx; its right side is (-(-dz)...) => lane at offset sign
          const fx = -dx, fz = -dz, rx = -fz, rz = fx;
          sl.translate(x + dx * (ROAD_W / 2 + 3.4) + rx * ROAD_W / 4, 0.046, z + dz * (ROAD_W / 2 + 3.4) + rz * ROAD_W / 4); marks.push(sl);
        }
      }
    }
    const roadMesh = new THREE.Mesh(mergeGeometries(segs), this.roadMat); roadMesh.receiveShadow = true;
    const interMesh = new THREE.Mesh(mergeGeometries(inter), this.asphaltMat); interMesh.receiveShadow = true;
    const markMesh = new THREE.Mesh(mergeGeometries(marks), new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    markMesh.receiveShadow = true;
    this.group.add(roadMesh, interMesh, markMesh);

    // sidewalks: ring around each block
    const walks = [];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const x0 = ROADS[i] + ROAD_W / 2, x1 = ROADS[i + 1] - ROAD_W / 2, z0 = ROADS[j] + ROAD_W / 2, z1 = ROADS[j + 1] - ROAD_W / 2;
      const w = x1 - x0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const add = (gw, gd, x, z) => { const g = box(gw, 0.16, gd); scaleUV(g, 1, 1); const uv = g.attributes.uv; for (let q = 0; q < uv.count; q++) uv.setXY(q, uv.getX(q) * gw / 3, uv.getY(q) * gd / 3); g.translate(x, 0, z); walks.push(g); };
      add(w, WALK, cx, z0 + WALK / 2); add(w, WALK, cx, z1 - WALK / 2);
      add(WALK, w - 2 * WALK, x0 + WALK / 2, cz); add(WALK, w - 2 * WALK, x1 - WALK / 2, cz);
      this.blockRings.push({ i, j, x0: x0 + WALK / 2, x1: x1 - WALK / 2, z0: z0 + WALK / 2, z1: z1 - WALK / 2 });
    }
    const walkMesh = new THREE.Mesh(mergeGeometries(walks), this.walkMat); walkMesh.receiveShadow = true; this.group.add(walkMesh);
  }

  // ------------------------------------------------------------ colliders
  addCollider(cx, cz, hw, hd, rot = 0, tag = 'building') {
    const c = { cx, cz, hw, hd, rot, tag, cos: Math.cos(rot), sin: Math.sin(rot) };
    this.colliders.push(c);
    const r = Math.hypot(hw, hd);
    for (let gx = Math.floor((cx - r) / 20); gx <= Math.floor((cx + r) / 20); gx++)
      for (let gz = Math.floor((cz - r) / 20); gz <= Math.floor((cz + r) / 20); gz++) {
        const key = gx * 1000 + gz; if (!this.grid.has(key)) this.grid.set(key, []); this.grid.get(key).push(c);
      }
    return c;
  }
  nearbyColliders(x, z, r = 12) {
    const out = new Set();
    for (let gx = Math.floor((x - r) / 20); gx <= Math.floor((x + r) / 20); gx++)
      for (let gz = Math.floor((z - r) / 20); gz <= Math.floor((z + r) / 20); gz++) { const l = this.grid.get(gx * 1000 + gz); if (l) l.forEach((c) => out.add(c)); }
    return out;
  }

  // ------------------------------------------------------------ blocks
  blockBounds(i, j) { return { x0: ROADS[i] + EDGE, x1: ROADS[i + 1] - EDGE, z0: ROADS[j] + EDGE, z1: ROADS[j + 1] - EDGE, cx: (ROADS[i] + ROADS[i + 1]) / 2, cz: (ROADS[j] + ROADS[j + 1]) / 2 }; }

  buildBlocks() {
    const special = { '2,1': 'school', '2,0': 'field', '0,3': 'depot', '3,0': 'gas', '3,2': 'wash', '1,1': 'park' };
    const rnd = rng(2024);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const t = special[`${i},${j}`], b = this.blockBounds(i, j);
      if (t === 'school') this.buildSchool(b);
      else if (t === 'field') this.buildField(b);
      else if (t === 'depot') this.buildDepot(b);
      else if (t === 'gas') this.buildGas(b);
      else if (t === 'wash') this.buildWash(b);
      else if (t === 'park') this.buildPark(b);
      else this.buildResidential(b, rnd, i, j);
    }
  }

  lotMatrix(x, z, rotY) { return new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)), new THREE.Vector3(1, 1, 1)); }
  local(mat, x, y, z) { return new THREE.Vector3(x, y, z).applyMatrix4(mat); }

  buildResidential(b, rnd, bi, bj) {
    // two rows of 3 houses: row facing the north road and row facing the south road
    const rows = [
      { roadZ: ROADS[bj], n: new THREE.Vector3(0, 0, 1), edgeZ: b.z0 },
      { roadZ: ROADS[bj + 1], n: new THREE.Vector3(0, 0, -1), edgeZ: b.z1 },
    ];
    const lotW = (b.x1 - b.x0) / 3;
    for (const row of rows) for (let k = 0; k < 3; k++) {
      const lx = b.x0 + lotW * (k + 0.5);
      const rot = row.n.z > 0 ? Math.PI : 0; // local +Z faces the road
      const M = this.lotMatrix(lx, row.edgeZ, rot);
      const h = this.buildHouse(M, rnd, lotW);
      const door = h.door; // world
      const R = new THREE.Vector3(door.x, 0, row.roadZ);
      const n = row.n;
      const stop = R.clone().addScaledVector(n, LANE);
      const heading = Math.atan2(n.z, -n.x);
      this.houses.push({ id: this.houses.length, door, wait: R.clone().addScaledVector(n, ROAD_W / 2 + 1.4), stop, heading, n: n.clone(), color: h.color, block: [bi, bj] });
    }
  }

  buildHouse(M, rnd, lotW) {
    const B = this.batch;
    const palettes = ['#e8dcc4', '#c9d6df', '#f1e3c6', '#d7c4a8', '#b8c9a3', '#e4c9c0', '#f5f0e6', '#c4b7a6', '#a9bcd0', '#efd9a7'];
    const roofs = ['#5a3d33', '#3e4348', '#6b2f2a', '#4a5560', '#2f3b2f', '#7a5236'];
    const doors = ['#7b2d26', '#1f3a5f', '#2e4a2e', '#5c3b1e', '#222222', '#8b6f47'];
    const col = palettes[(rnd() * palettes.length) | 0], rc = roofs[(rnd() * roofs.length) | 0], trim = '#f4f4f0';
    const W = 9 + rnd() * 4, D = 8 + rnd() * 3, floors = rnd() < 0.45 ? 2 : 1, wallH = floors * 3, rh = 2.2 + rnd() * 1.2;
    const setback = 11 + rnd() * 3, cz = -(setback + D / 2), garageSide = rnd() < 0.5 ? -1 : 1, hasGarage = rnd() < 0.7;
    const cx = hasGarage ? -garageSide * 2.5 : (rnd() - 0.5) * 3;
    const P = (g, x, y, z, rx = 0, ry = 0, rz = 0) => xf(g, x, y, z, rx, ry, rz, M);
    // style: wall material, roof form and extras vary per house
    const brickHouse = rnd() < 0.3, roofKind = rnd() < 0.3 ? 'hip' : 'gable';
    const wallMat = brickHouse ? 'brick' : 'siding', wallCol = brickHouse ? ['#a8553f', '#b9785a', '#8e4a3a', '#c79a7a', '#9a6b52'][(rnd() * 5) | 0] : col;
    B.add('plain', P(box(W + 0.4, 0.6, D + 0.4), cx, 0, cz), rnd() < 0.5 ? '#8d8a85' : '#9c8f7c');
    B.add(wallMat, P(box(W, wallH, D, 3), cx, 0.6, cz), wallCol);
    for (const sx of [-1, 1]) B.add('plain', P(box(0.16, wallH, 0.16), cx + sx * W / 2, 0.6, cz + D / 2), trim); // corner boards
    if (floors === 2) B.add('plain', P(box(W + 0.15, 0.18, D + 0.15), cx, 3.6, cz), trim);
    // roof (ridge parallel to the front)
    const top = 0.6 + wallH, L = Math.hypot(D / 2 + 0.6, rh), ang = Math.atan2(rh, D / 2);
    if (roofKind === 'hip') B.add('roof', P(hipRoof(W + 0.9, D + 1.2, rh * 0.85), cx, top - 0.05, cz), rc);
    else {
      B.add('roof', P(scaleUV(box(W + 0.9, 0.16, L), (W + 0.9) / 3, L / 3), cx, top + rh / 2 - 0.1, cz + D / 4 + 0.15, ang), rc);
      B.add('roof', P(scaleUV(box(W + 0.9, 0.16, L), (W + 0.9) / 3, L / 3), cx, top + rh / 2 - 0.1, cz - D / 4 - 0.15, -ang), rc);
      const tri = new THREE.Shape([new THREE.Vector2(-D / 2, 0), new THREE.Vector2(D / 2, 0), new THREE.Vector2(0, rh)]);
      B.add(wallMat, P(new THREE.ShapeGeometry(tri), cx + W / 2, top, cz, 0, Math.PI / 2, 0), wallCol);
      B.add(wallMat, P(new THREE.ShapeGeometry(tri), cx - W / 2, top, cz, 0, -Math.PI / 2, 0), wallCol);
      B.add('plain', P(box(W + 0.95, 0.12, 0.12), cx, top + rh - 0.02, cz), rc); // ridge cap
      // dormers on single-storey gable roofs
      if (floors === 1 && rnd() < 0.45) for (const dx of [-W * 0.25, W * 0.25]) {
        const dz = cz + D / 4, dy = top + rh * 0.35;
        B.add(wallMat, P(box(1.4, 1.2, 1.6), cx + dx, dy, dz), wallCol);
        B.add('glass', P(box(0.9, 0.8, 0.08), cx + dx, dy + 0.2, dz + 0.81), '#ffffff');
        B.add('roof', P(hipRoof(1.8, 2.0, 0.6), cx + dx, dy + 1.2, dz), rc);
      }
    }
    if (rnd() < 0.6) B.add('brick', P(box(0.9, rh + 1.6, 0.9, 1), cx + W * 0.28, top - 0.5, cz - D * 0.15), '#9c4a3a');
    // front windows & door
    const fz = cz + D / 2 + 0.04, doorX = cx + (rnd() - 0.5) * W * 0.3;
    const wingSide = doorX > cx ? -1 : 1, hasWing = roofKind === 'gable' && rnd() < 0.4;
    if (hasWing) {
      const ww = Math.min(4.2, W * 0.42), wd = 2.8, wx = cx + wingSide * (W / 2 - ww / 2), wz = cz + D / 2 + wd / 2 - 0.2, wrh = rh * 0.8;
      B.add('plain', P(box(ww + 0.3, 0.6, wd), wx, 0, wz), '#8d8a85');
      B.add(wallMat, P(box(ww, wallH, wd, 3), wx, 0.6, wz), wallCol);
      const wl = Math.hypot(ww / 2 + 0.4, wrh), wa = Math.atan2(wrh, ww / 2);
      for (const sx of [-1, 1]) B.add('roof', P(scaleUV(box(wl, 0.16, wd + 0.6), wl / 3, (wd + 0.6) / 3), wx + sx * (ww / 4 + 0.1), top + wrh / 2 - 0.1, wz + 0.2, 0, 0, -sx * wa), rc);
      const wt = new THREE.Shape([new THREE.Vector2(-ww / 2, 0), new THREE.Vector2(ww / 2, 0), new THREE.Vector2(0, wrh)]);
      B.add(wallMat, P(new THREE.ShapeGeometry(wt), wx, top, wz + wd / 2 + 0.01), wallCol);
      for (let f = 0; f < floors; f++) { // tall window pair in the wing front
        B.add('glass', P(box(ww * 0.5, 1.6, 0.1), wx, 0.6 + f * 3 + 0.8, wz + wd / 2 + 0.03), '#ffffff');
        B.add('plain', P(box(ww * 0.5 + 0.25, 0.12, 0.22), wx, 0.6 + f * 3 + 0.7, wz + wd / 2 + 0.05), trim);
      }
      B.add('glass', P(box(0.7, 0.7, 0.08), wx, top + wrh * 0.35, wz + wd / 2 + 0.03), '#ffffff'); // attic vent window
    }
    for (let f = 0; f < floors; f++) {
      const y = 0.6 + f * 3 + 0.9;
      for (const wx of [-W * 0.33, W * 0.33].concat(f === 1 ? [0] : [])) {
        if (f === 0 && Math.abs(cx + wx - doorX) < 1.6) continue;
        if (hasWing && Math.sign(wx) === wingSide) continue; // the wing covers this part of the facade
        B.add('glass', P(box(1.4, 1.5, 0.1), cx + wx, y, fz), '#ffffff');
        B.add('plain', P(box(0.05, 1.5, 0.12), cx + wx, y, fz + 0.01), trim); B.add('plain', P(box(1.4, 0.05, 0.12), cx + wx, y + 0.75, fz + 0.01), trim); // muntins
        if (f === 0 && rnd() < 0.5) B.add('plain', P(box(1.5, 0.3, 0.35), cx + wx, y - 0.4, fz + 0.2), ['#c0392b', '#e67e22', '#8e44ad', '#f1c40f', '#e84393'][(rnd() * 5) | 0]); // flower box
        B.add('plain', P(box(1.65, 0.12, 0.2), cx + wx, y - 0.1, fz), trim);
        B.add('plain', P(box(0.35, 1.5, 0.06), cx + wx - 0.95, y, fz), rc);
        B.add('plain', P(box(0.35, 1.5, 0.06), cx + wx + 0.95, y, fz), rc);
      }
      // side & back windows
      B.add('glass', P(box(1.3, 1.4, 0.1), cx, y, cz - D / 2 - 0.04), '#ffffff');
      B.add('glass', P(box(0.1, 1.4, 1.3), cx + W / 2 + 0.04, y, cz), '#ffffff');
      B.add('glass', P(box(0.1, 1.4, 1.3), cx - W / 2 - 0.04, y, cz), '#ffffff');
    }
    B.add('plain', P(box(1.1, 2.2, 0.1), doorX, 0.6, fz), doors[(rnd() * doors.length) | 0]);
    B.add('plain', P(box(1.4, 2.4, 0.06), doorX, 0.6, fz - 0.02), trim);
    // porch
    if (!hasWing && rnd() < 0.35) { // full-width veranda with posts and railing, steps at the door
      const vx0 = cx - W / 2, vx1 = cx + W / 2;
      B.add('wood', P(box(W, 0.5, 2.4, 1), cx, 0, fz + 1.2), '#9a7b5a');
      B.add('plain', P(box(W + 0.4, 0.15, 2.8), cx, 3.1, fz + 1.3), rc);
      for (let px = vx0 + 0.2; px <= vx1 - 0.1; px += (W - 0.4) / 4) B.add('plain', P(cyl(0.09, 0.09, 2.6), px, 0.5, fz + 2.25), trim);
      for (const [a0, a1] of [[vx0 + 0.2, doorX - 0.8], [doorX + 0.8, vx1 - 0.2]]) if (a1 - a0 > 0.3) {
        B.add('plain', P(box(a1 - a0, 0.08, 0.08), (a0 + a1) / 2, 1.4, fz + 2.25), trim);
        for (let bx = a0; bx <= a1; bx += 0.25) B.add('plain', P(box(0.04, 0.85, 0.04), bx, 0.55, fz + 2.25), trim);
      }
      B.add('plain', P(box(1.6, 0.25, 0.5), doorX, 0, fz + 2.65), '#a8a49c');
    } else {
      B.add('plain', P(box(3.2, 0.5, 2.2), doorX, 0, fz + 1.1), '#a8a49c');
      B.add('plain', P(box(3.6, 0.15, 2.6), doorX, 3.1, fz + 1.2), rc);
      for (const px of [-1.45, 1.45]) B.add('plain', P(cyl(0.09, 0.09, 2.6), doorX + px, 0.5, fz + 2.1), trim);
    }
    B.add('lamp', P(box(0.15, 0.25, 0.12), doorX + 0.85, 2.0, fz + 0.06), '#ffffff'); // porch light
    // walkway to sidewalk
    const walkLen = -fz - 2.2;
    B.add('flat', P(box(1.3, 0.05, walkLen), doorX, 0.01, fz + 2.2 + walkLen / 2 - 0.0), '#b9b4aa');
    // garage + driveway
    if (hasGarage) {
      const gx = cx + garageSide * (W / 2 + 3.1), gz = cz + D / 2 - 3.6;
      B.add('siding', P(box(6.2, 3.2, 7.2, 3), gx, 0, gz), col);
      B.add('roof', P(box(6.6, 0.3, 7.6), gx, 3.2, gz), rc);
      B.add('plain', P(box(4.6, 2.6, 0.12), gx, 0, gz + 3.62), '#ecebe6');
      for (let k = 1; k < 4; k++) B.add('plain', P(box(4.6, 0.04, 0.14), gx, k * 0.65, gz + 3.63), '#cfcdc6'); // sectional door panels
      B.add('glass', P(box(3.8, 0.3, 0.14), gx, 2.15, gz + 3.63), '#ffffff');
      const dl = -(gz + 3.6);
      B.add('flat', P(box(4.6, 0.05, dl), gx, 0.012, gz + 3.6 + dl / 2), '#a9a59e');
      const gp = this.local(M, gx, 0, gz); this.addCollider(gp.x, gp.z, 3.3, 3.8, 0);
    }
    // mailbox + hedge
    B.add('plain', P(box(0.12, 1.1, 0.12), doorX - 1.5, 0, -0.8), '#3b3b3b');
    B.add('metal', P(box(0.45, 0.4, 0.6), doorX - 1.5, 1.1, -0.8), '#2c4a7c');
    for (const sx of [-1, 1]) B.add('plain', P(box(0.9, 0.9 + rnd() * 0.5, 10), sx * (lotW / 2 - 0.5), 0, -6), '#3e6b2d');
    for (const sx of [-1, 1]) if (rnd() < 0.7) B.add('plain', P(box(1.1, 0.8, 1.1), cx + sx * (W / 2 - 0.4), 0.3, fz + 0.7), '#4a7a34'); // shrubs at the corners
    // back fence
    B.add('wood', P(box(lotW - 1, 1.6, 0.08, 2), 0, 0, -48), '#b08a5a');
    const c = this.local(M, cx, 0, cz);
    this.addCollider(c.x, c.z, W / 2 + 0.4, D / 2 + 0.4, 0);
    // trees in the yard
    for (let t = 0; t < 2; t++) { const tp = this.local(M, (rnd() - 0.5) * (lotW - 6), 0, Math.max(-46, -setback - D - 6 - rnd() * 18)); this.trees.push({ x: tp.x, z: tp.z, s: 0.8 + rnd() * 0.6, kind: 'leaf' }); }
    if (rnd() < 0.5) { const tp = this.local(M, (rnd() < 0.5 ? -1 : 1) * (lotW / 2 - 3), 0, -6); this.trees.push({ x: tp.x, z: tp.z, s: 0.6 + rnd() * 0.4, kind: 'leaf', collide: true }); }
    return { door: this.local(M, doorX, 0, fz + 2.4), color: col };
  }

  sign(text, w, h, x, y, z, ry, opts = {}) {
    const mat = new THREE.MeshStandardMaterial({ map: TEX.textTexture(text, { w: 512, h: Math.round(512 * h / w), ...opts }), roughness: 0.6 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z); m.rotation.y = ry; this.group.add(m);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color: 0x555555 }));
    back.position.copy(m.position); back.rotation.y = ry + Math.PI; back.position.x -= Math.sin(ry) * 0.02; back.position.z -= Math.cos(ry) * 0.02; this.group.add(back);
    return m;
  }

  buildSchool(b) {
    const B = this.batch, brick = '#b5523b', trim = '#efe9dc';
    // schoolyard
    B.add('flat', xf(box(b.x1 - b.x0, 0.05, b.z1 - b.z0 - 20), b.cx, 0.01, b.z1 - (b.z1 - b.z0 - 20) / 2), '#6d6e70');
    // main building: 2 floors, centre wing + side wings
    const bz = b.z0 + 32;
    B.add('brick', xf(box(72, 8.4, 20, 3), b.cx, 0, bz), brick);
    B.add('brick', xf(box(16, 8.4, 34, 3), b.cx - 36 + 8, 0, bz - 7), brick);
    B.add('brick', xf(box(16, 8.4, 34, 3), b.cx + 36 - 8, 0, bz - 7), brick);
    B.add('plain', xf(box(73, 0.8, 21), b.cx, 8.4, bz), trim);
    B.add('plain', xf(box(17, 0.8, 35), b.cx - 28, 8.4, bz - 7), trim);
    B.add('plain', xf(box(17, 0.8, 35), b.cx + 28, 8.4, bz - 7), trim);
    B.add('plain', xf(box(72, 0.2, 20), b.cx, 9.2, bz), '#555a5f');
    // entrance portico
    const fz = bz + 10;
    B.add('plain', xf(box(16, 0.6, 7), b.cx, 0, fz + 3.5), '#cfcac0');
    B.add('plain', xf(box(17, 0.8, 8), b.cx, 6.2, fz + 3.6), trim);
    for (let k = -3; k <= 3; k += 2) B.add('plain', xf(cyl(0.35, 0.4, 5.6, 14), b.cx + k * 2.2, 0.6, fz + 6.8), trim);
    B.add('glass', xf(box(5, 3.2, 0.15), b.cx, 0.6, fz + 0.05), '#ffffff');
    // windows
    for (let f = 0; f < 2; f++) for (let k = -16; k <= 16; k++) {
      if (Math.abs(k) < 3 && f === 0) continue;
      if (Math.abs(k) % 4 === 0) continue;
      B.add('glass', xf(box(1.5, 1.8, 0.12), b.cx + k * 2.05, 1.4 + f * 3.8, fz + 0.04), '#ffffff');
      B.add('glass', xf(box(1.5, 1.8, 0.12), b.cx + k * 2.05, 1.4 + f * 3.8, bz - 10.04), '#ffffff');
    }
    for (const sx of [-1, 1]) for (let f = 0; f < 2; f++) for (let k = -6; k <= 6; k++) {
      if (k % 3 === 0) continue;
      B.add('glass', xf(box(0.12, 1.8, 1.5), b.cx + sx * 36.05, 1.4 + f * 3.8, bz - 7 + k * 2.2), '#ffffff');
    }
    this.addCollider(b.cx, bz, 36.3, 10.3); this.addCollider(b.cx - 28, bz - 7, 8.3, 17.3); this.addCollider(b.cx + 28, bz - 7, 8.3, 17.3);
    this.sign(['12-UMUMTA\'LIM MAKTABI'], 14, 1.6, b.cx, 7.0, fz + 7.65, 0, { bg: '#0d3b66', size: 46 });
    // flag pole (Uzbekistan flag colours)
    const fx = b.cx - 22, fzz = fz + 12;
    B.add('metal', xf(cyl(0.08, 0.12, 12), fx, 0, fzz), '#d9d9d9');
    const flag = new THREE.Group(); flag.position.set(fx + 1.6, 10.2, fzz);
    const stripes = [['#1eb5e3', 0.6], ['#ce1126', 0.08], ['#ffffff', 0.44], ['#ce1126', 0.08], ['#1eb53a', 0.6]];
    let y = 0.9; for (const [c, h] of stripes) { const s = new THREE.Mesh(new THREE.PlaneGeometry(3.2, h), new THREE.MeshStandardMaterial({ color: c, side: THREE.DoubleSide })); s.position.y = y - h / 2; y -= h; flag.add(s); }
    this.group.add(flag); this.flag = flag; this.animated.push((t) => { flag.rotation.y = Math.sin(t * 1.3) * 0.25; });
    this.addCollider(fx, fzz, 0.3, 0.3, 0, 'pole');
    // playground
    const px = b.cx + 30, pz = fz + 16;
    B.add('flat', xf(box(18, 0.05, 12), px, 0.03, pz), '#c2a27a');
    B.add('metal', xf(box(0.15, 3, 0.15), px - 6, 0, pz - 2), '#d03a2a'); B.add('metal', xf(box(0.15, 3, 0.15), px - 2, 0, pz - 2), '#d03a2a');
    B.add('metal', xf(box(4.3, 0.15, 0.15), px - 4, 3, pz - 2), '#d03a2a');
    B.add('plain', xf(box(2.5, 1.6, 2.5), px + 4, 0, pz), '#2e86de');
    B.add('plain', xf(box(1.2, 0.12, 4.5), px + 4, 0.9, pz + 3.1, -0.35), '#f6c90e');
    // benches & bike rack along the yard
    for (let k = 0; k < 4; k++) B.add('wood', xf(box(2.2, 0.5, 0.6, 1), b.cx - 10 + k * 7, 0, fz + 22), '#8a5a33');
    // facade detail: stone sills and lintels on every front window, pilasters, base course, steps, hedges, roof plant
    for (let f = 0; f < 2; f++) for (let k = -16; k <= 16; k++) {
      if ((Math.abs(k) < 3 && f === 0) || Math.abs(k) % 4 === 0) continue;
      B.add('plain', xf(box(1.8, 0.14, 0.35), b.cx + k * 2.05, 1.26 + f * 3.8, fz + 0.12), trim);
      B.add('plain', xf(box(1.7, 0.22, 0.2), b.cx + k * 2.05, 3.22 + f * 3.8, fz + 0.06), trim);
      B.add('plain', xf(box(0.08, 1.8, 0.16), b.cx + k * 2.05, 1.4 + f * 3.8, fz + 0.1), '#e9e4d8'); // mullion
    }
    for (let k = -16; k <= 16; k += 4) B.add('brick', xf(box(0.7, 8.4, 0.35, 1), b.cx + k * 2.05, 0, fz + 0.15), '#9c4432');
    B.add('plain', xf(box(72.4, 0.9, 20.4), b.cx, 0, bz), '#8d8478'); // stone plinth
    for (let st = 0; st < 3; st++) B.add('plain', xf(box(10 - st * 0.8, 0.2, 1.2), b.cx, st * 0.2, fz + 7.6 - st * 0.4 + 0.8), '#bdb7ac');
    for (const sx of [-1, 1]) B.add('plain', xf(box(22, 0.9, 1.2, 1), b.cx + sx * 20, 0, fz + 1.4), '#3d6b2e'); // hedges
    for (const ox of [-20, -8, 12, 24]) B.add('metal', xf(box(2.2, 1.2, 1.6), b.cx + ox, 9.4, bz - 3), '#a9b0b6'); // rooftop AC units
    B.add('plain', xf(box(73, 1.0, 0.3), b.cx, 9.2, bz + 10.2), trim); // parapet
    // clock above the entrance
    B.add('plain', xf(cyl(0.9, 0.9, 0.15, 24).rotateX(Math.PI / 2), b.cx, 7.6, fz + 0.2), '#f7f3e8');

    // the stop: bus heading west on z=0 road, door side faces the school
    const sx = b.cx;
    this.zones.school = { x: sx, z: ROADS[1 + 1] - LANE, heading: -Math.PI / 2, r: 7, entrance: new THREE.Vector3(b.cx, 0, fz + 7.2), wait: new THREE.Vector3(sx, 0, ROADS[2] - ROAD_W / 2 - 1.4), zoneR: 95 };
    // bus-stop sign
    B.add('metal', xf(cyl(0.05, 0.05, 2.6), sx - 7, 0, ROADS[2] - ROAD_W / 2 - 0.6), '#9a9a9a');
    this.sign(['MAKTAB', 'AVTOBUSI'], 0.9, 0.7, sx - 7, 2.5, ROADS[2] - ROAD_W / 2 - 0.55, 0, { bg: '#f6c90e', color: '#111', size: 44, borderColor: '#111' });
    // "school zone 30" signs on approach
    for (const ox of [-75, 75]) {
      B.add('metal', xf(cyl(0.05, 0.05, 2.4), b.cx + ox, 0, ROADS[2] - ROAD_W / 2 - 0.6), '#9a9a9a');
      this.sign(['MAKTAB', '30'], 0.8, 0.9, b.cx + ox, 2.5, ROADS[2] - ROAD_W / 2 - 0.55, ox > 0 ? Math.PI / 2 : -Math.PI / 2, { bg: '#ffffff', color: '#c62828', size: 40, borderColor: '#c62828' });
    }
  }

  buildField(b) {
    const B = this.batch;
    this.fieldMat = new THREE.MeshStandardMaterial({ map: TEX.get('field'), roughness: 0.95 });
    const fm = new THREE.Mesh(new THREE.PlaneGeometry(90, 56), this.fieldMat);
    fm.rotation.x = -Math.PI / 2; fm.position.set(b.cx, 0.04, b.cz); fm.receiveShadow = true; this.group.add(fm);
    for (const sx of [-1, 1]) {
      B.add('plain', xf(box(0.15, 2.4, 0.15), b.cx + sx * 44, 0, b.cz - 3.6), '#ffffff');
      B.add('plain', xf(box(0.15, 2.4, 0.15), b.cx + sx * 44, 0, b.cz + 3.6), '#ffffff');
      B.add('plain', xf(box(0.15, 0.15, 7.35), b.cx + sx * 44, 2.4, b.cz), '#ffffff');
    }
    // bleachers
    for (let r = 0; r < 4; r++) B.add('metal', xf(box(40, 0.5 + r * 0.5, 1.2), b.cx, 0, b.z1 - 3 - r * 1.2), '#8e9aa6');
    this.addCollider(b.cx, b.z1 - 4.8, 20, 2.6);
    // fence posts
    for (let x = b.x0 + 1; x <= b.x1 - 1; x += 4) { B.add('metal', xf(box(0.08, 2, 0.08), x, 0, b.z0 + 1), '#777'); }
    B.add('metal', xf(box(b.x1 - b.x0 - 2, 0.06, 0.06), b.cx, 1.9, b.z0 + 1), '#777');
    for (let k = 0; k < 6; k++) this.trees.push({ x: b.x0 + 4, z: b.z0 + 8 + k * 16, s: 1.1, kind: 'leaf', collide: true });
  }

  buildDepot(b) {
    const B = this.batch;
    B.add('flat', xf(box(b.x1 - b.x0, 0.05, b.z1 - b.z0), b.cx, 0.01, b.cz), '#5e6063');
    // parking bay lines
    for (let k = 0; k < 6; k++) B.add('flat', xf(box(0.25, 0.06, 14), b.x0 + 14 + k * 5, 0.02, b.cz + 5), '#e8e3c8');
    const gz = b.z1 - 16;
    B.add('siding', xf(box(64, 8.5, 24, 4), b.cx, 0, gz), '#c7ccd1');
    B.add('metal', xf(box(65, 0.4, 25), b.cx, 8.5, gz), '#4a5560');
    for (let k = -1; k <= 1; k++) B.add('metal', xf(box(13, 6.5, 0.2), b.cx + k * 19, 0, gz - 12.1), '#8f9aa3');
    this.addCollider(b.cx, gz, 32.3, 12.3);
    // office
    B.add('siding', xf(box(14, 4, 9, 3), b.x1 - 10, 0, b.z0 + 10), '#e6d8b8');
    B.add('roof', xf(box(15, 0.3, 10), b.x1 - 10, 4, b.z0 + 10), '#3e4348');
    B.add('glass', xf(box(6, 1.5, 0.12), b.x1 - 10, 1.2, b.z0 + 14.55), '#ffffff');
    this.addCollider(b.x1 - 10, b.z0 + 10, 7.3, 4.8);
    this.sign(['AVTOBUS PARKI'], 18, 2, b.cx, 7.0, gz - 12.25, Math.PI, { bg: '#f6c90e', color: '#111', size: 120, borderColor: '#111' });
    this.zones.depot = { x: b.x0 + 26, z: b.cz + 5, heading: Math.PI, r: 9, start: new THREE.Vector3(b.x0 + 26, 0, b.cz + 5) };
  }

  buildGas(b) {
    const B = this.batch;
    B.add('flat', xf(box(70, 0.05, 60), b.x0 + 35, 0.01, b.cz), '#55575a');
    const cx = b.x0 + 26, cz = b.cz;
    B.add('plain', xf(box(30, 1.1, 16), cx, 6, cz), '#f4f4f4');
    B.add('plain', xf(box(30.2, 0.4, 16.2), cx, 6.0, cz), '#d62828');
    for (const ox of [-12, 12]) for (const oz of [-6, 6]) { B.add('plain', xf(box(0.6, 6, 0.6), cx + ox, 0, cz + oz), '#e8e8e8'); this.addCollider(cx + ox, cz + oz, 0.4, 0.4, 0, 'pole'); }
    // pump island along X; the bus pulls in heading east on its south side
    B.add('plain', xf(box(20, 0.25, 1.4), cx, 0, cz + 3.5), '#bdbdbd');
    for (const ox of [-6, 0, 6]) { B.add('plain', xf(box(0.7, 1.9, 0.9), cx + ox, 0.25, cz + 3.5), '#ececec'); B.add('plain', xf(box(0.72, 0.5, 0.92), cx + ox, 1.5, cz + 3.5), '#d62828'); }
    this.addCollider(cx, cz + 3.5, 10.2, 0.8, 0, 'pole');
    B.add('siding', xf(box(18, 4.5, 12, 3), b.x1 - 20, 0, cz), '#f0efe9');
    B.add('glass', xf(box(0.12, 2.4, 9), b.x1 - 29.05, 0.4, cz), '#ffffff');
    this.addCollider(b.x1 - 20, cz, 9.3, 6.3);
    this.sign(['YOQILG\'I'], 10, 1.4, cx, 6.6, cz - 8.2, Math.PI, { bg: '#d62828' });
    this.sign(['YOQILG\'I'], 10, 1.4, cx - 15.2, 6.6, cz, -Math.PI / 2, { bg: '#d62828' });
    B.add('metal', xf(box(0.3, 7, 0.3), b.x0 + 2, 0, b.z0 + 6), '#777');
    this.sign(['DIZEL', '1.15 $/L'], 2.6, 2, b.x0 + 2, 7.5, b.z0 + 6, -Math.PI / 2, { bg: '#111', color: '#ffd200', size: 60 });
    // canopy underside light panels (glow at night with the street lamps)
    for (const ox of [-10, -3.3, 3.3, 10]) for (const oz of [-4, 0, 4]) B.add('lamp', xf(box(2.4, 0.05, 1.2), cx + ox, 5.97, cz + oz), '#ffffff');
    // pump detail: dark screen, nozzle holster, hose loop, price display; bollards guard each pump
    for (const ox of [-6, 0, 6]) {
      for (const sz of [-1, 1]) {
        B.add('plain', xf(box(0.42, 0.3, 0.02), cx + ox, 1.5, cz + 3.5 + sz * 0.47), '#10161c');
        B.add('metal', xf(box(0.12, 0.22, 0.1), cx + ox + 0.25, 1.05, cz + 3.5 + sz * 0.5), '#2a2a2a');
        B.add('plain', xf(cyl(0.025, 0.025, 0.9, 6), cx + ox + 0.25, 0.25, cz + 3.5 + sz * 0.55), '#151515');
      }
      for (const bx of [-0.9, 0.9]) B.add('metal', xf(cyl(0.12, 0.12, 1.0, 10), cx + ox + bx, 0.25, cz + 3.5), '#f2c200');
    }
    // shop: awning, door, ice chest, air pump, bins
    B.add('metal', xf(box(1.6, 0.12, 10), b.x1 - 29.8, 3.2, cz), '#d62828');
    B.add('glass', xf(box(0.12, 2.3, 1.8), b.x1 - 29.07, 0.05, cz + 3.5), '#ffffff');
    B.add('plain', xf(box(0.8, 1.1, 1.6), b.x1 - 30.0, 0, cz - 3.5), '#eaf4fb');
    B.add('metal', xf(box(0.5, 1.4, 0.4), b.x0 + 8, 0, cz + 12), '#c62828');
    for (const oz of [-8, 8]) B.add('plain', xf(cyl(0.3, 0.28, 0.95, 12), cx + 13.5, 0, cz + oz * 0.5), '#2e7d32');
    // painted bay arrows on the forecourt
    for (const ox of [-6, 0, 6]) B.add('flat', xf(box(3, 0.06, 0.2), cx + ox, 0.02, cz + 6.5), '#e8e3c8');
    this.zones.fuel = { x: cx, z: cz - 0.5, heading: null, r: 8 };
  }

  buildWash(b) {
    const B = this.batch;
    B.add('flat', xf(box(b.x1 - b.x0, 0.05, 50), b.cx, 0.01, b.cz), '#55575a');
    const cx = b.x0 + 32, cz = b.cz;
    // tunnel along X (enter from the west road)
    B.add('siding', xf(box(22, 5.6, 0.5, 3), cx, 0, cz - 4.2), '#2f6fb5');
    B.add('siding', xf(box(22, 5.6, 0.5, 3), cx, 0, cz + 4.2), '#2f6fb5');
    B.add('plain', xf(box(22.4, 0.5, 9), cx, 5.6, cz), '#ffffff');
    this.addCollider(cx, cz - 4.2, 11, 0.4); this.addCollider(cx, cz + 4.2, 11, 0.4);
    this.sign(['AVTOMOYKA'], 7, 1.2, cx - 11.3, 4.6, cz, -Math.PI / 2, { bg: '#2f6fb5', size: 64 });
    const brushMat = new THREE.MeshStandardMaterial({ color: 0x1e88e5, roughness: 0.9 });
    this.washBrushes = [];
    for (const oz of [-3.0, 3.0]) for (const ox of [-4, 4]) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 4.4, 12, 1, false), brushMat); m.position.set(cx + ox, 2.6, cz + oz); this.group.add(m); this.washBrushes.push(m);
    }
    this.washSpin = 0;
    // spray gantry arches, drainage grates, entry/exit lights and vacuum stations
    for (const ox of [-8, 0, 8]) {
      B.add('metal', xf(box(0.25, 5.2, 0.25), cx + ox, 0, cz - 3.85), '#b0b8bf'); B.add('metal', xf(box(0.25, 5.2, 0.25), cx + ox, 0, cz + 3.85), '#b0b8bf');
      B.add('metal', xf(box(0.3, 0.3, 7.9), cx + ox, 5.0, cz), '#b0b8bf');
      for (let k = -3; k <= 3; k++) B.add('metal', xf(cyl(0.04, 0.04, 0.25, 6), cx + ox, 4.75, cz + k * 1.0), '#dde3e8'); // nozzles
    }
    for (let x = -10; x <= 10; x += 2) B.add('flat', xf(box(1.6, 0.06, 0.5), cx + x, 0.03, cz), '#2b2d30');
    for (const oz of [-4.6, 4.6]) { B.add('lamp', xf(box(0.3, 0.3, 0.1), cx - 11.3, 5.0, cz + oz * 0.7), '#ffffff'); }
    B.add('plain', xf(box(22.4, 0.4, 0.3), cx, 5.6, cz - 4.6), '#ffffff'); B.add('plain', xf(box(22.4, 0.4, 0.3), cx, 5.6, cz + 4.6), '#ffffff');
    for (let k = 0; k < 3; k++) {
      const vx = cx + 16 + k * 5, vz = cz + 14;
      B.add('metal', xf(box(0.8, 1.6, 0.6), vx, 0, vz), '#2f6fb5');
      B.add('metal', xf(cyl(0.05, 0.05, 2.6, 6), vx + 0.3, 1.6, vz), '#c9cfd4');
      B.add('flat', xf(box(3, 0.06, 0.15), vx + 2.3, 0.02, vz - 2), '#e8e3c8');
    }
    this.animated.push((t, dt) => { this.washBrushes.forEach((m, i) => { m.rotation.y += (i % 2 ? -1 : 1) * this.washSpin * dt * 8; }); });
    this.zones.wash = { x: cx, z: cz, heading: null, r: 6 };
    // shops
    B.add('siding', xf(box(30, 6, 18, 3), b.x1 - 20, 0, b.z0 + 14), '#d9c9a3');
    B.add('glass', xf(box(20, 2.6, 0.12), b.x1 - 20, 0.4, b.z0 + 23.05), '#ffffff');
    this.addCollider(b.x1 - 20, b.z0 + 14, 15.3, 9.3);
    this.sign(['SUPERMARKET'], 12, 1.4, b.x1 - 20, 4.6, b.z0 + 23.2, 0, { bg: '#2e7d32', size: 70 });
    B.add('brick', xf(box(16, 4, 12, 3), b.x1 - 16, 0, b.z1 - 12), '#a8553e');
    this.addCollider(b.x1 - 16, b.z1 - 12, 8.3, 6.3);
    this.sign(['CHOYXONA'], 8, 1.2, b.x1 - 16, 3.2, b.z1 - 18.1, Math.PI, { bg: '#6d4c41', size: 64 });
  }

  buildPark(b) {
    const B = this.batch;
    const pond = new THREE.Mesh(new THREE.CircleGeometry(18, 40), this.waterMat); pond.rotation.x = -Math.PI / 2; pond.position.set(b.cx, 0.08, b.cz); this.group.add(pond);
    B.add('plain', xf(new THREE.RingGeometry(18, 19.5, 40).rotateX(-Math.PI / 2), b.cx, 0.1, b.cz), '#a39e93');
    B.add('flat', xf(box(b.x1 - b.x0, 0.05, 3), b.cx, 0.015, b.cz + 28), '#c2b59b');
    B.add('flat', xf(box(3, 0.05, b.z1 - b.z0), b.cx + 30, 0.015, b.cz), '#c2b59b');
    for (let k = 0; k < 6; k++) B.add('wood', xf(box(2.2, 0.5, 0.6, 1), b.cx - 30 + k * 12, 0, b.cz + 30.5), '#8a5a33');
    const r = rng(99);
    for (let k = 0; k < 40; k++) {
      const a = r() * Math.PI * 2, d = 25 + r() * 22, x = b.cx + Math.cos(a) * d, z = b.cz + Math.sin(a) * d;
      if (Math.abs(z - (b.cz + 28)) < 3 || Math.abs(x - (b.cx + 30)) < 3) continue;
      if (x < b.x0 + 2 || x > b.x1 - 2 || z < b.z0 + 2 || z > b.z1 - 2) continue;
      this.trees.push({ x, z, s: 0.9 + r() * 0.7, kind: r() < 0.3 ? 'pine' : 'leaf', collide: true });
    }
    this.parkCenter = new THREE.Vector3(b.cx, 0, b.cz);
  }

  // ------------------------------------------------------------ mountain decor
  buildMountainDecor() {
    const B = this.batch, m = this.mtn;
    // guard rails on both edges where the road is above the town
    for (let i = 60; i < m.N - 20; i += 3) {
      const p = m.pts[i], r = this.mtnRight(i), t = m.tans[i];
      for (const sd of [-1, 1]) {
        const off = MTN_W / 2 + 0.6, x = p.x + r.x * off * sd, z = p.z + r.z * off * sd;
        // only where the terrain drops away on that side
        const outside = this.heightAt(p.x + r.x * (off + 8) * sd, p.z + r.z * (off + 8) * sd);
        if (outside > p.y - 1.2) continue;
        B.add('metal', xf(box(0.12, 0.9, 0.12), x, p.y, z), '#8d8d8d');
        const yaw = Math.atan2(t.x, t.z);
        B.add('metal', xf(box(0.06, 0.32, m.ds * 3 + 0.1), x, p.y + 0.55, z, 0, yaw, 0), '#c9cdd1');
      }
    }
    // kilometre/curve signs
    for (let i = 100; i < m.N; i += 120) {
      const p = m.pts[i], r = this.mtnRight(i);
      B.add('metal', xf(cyl(0.05, 0.05, 2.4), p.x + r.x * 6, p.y, p.z + r.z * 6), '#9a9a9a');
      const s = this.sign(['40'], 0.8, 0.8, p.x + r.x * 6, p.y + 2.4, p.z + r.z * 6, Math.atan2(-m.tans[i].x, -m.tans[i].z), { bg: '#fff', color: '#111', size: 60, borderColor: '#c62828' });
      s.material.map.needsUpdate = true;
    }
    // lake: water, pier, sign
    const lc = this.lakeCenter;
    const water = new THREE.Mesh(new THREE.CircleGeometry(this.lakeRadius + 6, 48), this.waterMat);
    water.rotation.x = -Math.PI / 2; water.position.set(lc.x, lc.y, lc.z); this.group.add(water);
    const li = m.lakeI, lp = m.pts[li], lr = this.mtnRight(li), lt = m.tans[li];
    const pierStart = new THREE.Vector3(lp.x + lr.x * 14, lp.y, lp.z + lr.z * 14);
    for (let k = 0; k < 7; k++) B.add('wood', xf(box(3, 0.25, 3, 1.5), pierStart.x + lr.x * (8 + k * 3), lc.y + 0.6, pierStart.z + lr.z * (8 + k * 3), 0, Math.atan2(lr.x, lr.z), 0), '#8a5a33');
    for (let k = 0; k < 4; k++) B.add('wood', xf(box(2, 0.8, 0.7, 1), pierStart.x + lt.x * (k * 4 - 6) + lr.x * 2, lp.y, pierStart.z + lt.z * (k * 4 - 6) + lr.z * 2), '#7a4a26');
    this.sign(['MOVIY KO\'L', 'Dengiz sathidan 1 260 m'], 3.6, 1.6, lp.x + lr.x * 7 - lt.x * 18, lp.y + 2.2, lp.z + lr.z * 7 - lt.z * 18, Math.atan2(-lt.x, -lt.z), { bg: '#1e5631', size: 44 });
    this.lakeSpots = [];
    for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI - Math.PI / 2 + Math.atan2(-lr.x, -lr.z); this.lakeSpots.push(new THREE.Vector3(lc.x + Math.sin(a) * (this.lakeRadius + 4), 0, lc.z + Math.cos(a) * (this.lakeRadius + 4))); }
    this.lakeSpots.forEach((s) => { s.y = this.heightAt(s.x, s.z); });
    const lakeStopI = li;
    this.zones.lake = { x: lp.x + lr.x * LANE, z: lp.z + lr.z * LANE, heading: Math.atan2(lt.x, lt.z), r: 8, wait: new THREE.Vector3(lp.x + lr.x * 6.5, lp.y, lp.z + lr.z * 6.5), i: lakeStopI };
    // summit camp
    const sp = this.summitPad, si = m.N - 22, spp = m.pts[si], sr = this.mtnRight(si), st = m.tans[si];
    B.add('flat', xf(new THREE.CircleGeometry(30, 32).rotateX(-Math.PI / 2), sp.x, sp.y + 0.05, sp.z), '#8b7a60');
    const yawS = Math.atan2(st.x, st.z);
    // viewing deck with rail at the far edge
    const deck = new THREE.Vector3(sp.x + st.x * 26, sp.y, sp.z + st.z * 26);
    B.add('wood', xf(box(14, 0.4, 6, 2), deck.x, sp.y, deck.z, 0, yawS, 0), '#8a5a33');
    B.add('wood', xf(box(14, 1.1, 0.15, 2), deck.x + st.x * 3, sp.y + 0.4, deck.z + st.z * 3, 0, yawS, 0), '#6d4321');
    this.campSpots = [];
    for (let k = 0; k < 5; k++) {
      const a = yawS + (k - 2) * 0.5, px = sp.x + Math.sin(a) * 14, pz = sp.z + Math.cos(a) * 14;
      B.add('wood', xf(box(2.4, 0.8, 1, 1), px, sp.y, pz, 0, a, 0), '#8a5a33');
      B.add('wood', xf(box(2.4, 0.45, 0.35, 1), px + Math.cos(a) * 0.9, sp.y, pz - Math.sin(a) * 0.9, 0, a, 0), '#7a4a26');
      this.addCollider(px, pz, 1.3, 0.6, a, 'table');
    }
    for (let k = 0; k < 12; k++) { const a = yawS + (k / 12 - 0.5) * 2.6; this.campSpots.push(new THREE.Vector3(sp.x + Math.sin(a) * (8 + (k % 3) * 6), sp.y, sp.z + Math.cos(a) * (8 + (k % 3) * 6))); }
    // tents
    const tentCols = ['#e76f51', '#2a9d8f', '#e9c46a'];
    for (let k = 0; k < 3; k++) {
      const a = yawS + Math.PI / 2 + (k - 1) * 0.35, px = sp.x + Math.sin(a) * 22, pz = sp.z + Math.cos(a) * 22;
      const cone = new THREE.ConeGeometry(2.2, 2.4, 4); cone.translate(0, 1.2, 0);
      B.add('plain', xf(cone, px, sp.y, pz, 0, a + Math.PI / 4, 0), tentCols[k]);
      this.addCollider(px, pz, 1.6, 1.6, a, 'tent');
    }
    // campfire ring
    B.add('plain', xf(new THREE.TorusGeometry(0.9, 0.22, 6, 12).rotateX(Math.PI / 2), sp.x, sp.y + 0.15, sp.z), '#6b6b6b');
    this.sign(['OLTIN CHO\'QQI', 'Lager va ko\'rish maydoni'], 4, 1.6, spp.x - sr.x * 7, spp.y + 2.2, spp.z - sr.z * 7, Math.atan2(-st.x, -st.z), { bg: '#1e5631', size: 46 });
    this.zones.summit = { x: spp.x + sr.x * LANE, z: spp.z + sr.z * LANE, heading: yawS, r: 9, wait: new THREE.Vector3(spp.x + sr.x * 7, spp.y, spp.z + sr.z * 7), i: si };
  }

  // ------------------------------------------------------------ vegetation
  buildVegetation() {
    const r = rng(77), m = this.mtn;
    // mountain & countryside pines / leaf trees
    for (let k = 0; k < 9000 && this.trees.length < 4200; k++) {
      const x = (r() - 0.5) * HS * 0.95, z = (r() - 0.5) * HS * 0.95;
      const rr = Math.max(Math.abs(x), Math.abs(z));
      if (rr < 320) continue;
      const h = this.heightAt(x, z);
      if (h > 290) continue;
      const dens = fbm(x / 220, z / 220, 2) + (z < -400 ? 0.35 : -0.15);
      if (dens < 0.05) continue;
      if (this.mtnRoadDist(x, z) < 14) continue;
      if (Math.hypot(x - this.lakeCenter.x, z - this.lakeCenter.z) < this.lakeRadius + 10) continue;
      if (Math.hypot(x - this.summitPad.x, z - this.summitPad.z) < 42) continue;
      const nx = this.heightAt(x + 3, z) - this.heightAt(x - 3, z), nz = this.heightAt(x, z + 3) - this.heightAt(x, z - 3);
      if (Math.hypot(nx, nz) / 6 > 1.1) continue;
      this.trees.push({ x, z, s: 0.8 + r() * 0.9, kind: z < -350 || r() < 0.3 ? 'pine' : 'leaf' });
    }
    // street trees along sidewalks (in the grass strip behind the sidewalk)
    for (const ring of this.blockRings) {
      const key = `${ring.i},${ring.j}`; if (['0,3', '3,0', '3,2', '2,1'].includes(key)) continue;
      for (let z = ring.z0 + 12; z < ring.z1 - 8; z += 18) { this.trees.push({ x: ring.x0 + 3.2, z, s: 0.7, kind: 'leaf', collide: true }); this.trees.push({ x: ring.x1 - 3.2, z: z + 6, s: 0.7, kind: 'leaf', collide: true }); }
    }
    // build instanced meshes
    const pines = this.trees.filter((t) => t.kind === 'pine'), leaves = this.trees.filter((t) => t.kind === 'leaf');
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: barkTexture(), roughness: 0.95 });
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: leafTexture(), roughness: 0.85, vertexColors: true }); this.foliageMat = foliageMat;
    // pine: trunk + 5 drooping tiers with ragged star-shaped edges, darker underneath
    const pineTrunk = cyl(0.14, 0.3, 4.2, 7);
    const tiers = [];
    for (let k = 0; k < 5; k++) {
      const rad = 2.5 - k * 0.45, h = 2.6 - k * 0.2, y0 = 2.0 + k * 1.45;
      const c = new THREE.ConeGeometry(rad, h, 14, 2, true).toNonIndexed(); const p = c.attributes.position, col = [];
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), r = Math.hypot(x, z);
        const rag = r > 0.01 ? 1 + 0.16 * Math.sin(a * 7 + k) + 0.08 * Math.sin(a * 17) : 1; // ragged branch tips
        const droop = y < -h / 2 + 0.01 ? -0.35 * (0.6 + 0.4 * Math.sin(a * 5 + k * 2)) : 0;
        p.setXYZ(i, x * rag, y + droop, z * rag);
        const shade = 0.65 + 0.4 * ((y + h / 2) / h); col.push(shade, shade, shade);
      }
      c.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const nr = c.attributes.normal; for (let i = 0; i < p.count; i++) { const v = new THREE.Vector3(p.getX(i), rad / h * 1.4, p.getZ(i)).normalize(); nr.setXYZ(i, v.x, v.y, v.z); } // soft, smooth shading
      c.translate(0, y0 + h / 2, 0); tiers.push(c);
    }
    const pineFol = mergeGeometries(tiers);
    // broadleaf: trunk with forked branches, crown of lumpy noise-displaced clumps with fake ambient occlusion
    const leafTrunk = mergeGeometries([cyl(0.16, 0.28, 3.4, 7), xf(cyl(0.06, 0.11, 1.8, 5), 0, 2.9, 0, 0, 0, 0.7), xf(cyl(0.06, 0.11, 1.7, 5), 0, 3.0, 0, 0.6, 0, -0.5)].map((g) => g.index ? g.toNonIndexed() : g));
    const clumps = [[0, 4.9, 0, 2.0], [1.3, 4.3, 0.5, 1.4], [-1.2, 4.4, -0.6, 1.5], [0.4, 6.0, -0.3, 1.4], [-0.5, 5.6, 1.0, 1.3], [0.9, 5.2, -1.1, 1.3], [-1.0, 3.7, 0.7, 1.1]];
    const blobs = clumps.map(([cx, cy, cz, rs], j) => {
      const g = new THREE.IcosahedronGeometry(rs, 2).toNonIndexed(); const p = g.attributes.position, col = [];
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const n = 1 + 0.22 * simplex(x * 1.7 + j * 3, z * 1.7 + y * 1.3) + 0.1 * simplex(x * 4.1, y * 4.1 - j);
        p.setXYZ(i, x * n, y * n * 0.9, z * n);
        const wy = cy + y, ao = Math.min(1, 0.62 + 0.45 * (wy - 3.2) / 3.2) * (0.8 + 0.2 * n); col.push(ao, ao, ao);
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const nr = g.attributes.normal; for (let i = 0; i < p.count; i++) { const v = new THREE.Vector3(p.getX(i), p.getY(i) + rs * 0.3, p.getZ(i)).normalize(); nr.setXYZ(i, v.x, v.y, v.z); } // radial normals: soft crown, no facets
      g.translate(cx, cy, cz); return g;
    });
    const leafFol = mergeGeometries(blobs);
    // split each tree type into 400 m tiles so frustum (and shadow-camera) culling skips far forests
    const mk = (geo, mat, all, colors) => {
      const tiles = new Map();
      for (const t of all) { const key = `${Math.floor(t.x / 400)},${Math.floor(t.z / 400)}`; if (!tiles.has(key)) tiles.set(key, []); tiles.get(key).push(t); }
      for (const list of tiles.values()) mkTile(geo, mat, list, colors);
    };
    const mkTile = (geo, mat, list, colors) => {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      const d = new THREE.Object3D(), c = new THREE.Color();
      list.forEach((t, i) => {
        const y = this.heightAt(t.x, t.z) - 0.1;
        d.position.set(t.x, y, t.z); d.rotation.set(0, (t.x * 13.1 + t.z * 7.3) % 6.28, 0); d.scale.setScalar(t.s); d.updateMatrix(); im.setMatrixAt(i, d.matrix);
        if (colors) { c.set(colors[(Math.abs((t.x * 3.7 + t.z * 1.3) | 0)) % colors.length]); im.setColorAt(i, c); }
      });
      im.computeBoundingSphere(); im.castShadow = true; im.receiveShadow = true; this.group.add(im); return im;
    };
    mk(pineTrunk, trunkMat, pines); mk(pineFol, foliageMat, pines, ['#3f7a3c', '#467f42', '#3a6c39', '#4f8a4c', '#36633a']);
    mk(leafTrunk, trunkMat, leaves); mk(leafFol, foliageMat, leaves, ['#6a9e44', '#78ab4c', '#88b552', '#5e923c', '#97b955', '#a6bf5e']);
    this.trees.forEach((t) => { if (t.collide) this.addCollider(t.x, t.z, 0.45, 0.45, 0, 'tree'); });
    // rocks on mountain slopes
    const rockGeo = new THREE.DodecahedronGeometry(1, 0), rocks = [];
    for (let k = 0; k < 2500 && rocks.length < 700; k++) {
      const x = (r() - 0.5) * HS * 0.9, z = -350 - r() * 1200;
      if (this.mtnRoadDist(x, z) < 10) continue;
      rocks.push([x, z, 0.5 + r() * 2.5]);
    }
    this.rockMat = new THREE.MeshStandardMaterial({ map: TEX.get('rock'), roughness: 0.95 });
    const rim = new THREE.InstancedMesh(rockGeo, this.rockMat, rocks.length);
    const d = new THREE.Object3D();
    rocks.forEach(([x, z, s], i) => { d.position.set(x, this.heightAt(x, z) + s * 0.2, z); d.rotation.set(x % 3, z % 3, 0); d.scale.set(s, s * 0.7, s * 1.2); d.updateMatrix(); rim.setMatrixAt(i, d.matrix); });
    rim.castShadow = true; rim.receiveShadow = true; this.group.add(rim);
  }

  buildStreetLamps() {
    const poles = [];
    for (const ring of this.blockRings) {
      for (let x = ring.x0 + 4; x < ring.x1; x += 38) { poles.push([x, ring.z0 - 1.2, Math.PI]); poles.push([x + 19, ring.z1 + 1.2, 0]); }
    }
    for (let i = 20; i < 60; i += 12) { const p = this.mtn.pts[i], r = this.mtnRight(i); poles.push([p.x + r.x * 6, p.z + r.z * 6, Math.atan2(-r.x, -r.z)]); }
    const poleGeo = mergeGeometries([cyl(0.08, 0.12, 7.5, 8), xf(box(0.08, 0.08, 1.8), 0, 7.4, 0.9)].map((g) => g.index ? g.toNonIndexed() : g));
    const headGeo = box(0.5, 0.18, 0.9); headGeo.translate(0, 7.2, 1.7);
    const pm = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x5f6368, metalness: 0.6, roughness: 0.4 }), poles.length);
    const hm = new THREE.InstancedMesh(headGeo, this.lampMat, poles.length);
    const d = new THREE.Object3D();
    poles.forEach(([x, z, ry], i) => { d.position.set(x, this.heightAt(x, z), z); d.rotation.set(0, ry, 0); d.updateMatrix(); pm.setMatrixAt(i, d.matrix); hm.setMatrixAt(i, d.matrix); this.addCollider(x, z, 0.2, 0.2, 0, 'pole'); });
    pm.castShadow = true; this.group.add(pm, hm);
    this.lampPositions = poles.map(([x, z, ry]) => new THREE.Vector3(x + Math.sin(ry) * 1.7, 7, z + Math.cos(ry) * 1.7));
    // light pools on the ground under each lamp (cheap stand-in for dozens of real lights)
    const pc = document.createElement('canvas'); pc.width = pc.height = 128;
    const pg = pc.getContext('2d'), grad = pg.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,214,150,1)'); grad.addColorStop(0.45, 'rgba(255,200,130,0.45)'); grad.addColorStop(1, 'rgba(255,190,120,0)');
    pg.fillStyle = grad; pg.fillRect(0, 0, 128, 128);
    const poolTex = new THREE.CanvasTexture(pc); poolTex.colorSpace = THREE.SRGBColorSpace;
    this.poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const poolGeo = new THREE.PlaneGeometry(16, 16); poolGeo.rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(poolGeo, this.poolMat, this.lampPositions.length);
    this.lampPositions.forEach((p, i) => { d.position.set(p.x, this.heightAt(p.x, p.z) + 0.2, p.z); d.rotation.set(0, 0, 0); d.updateMatrix(); pools.setMatrixAt(i, d.matrix); });
    pools.renderOrder = 2; this.group.add(pools);
    // soft glow halos around lamp heads at night
    const hc = document.createElement('canvas'); hc.width = hc.height = 64; const hg = hc.getContext('2d'), hgr = hg.createRadialGradient(32, 32, 0, 32, 32, 32);
    hgr.addColorStop(0, 'rgba(255,236,200,1)'); hgr.addColorStop(0.2, 'rgba(255,214,160,0.55)'); hgr.addColorStop(1, 'rgba(255,200,140,0)');
    hg.fillStyle = hgr; hg.fillRect(0, 0, 64, 64);
    const haloTex = new THREE.CanvasTexture(hc); haloTex.colorSpace = THREE.SRGBColorSpace;
    const hp = []; this.lampPositions.forEach((p) => hp.push(p.x, this.heightAt(p.x, p.z) + 7.05, p.z));
    const hgeo = new THREE.BufferGeometry(); hgeo.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3));
    this.haloMat = new THREE.PointsMaterial({ map: haloTex, size: 5, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const halos = new THREE.Points(hgeo, this.haloMat); halos.renderOrder = 3; this.group.add(halos);
  }

  buildDistantMountains() {
    // continuous horizon ridge: a ring whose skyline follows fractal noise (no repeated cones)
    const N = 900, R = 2350, pos = [], idx = [];
    const ridge = (a) => {
      const x = Math.cos(a), y = Math.sin(a);
      let n = 0, amp = 1, f = 1.3;
      for (let o = 0; o < 6; o++) { n += Math.abs(simplex(x * f + 11, y * f - 7)) * amp; amp *= 0.5; f *= 2.1; }
      const north = Math.max(0, -Math.cos(a)); // -Z is north
      return 60 + n * 230 + north * 420;
    };
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2, h = ridge(a), sx = Math.sin(a), cz = Math.cos(a);
      const r2 = R + simplex(i * 0.05, 3) * 120;
      pos.push(sx * r2, -60, cz * r2, sx * (r2 - 80), h * 0.55, cz * (r2 - 80), sx * (r2 - 160), h, cz * (r2 - 160));
      if (i < N) for (let k = 0; k < 2; k++) { const q = i * 3 + k, w = q + 3; idx.push(q, w, q + 1, q + 1, w, w + 1); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    // hazy blue-grey ridges with snow caps on the high northern peaks (aerial perspective)
    const col = [], base = new THREE.Color(0x7d8c9c), mid = new THREE.Color(0x93a1af), snowC = new THREE.Color(0xe8eef4), cc = new THREE.Color();
    for (let i = 0; i < pos.length; i += 3) {
      const y = pos[i + 1], t = clamp((y + 60) / 300, 0, 1);
      cc.copy(base).lerp(mid, t); if (y > 260) cc.lerp(snowC, smooth(260, 340, y + simplex(pos[i] * 0.01, pos[i + 2] * 0.01) * 40));
      col.push(cc.r, cc.g, cc.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }));
    mesh.renderOrder = -1;
    this.group.add(mesh); this.distant = mesh;
  }

  // ------------------------------------------------------------ road graph & routing
  buildGraph() {
    const nodes = [], adj = [];
    const add = (x, z, y = 0) => { nodes.push(new THREE.Vector3(x, y, z)); adj.push([]); return nodes.length - 1; };
    const link = (a, b) => { const d = nodes[a].distanceTo(nodes[b]); adj[a].push([b, d]); adj[b].push([a, d]); };
    const id = {};
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) id[`${i},${j}`] = add(ROADS[i], ROADS[j]);
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) { if (i < 4) link(id[`${i},${j}`], id[`${i + 1},${j}`]); if (j < 4) link(id[`${i},${j}`], id[`${i},${j + 1}`]); }
    // mountain road nodes every 10 samples (20 m)
    let prev = id['2,0'];
    const m = this.mtn;
    for (let i = 10; i <= m.N; i += 10) { const p = m.pts[i]; const n = add(p.x, p.z, p.y); link(prev, n); prev = n; }
    this.townNodeId = id;
    this.graph = { nodes, adj };
  }
  nearestNode(p, preferAhead = null) {
    let best = -1, bd = 1e18;
    this.graph.nodes.forEach((n, i) => {
      let d = (n.x - p.x) ** 2 + (n.z - p.z) ** 2;
      if (preferAhead) { const dx = n.x - p.x, dz = n.z - p.z; if (dx * preferAhead.x + dz * preferAhead.z < -5) d *= 3; }
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }
  route(from, to, fwd = null) {
    const { nodes, adj } = this.graph, a = this.nearestNode(from, fwd), b = this.nearestNode(to);
    const dist = new Float64Array(nodes.length).fill(Infinity), prev = new Int32Array(nodes.length).fill(-1), done = new Uint8Array(nodes.length);
    dist[a] = 0;
    for (;;) {
      let u = -1, bd = Infinity; for (let i = 0; i < nodes.length; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; u = i; }
      if (u < 0 || u === b) break; done[u] = 1;
      for (const [v, w] of adj[u]) if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; prev[v] = u; }
    }
    const path = []; for (let u = b; u >= 0; u = prev[u]) { path.push(nodes[u]); if (u === a) break; }
    path.reverse();
    const pts = [from.clone(), ...path, to.clone()];
    let len = 0; for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]);
    return { pts, len };
  }

  speedLimitAt(x, z) {
    const s = this.zones.school;
    if (Math.hypot(x - s.x, z - s.z) < s.zoneR) return 30;
    if (z < -300) return 40;
    return 50;
  }

  setNight(k) { this.glassMat.emissiveIntensity = k * 1.2; this.lampMat.emissiveIntensity = k * 3; if (this.poolMat) this.poolMat.opacity = k * 0.55; if (this.haloMat) this.haloMat.opacity = k * 0.85; }
  setWet(w) { this.wetMats.forEach((m) => { m.roughness = 0.93 - w * 0.6; m.metalness = w * 0.15; }); }
  update(t, dt) { this.animated.forEach((f) => f(t, dt)); if (this.waterMat.map) this.waterMat.map.offset.set(t * 0.01, t * 0.006); }
}

// Bark: vertical fissures over a brown base.
function barkTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256; const x = c.getContext('2d');
  x.fillStyle = '#7a5e48'; x.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 90; i++) { const px = Math.random() * 128, w = 2 + Math.random() * 5; x.fillStyle = `rgba(${30 + Math.random() * 20},${20 + Math.random() * 15},12,0.6)`; x.fillRect(px, Math.random() * 256, w, 30 + Math.random() * 120); }
  for (let i = 0; i < 2500; i++) { const g = Math.random() * 60 | 0; x.fillStyle = `rgba(${110 + g},${85 + g},${60 + g},0.25)`; x.fillRect(Math.random() * 128, Math.random() * 256, 2, 3); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
// Leaves: hundreds of small leaf dabs in light and dark greens (tinted per tree by instance colour).
function leafTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  x.fillStyle = '#9a9a9a'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1600; i++) {
    const v = 120 + Math.random() * 135 | 0; x.fillStyle = `rgb(${v},${v},${v})`;
    x.save(); x.translate(Math.random() * 256, Math.random() * 256); x.rotate(Math.random() * 6.28);
    x.beginPath(); x.ellipse(0, 0, 2 + Math.random() * 4, 1 + Math.random() * 2, 0, 0, 6.28); x.fill(); x.restore();
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// Hipped roof: two trapezoids and two triangles meeting at a short ridge; planar UVs so shingles tile.
function hipRoof(w, d, h) {
  const a = w / 2, b = d / 2, r = Math.max(0.05, a - b);
  const v = [[-a, 0, b], [a, 0, b], [r, h, 0], [-r, h, 0], [a, 0, -b], [-a, 0, -b]];
  const tris = [[0, 1, 2], [0, 2, 3], [4, 5, 3], [4, 3, 2], [1, 4, 2], [5, 0, 3]];
  const pos = [], uv = [];
  for (const t of tris) for (const i of t) { pos.push(...v[i]); uv.push(v[i][0] / 3, (v[i][2] + v[i][1]) / 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  return g;
}

// Adds snow cover to a material: surfaces facing up blend to white by uSnow * k. Runs after vertex/instance colours
// so dark roofs and green crowns turn white too; small world-space noise keeps the cover patchy.
function addSnow(mat, U, k) {
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : () => '';
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r);
    sh.uniforms.uSnow = U;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSnN; varying vec3 vSnP;')
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vec3 snN = objectNormal; vec4 snP = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          snN = mat3(instanceMatrix) * snN; snP = instanceMatrix * snP;
        #endif
        vSnN = normalize(mat3(modelMatrix) * snN); vSnP = (modelMatrix * snP).xyz;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSnow; varying vec3 vSnN; varying vec3 vSnP;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float up = normalize(vSnN).y;
          float n = fract(sin(dot(floor(vSnP.xz * 1.7), vec2(12.9898, 78.233))) * 43758.5453);
          float sk = clamp(uSnow * ${k.toFixed(2)} * smoothstep(0.3, 0.75, up) * (0.82 + 0.18 * n), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.94, 0.98), sk);
        }`);
  };
  mat.customProgramCacheKey = () => prevKey() + '|snow' + k;
  mat.needsUpdate = true;
}
