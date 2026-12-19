// Traffic lights, AI cars and pedestrians.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROADS, ROAD_W, LANE } from './world.js';
import { Person } from './people.js';
import { BUS_DIM } from './bus.js';
import { lerpAngle } from './students.js';

const CYCLE = 30; // s: NS green 11, yellow 3, red 1, EW green 11, yellow 3, red 1
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const right = (f) => new THREE.Vector3(-f.z, 0, f.x);

// ------------------------------------------------------------------ lights
class Intersection {
  constructor(x, z, offset, scene) {
    this.x = x; this.z = z; this.offset = offset;
    const mk = (c) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0 });
    this.mat = { NS: [mk(0xff2a1a), mk(0xffb300), mk(0x22ff66)], EW: [mk(0xff2a1a), mk(0xffb300), mk(0x22ff66)] };
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a3d40, metalness: 0.5, roughness: 0.5 });
    const housing = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.6 });
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      // vehicles travelling in direction f approach from -f side
      const f = new THREE.Vector3(dx, 0, dz), r = right(f);
      const axis = dx ? 'EW' : 'NS';
      const p = new THREE.Vector3(x, 0, z).addScaledVector(f, -(ROAD_W / 2 + 1.4)).addScaledVector(r, ROAD_W / 2 + 1.2);
      const g = new THREE.Group(); g.position.copy(p); g.rotation.y = Math.atan2(-f.x, -f.z); scene.add(g);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 5.2, 8), poleMat); pole.position.y = 2.6; pole.castShadow = true; g.add(pole);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 3.4), poleMat); arm.position.set(0, 5.1, 0); arm.rotation.y = Math.PI / 2; arm.position.x = -1.6; g.add(arm);
      for (const [hx, hy] of [[0, 3.0], [-3.1, 4.4]]) {
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.2, 0.3), housing); box.position.set(hx, hy, 0.05); box.castShadow = true; g.add(box);
        [0, 1, 2].forEach((k) => { const l = new THREE.Mesh(new THREE.CircleGeometry(0.12, 14), this.mat[axis][k]); l.position.set(hx, hy + 0.36 - k * 0.36, 0.21); g.add(l); });
      }
    }
  }
  state(axis, t) {
    const c = ((t + this.offset) % CYCLE + CYCLE) % CYCLE;
    const ns = c < 11 ? 'G' : c < 14 ? 'Y' : 'R';
    const ew = c < 15 ? 'R' : c < 26 ? 'G' : c < 29 ? 'Y' : 'R';
    return axis === 'NS' ? ns : ew;
  }
  update(t) {
    for (const axis of ['NS', 'EW']) {
      const s = this.state(axis, t), m = this.mat[axis];
      m[0].emissiveIntensity = s === 'R' ? 3 : 0.05; m[1].emissiveIntensity = s === 'Y' ? 3 : 0.05; m[2].emissiveIntensity = s === 'G' ? 3 : 0.05;
    }
  }
}

// ------------------------------------------------------------------ car models
const geoC = {}, matC = {};
const cmat = (c, o = {}) => matC[c + JSON.stringify(o)] || (matC[c + JSON.stringify(o)] = new THREE.MeshStandardMaterial({ color: c, roughness: 0.35, metalness: 0.4, ...o }));
const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d0, emissiveIntensity: 0.1 });
const tailMat = new THREE.MeshStandardMaterial({ color: 0x700000, emissive: 0xff1100, emissiveIntensity: 0.3 });
const brakeMat = new THREE.MeshStandardMaterial({ color: 0x700000, emissive: 0xff1100, emissiveIntensity: 2.5 });
const hazardMat = new THREE.MeshStandardMaterial({ color: 0x704000, emissive: 0xffa000, emissiveIntensity: 0 });
const glassMat = new THREE.MeshStandardMaterial({ color: 0x1b2730, roughness: 0.05, metalness: 0.7 });
const tireMat = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xbfbfbf, metalness: 0.8, roughness: 0.3 });
// L length, W width, H body height (to the beltline), cabin [length, height, centre z, front rake, rear rake]
const TYPES = {
  sedan: { L: 4.6, W: 1.8, H: 0.62, cabin: [1.9, 0.5, -0.15, 0.75, 0.6], wheel: 0.33, nose: 0.3 },
  hatch: { L: 4.0, W: 1.75, H: 0.64, cabin: [1.95, 0.55, -0.35, 0.7, 0.2], wheel: 0.32, nose: 0.28 },
  suv: { L: 4.8, W: 1.95, H: 0.82, cabin: [2.6, 0.62, -0.3, 0.55, 0.15], wheel: 0.38, nose: 0.32 },
  van: { L: 5.2, W: 2.0, H: 0.95, cabin: [3.7, 0.85, -0.45, 0.6, 0.05], wheel: 0.36, nose: 0.35 },
  pickup: { L: 5.3, W: 1.95, H: 0.85, cabin: [1.7, 0.66, 0.45, 0.5, 0.05], wheel: 0.38, nose: 0.3, bed: true },
  truck: { L: 7.5, W: 2.4, H: 0.9, cabin: [1.9, 1.25, 2.55, 0.15, 0.0], wheel: 0.48, nose: 0.15, box: [5.0, 2.3] },
};
const trimMat = new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.55 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, metalness: 1, roughness: 0.2 });
export const CAR_ENV_MATS = [glassMat, chromeMat, rimMat];
glassMat.userData.envK = 0.9; chromeMat.userData.envK = 0.8;

// side silhouette in the (z, y) plane, extruded across the car width, with wheel arches cut into the sill
function sideShape(pts, arches, yb) {
  const sh = new THREE.Shape(); const [z0] = pts[0];
  sh.moveTo(z0, yb);
  for (const [cz, r] of arches) { sh.lineTo(cz - r, yb); sh.absarc(cz, yb, r, Math.PI, 0, true); }
  for (const [z, y, cz, cy] of pts.slice(1)) cz === undefined ? sh.lineTo(z, y) : sh.quadraticCurveTo(cz, cy, z, y);
  sh.lineTo(z0, yb); return sh;
}
function across(shape, width, bevel) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 8, steps: 1 });
  g.translate(0, 0, -(width - 2 * bevel) / 2); g.rotateY(-Math.PI / 2); return g.toNonIndexed();
}
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();

// one merged geometry per material per car type, so a car is ~8 draw calls
function carParts(type) {
  if (geoC[type]) return geoC[type];
  const T = TYPES[type], w = T.wheel, clear = w * 0.9, yb = clear + 0.06, top = clear + T.H;
  const zf = T.L / 2, zr = -T.L / 2, wz = T.L / 2 - w - 0.35, ra = w + 0.07;
  const P = { body: [], glass: [], trim: [], chrome: [], head: [], tail: [], hazard: [], tire: [], rim: [] };
  // lower body
  const [cl, ch, cz, fr, rr] = T.cabin, zb0 = cz - cl / 2 - rr, zb1 = cz + cl / 2 + fr;
  const bedZ = zb0 - 0.05, bedY = top - 0.42; // pickup: open cargo bed behind the cab
  const pts = T.bed
    ? [[zr, yb], [zf, top - T.H * 0.45], [zf - T.nose, top, zf, top], [bedZ, top], [bedZ, bedY], [zr, bedY]]
    : [[zr, yb], [zf, top - T.H * 0.45], [zf - T.nose, top, zf, top], [zr + 0.2, top], [zr, top - 0.2, zr, top]];
  P.body.push(across(sideShape(pts, [[-wz, ra], [wz, ra]], yb), T.W, 0.08));
  // greenhouse: glass band plus roof and pillars in body colour
  const gh = new THREE.Shape(); gh.moveTo(zb0, top - 0.02); gh.lineTo(zb1, top - 0.02); gh.lineTo(cz + cl / 2, top + ch); gh.lineTo(cz - cl / 2, top + ch); gh.lineTo(zb0, top - 0.02);
  P.glass.push(across(gh, T.W * 0.86, 0.06));
  const roof = new THREE.Shape(); roof.moveTo(cz - cl / 2 - 0.04, top + ch - 0.05); roof.lineTo(cz + cl / 2 + 0.04, top + ch - 0.05); roof.lineTo(cz + cl / 2 - 0.05, top + ch + 0.04); roof.lineTo(cz - cl / 2 + 0.05, top + ch + 0.04);
  P.body.push(across(roof, T.W * 0.88, 0.04));
  const pil = (z0, z1) => { const s = new THREE.Shape(); s.moveTo(z0 - 0.05, top); s.lineTo(z0 + 0.05, top); s.lineTo(z1 + 0.05, top + ch); s.lineTo(z1 - 0.05, top + ch); return across(s, T.W * 0.875, 0.01); };
  P.body.push(pil(zb1, cz + cl / 2), pil(zb0, cz - cl / 2), pil(cz + cl * 0.08, cz + cl * 0.05));
  if (T.box) P.body.push(box(T.W, T.box[1], T.box[0], 0, top + T.box[1] / 2 + 0.05, zr + T.box[0] / 2 + 0.1)); // painted cargo box
  if (T.bed) { // bed side walls, tailgate and ribbed black liner floor
    const bl = bedZ - zr;
    for (const s of [-1, 1]) P.body.push(box(0.07, 0.44, bl, s * (T.W / 2 - 0.035), bedY + 0.22, zr + bl / 2));
    P.body.push(box(T.W, 0.44, 0.07, 0, bedY + 0.22, zr + 0.035));
    P.trim.push(box(T.W - 0.14, 0.02, bl - 0.1, 0, bedY + 0.09, zr + bl / 2)); // sits above the body bevel
    for (let k = -3; k <= 3; k++) P.trim.push(box(0.03, 0.025, bl - 0.12, k * 0.22, bedY + 0.105, zr + bl / 2));
  }
  // bumpers, grille, sills, door seams
  P.trim.push(box(T.W + 0.04, 0.2, 0.16, 0, clear + 0.12, zf + 0.02), box(T.W + 0.04, 0.2, 0.16, 0, clear + 0.12, zr - 0.02));
  P.trim.push(box(T.W * 0.5, T.H * 0.3, 0.04, 0, top - T.H * 0.42, zf + 0.005));
  P.chrome.push(box(T.W * 0.52, 0.025, 0.05, 0, top - T.H * 0.27, zf + 0.01));
  for (const s of [-1, 1]) {
    P.trim.push(box(0.012, T.H * 0.7, 0.012, s * (T.W / 2 + 0.003), top - T.H * 0.4, cz + cl * 0.06)); // door seam
    P.chrome.push(box(0.03, 0.03, 0.14, s * (T.W / 2 + 0.01), top - 0.12, cz + cl * 0.2)); // door handle
    P.trim.push(box(0.12, 0.09, 0.16, s * (T.W / 2 + 0.06), top + 0.08, zb1 - 0.15)); // mirror
    P.head.push(box(0.36, 0.12, 0.05, s * (T.W / 2 - 0.28), top - T.H * 0.25, zf - 0.02));
    P.tail.push(box(0.34, 0.14, 0.05, s * (T.W / 2 - 0.26), top - T.H * 0.25, zr - 0.005));
    P.hazard.push(box(0.1, 0.08, 0.06, s * (T.W / 2 - 0.05), top - T.H * 0.25, zf - 0.03));
  }
  // tyres with rounded sidewalls and dished rims with a hub cap
  const tp = [[w * 0.6, -0.11], [w * 0.9, -0.12], [w, -0.085], [w, 0.085], [w * 0.9, 0.12], [w * 0.6, 0.11]].map(([r, y]) => new THREE.Vector2(r, y));
  const tyre = new THREE.LatheGeometry(tp, 20).rotateZ(Math.PI / 2);
  const rimG = mergeGeometries([new THREE.CylinderGeometry(w * 0.62, w * 0.62, 0.2, 16).toNonIndexed(), new THREE.CylinderGeometry(w * 0.2, w * 0.25, 0.24, 10).toNonIndexed()]).rotateZ(Math.PI / 2);
  for (const x of [-1, 1]) for (const z of [-wz, wz]) {
    P.tire.push(tyre.clone().translate(x * (T.W / 2 - 0.12), w, z).toNonIndexed());
    P.rim.push(rimG.clone().translate(x * (T.W / 2 - 0.12), w, z));
    P.trim.push(box(0.2, 0.1, ra * 2 - 0.05, x * (T.W / 2 - 0.12), yb + ra - 0.08, z)); // dark arch liner above the tyre
  }
  for (const k in P) P[k] = P[k].length ? mergeGeometries(P[k].map((g) => { g.deleteAttribute('uv'); if (!g.attributes.normal) g.computeVertexNormals(); return g; })) : null;
  return (geoC[type] = P);
}
function buildCar(type, color) {
  const T = TYPES[type], g = new THREE.Group(), P = carParts(type);
  const body = cmat(color, { roughness: 0.28, metalness: 0.55 });
  if (!body.userData.env) { body.userData.env = 1; body.userData.envK = 0.7; CAR_ENV_MATS.push(body); }
  const mats = { body, glass: glassMat, trim: trimMat, chrome: chromeMat, head: headMat, tail: tailMat, hazard: hazardMat, tire: tireMat, rim: rimMat };
  const lights = [];
  for (const k in P) {
    if (!P[k]) continue;
    const o = new THREE.Mesh(P[k], mats[k]); o.castShadow = k === 'body' || k === 'tire'; o.receiveShadow = true; g.add(o);
    if (k === 'tail') lights.push(o);
  }
  return { group: g, lights, L: T.L, W: T.W };
}

// ------------------------------------------------------------------ traffic
export class Traffic {
  constructor(scene, world, bus) {
    this.scene = scene; this.world = world; this.bus = bus;
    this.t = 0; this.inter = []; this.cars = []; this.peds = []; this.events = [];
    const r = rng(9);
    for (const x of [-120, 0, 120]) for (const z of [-120, 0, 120]) this.inter.push(new Intersection(x, z, Math.floor(r() * CYCLE), scene));
    this.nodeIdx = (x, z) => [ROADS.indexOf(x), ROADS.indexOf(z)];
    // cars
    const colors = ['#c0392b', '#2c3e50', '#ecf0f1', '#7f8c8d', '#1f3a93', '#27ae60', '#f39c12', '#111111', '#8e44ad', '#d35400', '#bdc3c7', '#16a085'];
    const types = ['sedan', 'sedan', 'hatch', 'suv', 'suv', 'van', 'pickup', 'truck', 'sedan', 'hatch'];
    for (let k = 0; k < 24; k++) {
      const m = buildCar(types[k % types.length], colors[(r() * colors.length) | 0]);
      scene.add(m.group);
      const car = { ...m, speed: 0, cruise: 10 + r() * 4, track: [], idx: 0, seg: 0, stopT: 0, hazard: 0, rand: r };
      // random start on a lane away from the depot
      let a, b;
      do { a = [(r() * 5) | 0, (r() * 5) | 0]; const nb = this.neighbours(a); b = nb[(r() * nb.length) | 0]; } while (Math.hypot(ROADS[a[0]] + 205, ROADS[a[1]] - 185) < 90);
      car.from = a; car.to = b; this.buildLaneTrack(car, r() * 0.8);
      this.cars.push(car);
    }
    // mountain road cars (go up and down)
    this.mtnCars = [];
    for (let k = 0; k < 3; k++) {
      const m = buildCar(['suv', 'sedan', 'pickup'][k], colors[(k * 5) % colors.length]); scene.add(m.group);
      this.mtnCars.push({ ...m, s: 200 + k * 450, dir: k % 2 ? 1 : -1, speed: 9 });
    }
    // pedestrians on sidewalks
    const rings = world.blockRings.filter((q) => !(q.i === 0 && q.j === 3));
    for (let k = 0; k < 18; k++) {
      const p = new Person({ child: r() < 0.2, rand: r });
      const ring = rings[(r() * rings.length) | 0];
      scene.add(p.group);
      this.peds.push({ p, ring, u: r() * 4, dir: r() < 0.5 ? 1 : -1, speed: 1.1 + r() * 0.4 });
    }
    this.busInter = null;
  }

  neighbours([i, j]) { const out = []; if (i > 0) out.push([i - 1, j]); if (i < 4) out.push([i + 1, j]); if (j > 0) out.push([i, j - 1]); if (j < 4) out.push([i, j + 1]); return out; }
  pos([i, j]) { return new THREE.Vector3(ROADS[i], 0, ROADS[j]); }
  interAt([i, j]) { return this.inter.find((q) => q.x === ROADS[i] && q.z === ROADS[j]); }

  // lane from node `from` to node `to` (stops short of both intersections)
  buildLaneTrack(car, startFrac = 0) {
    const A = this.pos(car.from), B = this.pos(car.to), f = B.clone().sub(A).normalize(), r = right(f);
    const p0 = A.clone().addScaledVector(f, ROAD_W / 2 + 2).addScaledVector(r, LANE);
    const p1 = B.clone().addScaledVector(f, -(ROAD_W / 2 + 3.2)).addScaledVector(r, LANE);
    car.track = [p0.clone().lerp(p1, startFrac), p1]; car.idx = 0; car.lane = true; car.f = f;
    if (startFrac > 0 || !car.group.userData.placed) { car.group.position.copy(car.track[0]); car.group.rotation.y = Math.atan2(f.x, f.z); car.group.userData.placed = true; }
  }
  buildTurnTrack(car) {
    const nb = this.neighbours(car.to).filter((n) => !(n[0] === car.from[0] && n[1] === car.from[1]));
    const next = nb[(car.rand() * nb.length) | 0];
    const B = this.pos(car.to), C = this.pos(next);
    const f1 = car.f, f2 = C.clone().sub(B).normalize(), r1 = right(f1), r2 = right(f2);
    const p0 = B.clone().addScaledVector(f1, -(ROAD_W / 2 + 3.2)).addScaledVector(r1, LANE);
    const p2 = B.clone().addScaledVector(f2, ROAD_W / 2 + 2).addScaledVector(r2, LANE);
    let ctrl;
    if (Math.abs(f1.dot(f2)) > 0.9) ctrl = p0.clone().lerp(p2, 0.5);
    else ctrl = p0.clone().addScaledVector(f1, p2.clone().sub(p0).dot(f1));
    const pts = [];
    for (let k = 1; k <= 10; k++) { const t = k / 10; pts.push(new THREE.Vector3().addScaledVector(p0, (1 - t) ** 2).addScaledVector(ctrl, 2 * t * (1 - t)).addScaledVector(p2, t * t)); }
    car.track = pts; car.idx = 0; car.lane = false;
    car.turnKind = Math.abs(f1.dot(f2)) > 0.9 ? 'straight' : (f1.x * f2.z - f1.z * f2.x > 0 ? 'right' : 'left');
    car.from = car.to; car.to = next; car.f = f2;
  }

  // ------------------------------------------------------------------ update
  update(dt, nightK) {
    this.t += dt;
    this.inter.forEach((q) => q.update(this.t));
    headMat.emissiveIntensity = 0.1 + nightK * 3;
    tailMat.emissiveIntensity = 0.3 + nightK * 1.2;
    hazardMat.emissiveIntensity = (this.t % 0.8) < 0.4 ? 3 : 0;
    const bus = this.bus, bf = bus.forward();
    const busC = bus.pos.clone().addScaledVector(bf, BUS_DIM.CENTER_Z);
    const stopArm = bus.doorAnim > 0.3;
    const dyn = [];
    for (const car of this.cars) {
      const g = car.group, pos = g.position;
      const heading = g.rotation.y, f = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading));
      let target = car.lane ? car.cruise : 6.5;
      if (car.hazard > 0) { car.hazard -= dt; target = 0; }
      // obstacle ahead (other cars and the bus)
      let gap = 1e9;
      for (const o of this.cars) {
        if (o === car) continue;
        const d = o.group.position.clone().sub(pos), along = d.dot(f), side = Math.abs(d.x * f.z - d.z * f.x);
        if (along > 0 && along < 40 && side < 2.2) gap = Math.min(gap, along - (o.L + car.L) / 2);
      }
      const db = busC.clone().sub(pos), alongB = db.dot(f), sideB = Math.abs(db.x * f.z - db.z * f.x);
      if (alongB > 0 && alongB < 45 && sideB < 3.0) gap = Math.min(gap, alongB - BUS_DIM.HALF_L - car.L / 2);
      // school bus stop arm: traffic in both directions must stop
      if (stopArm && alongB > 0 && alongB < 30 && sideB < 9) gap = Math.min(gap, alongB - BUS_DIM.HALF_L - car.L / 2 - 6);
      // pedestrians crossing in front (rare) — ignore; red light at the stop line
      if (car.lane) {
        const q = this.interAt(car.to);
        if (q) {
          const end = car.track[car.track.length - 1], dist = end.clone().sub(pos).dot(f);
          const st = q.state(Math.abs(car.f.x) > 0.5 ? 'EW' : 'NS', this.t);
          if ((st === 'R' || (st === 'Y' && dist > 12)) && dist > -0.5) gap = Math.min(gap, dist);
        }
      }
      if (gap < 1e8) target = Math.min(target, Math.max(0, (gap - 2.5) * 0.8));
      const acc = target > car.speed ? 2.2 : -6.5;
      car.speed = Math.max(0, car.speed + Math.sign(target - car.speed) * Math.min(Math.abs(target - car.speed), Math.abs(acc) * dt));
      car.lights.forEach((l) => { l.material = car.speed < target - 0.5 || car.speed < 0.2 ? brakeMat : tailMat; });
      // follow the track
      let move = car.speed * dt;
      while (move > 0) {
        const tgt = car.track[car.idx]; const d = tgt.clone().sub(pos); d.y = 0; const len = d.length();
        if (len <= move) { pos.x = tgt.x; pos.z = tgt.z; move -= len; car.idx++; if (car.idx >= car.track.length) { if (car.lane) this.buildTurnTrack(car); else this.buildLaneTrack(car); } }
        else { pos.addScaledVector(d.normalize(), move); g.rotation.y = lerpAngle(g.rotation.y, Math.atan2(d.x, d.z), Math.min(1, dt * 10)); move = 0; }
      }
      pos.y = 0;
      dyn.push({ cx: pos.x, cz: pos.z, hw: car.W / 2, hd: car.L / 2, rot: g.rotation.y, cos: Math.cos(g.rotation.y), sin: Math.sin(g.rotation.y), tag: 'car', car });
    }
    // mountain cars
    const m = this.world.mtn;
    for (const c of this.mtnCars) {
      const db = busC.clone().sub(c.group.position);
      const fwd = new THREE.Vector3(Math.sin(c.group.rotation.y), 0, Math.cos(c.group.rotation.y));
      const ahead = db.dot(fwd), side = Math.abs(db.x * fwd.z - db.z * fwd.x);
      const blocked = ahead > 0 && ahead < 30 && side < 3;
      c.speed += ((blocked ? 0 : 9) - c.speed) * Math.min(1, dt * 1.5);
      c.s += c.dir * c.speed * dt;
      if (c.s > m.L - 30) { c.dir = -1; } if (c.s < 160) { c.dir = 1; }
      const i = Math.max(0, Math.min(m.N, Math.round(c.s / m.ds)));
      const p = m.pts[i], t = m.tans[i], r = right(t);
      c.group.position.set(p.x + r.x * LANE * c.dir, p.y, p.z + r.z * LANE * c.dir);
      c.group.rotation.y = Math.atan2(t.x * c.dir, t.z * c.dir);
      dyn.push({ cx: c.group.position.x, cz: c.group.position.z, hw: c.W / 2, hd: c.L / 2, rot: c.group.rotation.y, cos: Math.cos(c.group.rotation.y), sin: Math.sin(c.group.rotation.y), tag: 'car', car: c });
    }
    bus.dynamicColliders = dyn;
    // pedestrians walk around their block
    for (const pd of this.peds) {
      const q = pd.ring, w = q.x1 - q.x0, h = q.z1 - q.z0, per = 2 * (w + h);
      pd.u = (pd.u + pd.dir * pd.speed * dt / per * 4 + 4) % 4;
      const seg = Math.floor(pd.u), t = pd.u - seg;
      const corners = [[q.x0, q.z0], [q.x1, q.z0], [q.x1, q.z1], [q.x0, q.z1]];
      const a = corners[seg], b = corners[(seg + 1) % 4];
      const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
      const g = pd.p.group, dx = x - g.position.x, dz = z - g.position.z;
      g.position.set(x, 0.16, z);
      if (dx * dx + dz * dz > 1e-6) g.rotation.y = Math.atan2(dx, dz);
      pd.p.animate(dt, pd.speed);
    }
    // bus red-light check when entering a signalled intersection
    let inside = null;
    for (const q of this.inter) if (Math.abs(bus.pos.x - q.x) < ROAD_W / 2 && Math.abs(bus.pos.z - q.z) < ROAD_W / 2) inside = q;
    if (inside && inside !== this.busInter) {
      const axis = Math.abs(bf.x) > Math.abs(bf.z) ? 'EW' : 'NS';
      if (inside.state(axis, this.t - 0.8) === 'R' && Math.abs(bus.v) > 2) this.events.push({ type: 'redLight' });
    }
    this.busInter = inside;
    const out = this.events; this.events = []; return out;
  }

  // hazard lights on a car the bus hit
  onCarHit(car) { if (car) car.hazard = 6; }
}
