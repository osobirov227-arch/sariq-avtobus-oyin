// Procedural low-poly people with walk / sit / wave animation.
import * as THREE from 'three';

const SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#d9a066'];
const HAIR = ['#1b1b1b', '#3b2314', '#5a3825', '#8b5a2b', '#2a1a10', '#b07a3a'];
const SHIRT = ['#e63946', '#457b9d', '#2a9d8f', '#f4a261', '#8338ec', '#ff006e', '#3a86ff', '#ffbe0b', '#06d6a0', '#ffffff', '#264653'];
const PANTS = ['#1d3557', '#2b2d42', '#3d405b', '#495057', '#22223b', '#6c584c'];
const BAGS = ['#d62828', '#003049', '#f77f00', '#2a9d8f', '#7209b7', '#fb8500', '#118ab2'];

const geoCache = {};
function geo(key, make) { return geoCache[key] || (geoCache[key] = make()); }
// Photo detail maps (made with Nano Banana): fabrics and hair are neutral grey so the colour palette still applies.
// Maps are attached once loaded, so a missing file just leaves the plain colour.
const DETAIL = {}, detailWaiting = {};
const loader = new THREE.TextureLoader();
function detail(kind, repeat) {
  if (DETAIL[kind] !== undefined) return;
  DETAIL[kind] = null; detailWaiting[kind] = [];
  loader.load(`static/textures/${kind}_d.jpg`, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    if (kind.startsWith('g_')) { t.wrapT = THREE.ClampToEdgeWrapping; t.offset.x = 0.5; } // garment wrap: texture centre = chest
    DETAIL[kind] = t; detailWaiting[kind].forEach((m) => { m.map = t; m.needsUpdate = true; }); detailWaiting[kind] = null;
  }, undefined, () => {});
}
const matCache = {};
function mat(color, rough = 0.8, kind = null) {
  const k = color + rough + (kind || '');
  if (matCache[k]) return matCache[k];
  const m = matCache[k] = new THREE.MeshStandardMaterial({ color, roughness: rough });
  if (kind) { detail(kind, kind === 'hair' || kind.startsWith('g_') ? 1 : 2); if (DETAIL[kind]) m.map = DETAIL[kind]; else detailWaiting[kind].push(m); }
  return m;
}

// Face atlases: 4x2 portraits each, genders m f m f / f m m f; skin tones sampled from each portrait's cheeks.
const FACES = {
  kids: { file: 'faces_kids.webp?v=3', g: 'mfmffmmf', skin: ["#e9b598", "#e3ad8e", "#e4a784", "#e4ae8b", "#e2a98b", "#e7b392", "#e2a581", "#e6b59e"] },
  adults: { file: 'faces_adults.webp?v=3', g: 'mfmffmmf', skin: ["#ca8c6c", "#d99d73", "#c7886a", "#d79f80", "#ddab91", "#cd9071", "#c48369", "#d79c7c"] },
};
const faceMats = {}, faceReady = {};
function faceAtlas(set) {
  if (!faceReady[set]) faceReady[set] = new Promise((res, rej) => loader.load(`static/textures/${FACES[set].file}`, (t) => { t.colorSpace = THREE.SRGBColorSpace; res(t); }, undefined, rej));
  return faceReady[set];
}
function faceMat(set, i) {
  const key = set + i;
  if (faceMats[key]) return faceMats[key];
  const m = faceMats[key] = new THREE.MeshStandardMaterial({ roughness: 0.65, transparent: true, alphaTest: 0.03, depthWrite: false });
  faceAtlas(set).then((atlas) => {
    const t = atlas.clone(); t.repeat.set(0.25, 0.5); t.offset.set((i % 4) * 0.25, i < 4 ? 0.5 : 0); t.needsUpdate = true;
    m.map = t; m.needsUpdate = true;
  }).catch(() => {});
  return m;
}
// Front patch of the head sphere that carries the portrait (u: left to right, v: top to bottom).
const FACE_W = 1.55, FACE_T0 = 0.72, FACE_T = 1.78;
// Head shape: a sphere whose lower half narrows into cheeks and a jaw, with a flatter face and fuller back of the skull.
function headGeo(rr, ...args) {
  const g = new THREE.SphereGeometry(rr, ...args), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = y / rr;
    let kx = 1, kz = 1;
    if (t < 0) { kx = 1 - 0.3 * Math.pow(-t, 1.4); kz = 1 - 0.18 * Math.pow(-t, 1.6); }
    if (z < 0) kz *= 1.06; else kz *= 0.94; // flatter face, rounder back
    p.setXYZ(i, x * kx, y, z * kz);
  }
  g.computeVertexNormals(); return g;
}

export class Person {
  constructor(opts = {}) {
    const r = opts.rand || Math.random;
    const pick = (a) => a[(r() * a.length) | 0];
    this.child = !!opts.child;
    this.height = opts.height || (this.child ? 1.2 + r() * 0.4 : 1.62 + r() * 0.22);
    this.gender = opts.gender || (r() < 0.5 ? 'm' : 'f');
    const k = this.height / 1.75;
    this.scale = k;
    this.group = new THREE.Group();
    const root = new THREE.Group(); root.scale.setScalar(k); this.group.add(root); this.rootPart = root;
    // pick a portrait of the right age and gender; its skin tone drives head, neck and hands
    const fset = this.child ? 'kids' : 'adults', F = FACES[fset];
    const fChoices = [...F.g].map((c, i) => (c === this.gender ? i : -1)).filter((i) => i >= 0);
    this.faceIndex = opts.face ?? fChoices[(r() * fChoices.length) | 0];
    const sweater = !this.child && r() < 0.35;
    const shirtCol = opts.shirt || pick(SHIRT);
    // torso garment made from a Gemini-generated unwrapped texture: shirt, zip jacket, hoodie or knit sweater
    const garment = opts.garment || (sweater ? 'sweater' : pick(this.child ? ['hoodie', 'jacket', 'shirt', 'hoodie'] : ['shirt', 'jacket', 'shirt', 'hoodie']));
    const torsoM = mat(shirtCol, 0.85, 'g_' + garment);
    const skin = mat(F.skin[this.faceIndex], 0.7), shirt = mat(shirtCol, 0.85, sweater ? 'knit' : 'jersey'), pants = mat(opts.pants || pick(PANTS), 0.85, 'denim'), hair = mat(opts.hair || pick(HAIR.slice(0, 5)), 0.9, 'hair'), shoe = mat('#222222');
    const capsule = (r0, l) => geo(`c${r0}${l}`, () => new THREE.CapsuleGeometry(r0, l, 3, 8));
    const mesh = (g, m, x, y, z, parent = root) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; parent.add(o); return o; };
    const female = this.gender === 'f';
    const build = this.child ? 1 : 0.92 + r() * 0.22; // slim .. stocky adults
    // lathe body part with an oval cross-section (bodies are wider than they are deep)
    const lathe = (key, pts, depth = 0.64) => geo(key, () => {
      const g = new THREE.LatheGeometry(pts.map(([rr, y]) => new THREE.Vector2(rr, y)), 20);
      g.scale(1, 1, depth); g.computeVertexNormals(); return g;
    });
    const sphere = (rr, key = 's' + rr) => geo(key, () => new THREE.SphereGeometry(rr, 12, 8));
    const taper = (r1, r2, l) => geo(`t${r1}${r2}${l}`, () => { const g = new THREE.CylinderGeometry(r1, r2, l, 12); g.translate(0, -l / 2, 0); return g; });

    // pelvis + hips in trouser material
    mesh(lathe(female ? 'pelF' : 'pelM', female
      ? [[0.001, 0.8], [0.12, 0.81], [0.17, 0.86], [0.18, 0.92], [0.155, 1.0], [0.001, 1.0]]
      : [[0.001, 0.8], [0.12, 0.81], [0.155, 0.86], [0.165, 0.92], [0.155, 1.0], [0.001, 1.0]], 0.7), pants, 0, 0, 0).scale.x = build;
    // legs: hip ball, tapered thigh, knee, tapered shin, shaped shoe
    this.legs = []; this.knees = [];
    for (const s of [-1, 1]) {
      const hip = new THREE.Group(); hip.position.set(s * (female ? 0.095 : 0.09) * build, 0.88, 0); root.add(hip);
      mesh(sphere(0.094), pants, 0, 0, 0, hip);
      mesh(taper(0.094, 0.062, 0.44), pants, 0, 0, 0, hip);
      const knee = new THREE.Group(); knee.position.set(0, -0.44, 0); hip.add(knee);
      mesh(sphere(0.063), opts.shorts ? skin : pants, 0, 0, 0, knee);
      mesh(taper(0.062, 0.045, 0.38), opts.shorts ? skin : pants, 0, 0, 0, knee);
      const shoeG = geo('shoe2', () => { const g = new THREE.CapsuleGeometry(0.055, 0.15, 4, 10); g.rotateX(Math.PI / 2); g.scale(1, 0.62, 1); g.translate(0, 0, 0.05); return g; });
      mesh(shoeG, shoe, 0, -0.41, 0.0, knee);
      this.legs.push(hip); this.knees.push(knee);
    }
    // torso: chest, waist and shoulders shaped by a profile (female: narrower waist, softer shoulders)
    mesh(lathe(female ? 'torF' : 'torM', female
      ? [[0.155, 0.96], [0.135, 1.06], [0.13, 1.12], [0.16, 1.26], [0.17, 1.33], [0.16, 1.4], [0.165, 1.45], [0.12, 1.51], [0.06, 1.535], [0.001, 1.54]]
      : [[0.155, 0.96], [0.15, 1.06], [0.155, 1.14], [0.18, 1.28], [0.19, 1.37], [0.2, 1.44], [0.15, 1.51], [0.07, 1.54], [0.001, 1.545]], 0.62), torsoM, 0, 0, 0).scale.x = build;
    mesh(lathe('belt2', [[0.158, 0.95], [0.16, 0.975], [0.158, 1.0]], 0.7), mat('#2a2522', 0.6), 0, 0, 0).scale.x = build;
    if (female && opts.dress !== false && r() < 0.5) mesh(lathe('skirt3', [[0.255, 0.68], [0.25, 0.7], [0.2, 0.86], [0.16, 0.98]], 0.78), shirt, 0, 0, 0);
    // arms: deltoid, tapered upper arm, elbow, forearm (bare = short sleeves), flattened hand
    const shortSleeve = r() < (this.child ? 0.5 : 0.3);
    const shoulderX = (female ? 0.19 : 0.22) * build;
    this.arms = []; this.elbows = [];
    for (const s of [-1, 1]) {
      const sh = new THREE.Group(); sh.position.set(s * shoulderX, 1.43, 0); root.add(sh);
      mesh(sphere(female ? 0.052 : 0.06), shirt, 0, -0.01, 0, sh).scale.set(1, 0.9, 1);
      mesh(taper(female ? 0.05 : 0.058, 0.044, 0.29), shirt, 0, 0, 0, sh);
      const el = new THREE.Group(); el.position.set(0, -0.29, 0); sh.add(el);
      mesh(sphere(0.044, 'elb'), shortSleeve ? skin : shirt, 0, 0, 0, el);
      mesh(taper(0.043, 0.033, 0.25), shortSleeve ? skin : shirt, 0, 0, 0, el);
      // hand: palm, closed fingers and a thumb on the front side
      const palm = mesh(geo('palm2', () => new THREE.SphereGeometry(0.04, 10, 8).scale(0.85, 1.1, 0.42)), skin, 0, -0.29, 0.0, el);
      mesh(geo('fingers', () => new THREE.CapsuleGeometry(0.03, 0.03, 3, 8).scale(1.15, 1, 0.55)), skin, 0, -0.355, 0.004, el);
      const thumb = mesh(geo('thumb', () => new THREE.CapsuleGeometry(0.012, 0.035, 3, 6)), skin, -s * 0.03, -0.29, 0.018, el); thumb.rotation.z = -s * 0.5;
      palm.castShadow = false;
      el.rotation.x = -0.15; sh.rotation.z = s * 0.06; // arms hang slightly away from the body
      this.arms.push(sh); this.elbows.push(el);
    }
    // head
    this.head = new THREE.Group(); this.head.position.set(0, 1.64, 0); root.add(this.head);
    if (this.child) this.head.scale.setScalar(1.18); // children's heads are bigger relative to the body
    mesh(geo('neck2', () => new THREE.CylinderGeometry(0.047, 0.055, 0.14, 12)), skin, 0, -0.09, -0.005, this.head);
    const collar = mesh(geo('collar', () => new THREE.TorusGeometry(0.062, 0.016, 6, 18)), shirt, 0, -0.14, -0.005, this.head); collar.rotation.x = Math.PI / 2 - 0.15; collar.scale.set(1.1, 1, 1);
    const skull = mesh(geo(this.child ? 'headC2' : 'headA2', () => headGeo(this.child ? 0.14 : 0.12, 24, 18)), skin, 0, 0.04, 0, this.head);
    skull.scale.set(0.86, 1.06, 0.96); // egg-shaped head rather than a ball
    // ears at eye height, slightly behind the face's midline
    const er = this.child ? 0.14 : 0.12;
    for (const s of [-1, 1]) { const ear = mesh(geo('ear' + er, () => new THREE.SphereGeometry(er * 0.24, 10, 8)), skin, s * er * 0.9, 0.035, -er * 0.05, this.head); ear.scale.set(0.38, 1.0, 0.72); ear.rotation.y = s * 0.35; }
    const hr = this.child ? 0.148 : 0.128;
    const hairCap = mesh(geo('hair' + hr, () => new THREE.SphereGeometry(hr * 1.03, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.55)), hair, 0, 0.05, -0.01, this.head);
    hairCap.scale.set(0.92, 1.04, 0.98); hairCap.rotation.x = -0.6; // front edge sits at the hairline so the portrait's forehead shows
    // portrait patch, slightly outside the head sphere
    const hr0 = this.child ? 0.14 : 0.12;
    const face = mesh(geo('face2' + hr0, () => headGeo(hr0 * 1.012, 24, 20, Math.PI / 2 - FACE_W / 2, FACE_W, FACE_T0, FACE_T)), faceMat(fset, this.faceIndex), 0, 0.04, 0, this.head);
    face.scale.copy(skull.scale); face.castShadow = false; face.visible = false;
    const faceBits = [];
    if (female) {
      if (r() < 0.5) mesh(geo('long', () => new THREE.CapsuleGeometry(0.1, 0.16, 3, 8)), hair, 0, -0.08, -0.08, this.head); // long hair
      else { const pt = mesh(geo('pony', () => new THREE.CapsuleGeometry(0.045, 0.16, 3, 8)), hair, 0, -0.02, -0.15, this.head); pt.rotation.x = 0.5; } // ponytail
    }
    // simple face: brows and mouth
    const fz = this.child ? 0.135 : 0.115;
    const brow = geo('brow', () => new THREE.BoxGeometry(0.035, 0.008, 0.01));
    faceBits.push(mesh(brow, hair, -0.045, 0.095, fz, this.head), mesh(brow, hair, 0.045, 0.095, fz, this.head));
    faceBits.push(mesh(geo('mouth', () => new THREE.BoxGeometry(0.04, 0.008, 0.01)), mat('#8a3b3b', 0.6), 0, -0.01, fz - 0.005, this.head));
    const eye = geo('eye', () => new THREE.SphereGeometry(0.018, 6, 4)), em = mat('#111111', 0.3);
    faceBits.push(mesh(eye, em, -0.045, 0.06, this.child ? 0.13 : 0.11, this.head), mesh(eye, em, 0.045, 0.06, this.child ? 0.13 : 0.11, this.head));
    // swap the simple face for the portrait once the atlas is in
    faceAtlas(fset).then(() => { face.visible = true; faceBits.forEach((b) => { b.visible = false; }); }).catch(() => {});
    // backpack for students
    if (opts.backpack) {
      const bagM = mat(opts.bag || pick(BAGS), 0.6);
      mesh(geo('bag2', () => { const g = new THREE.CapsuleGeometry(0.1, 0.18, 4, 10); g.scale(1.3, 1, 0.65); return g; }), bagM, 0, 1.24, -0.175); // rounded backpack
      mesh(geo('pocket', () => { const g = new THREE.CapsuleGeometry(0.06, 0.05, 3, 8); g.scale(1.6, 1, 0.5); return g; }), bagM, 0, 1.13, -0.235); // front pocket
      for (const s of [-1, 1]) mesh(geo('strap', () => new THREE.BoxGeometry(0.035, 0.4, 0.02)), mat('#222222', 0.7), s * 0.09, 1.28, 0.112).rotation.x = 0.08; // shoulder straps
    }
    if (opts.hat) mesh(geo('hat', () => new THREE.CylinderGeometry(0.14, 0.15, 0.08, 12)), mat(opts.hat), 0, 0.15, 0, this.head);
    // winter gear (knitted beanie with pom-pom + scarf), shown only on snowy days
    this.winter = new THREE.Group(); this.winter.visible = false; this.head.add(this.winter);
    const knitCols = ['#c0392b', '#1f4e79', '#2e7d32', '#6a1b9a', '#f39c12', '#37474f', '#d81b60'];
    const capM = mat(pick(knitCols), 0.95, 'knit'), scarfM = mat(pick(knitCols), 0.95, 'knit');
    const beanie = mesh(geo('beanie' + hr, () => new THREE.SphereGeometry(hr * 1.12, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)), capM, 0, 0.055, -0.012, this.winter);
    beanie.scale.set(0.95, 1.08, 1.0); beanie.rotation.x = -0.3;
    const brim = mesh(geo('brim' + hr, () => new THREE.TorusGeometry(hr * 1.06, hr * 0.12, 6, 24)), capM, 0, 0.07, 0.005, this.winter); brim.rotation.x = Math.PI / 2 - 0.3; brim.scale.set(0.95, 1.0, 1);
    mesh(geo('pom', () => new THREE.SphereGeometry(0.035, 8, 6)), capM, 0, 0.055 + hr * 1.12, -0.05, this.winter);
    const scarf = mesh(geo('scarf', () => new THREE.TorusGeometry(0.07, 0.028, 8, 16)), scarfM, 0, -0.12, 0.0, this.winter); scarf.rotation.x = Math.PI / 2; scarf.scale.set(1.15, 1, 1);
    const tail = mesh(geo('scarfTail', () => new THREE.BoxGeometry(0.06, 0.2, 0.025)), scarfM, 0.05, -0.23, 0.075, this.winter); tail.rotation.z = 0.12;
    this.phase = r() * 10; this.pose = 'idle'; this.waveT = 0;
  }

  setWinter(on) { this.winter.visible = !!on; }

  setPose(p) {
    if (this.pose === p) return;
    this.pose = p;
    if (p === 'sit') {
      this.legs.forEach((l) => { l.rotation.x = -1.45; }); this.knees.forEach((k) => { k.rotation.x = 1.45; });
      this.arms.forEach((a, i) => { a.rotation.x = -0.6; a.rotation.z = i ? -0.1 : 0.1; });
    } else {
      this.legs.forEach((l) => { l.rotation.x = 0; }); this.knees.forEach((k) => { k.rotation.x = 0; });
      this.arms.forEach((a) => { a.rotation.set(0, 0, 0); });
    }
  }

  // speed in m/s drives the walk cycle
  animate(dt, speed = 0) {
    this.waveT = Math.max(0, this.waveT - dt);
    if (this.pose === 'sit') { this.head.rotation.y = Math.sin(this.phase += dt * 0.4) * 0.25; return; }
    if (speed > 0.05) {
      this.phase += dt * speed * (this.child ? 6.2 : 4.8);
      const s = Math.sin(this.phase) * Math.min(0.65, 0.25 + speed * 0.28);
      this.legs[0].rotation.x = s; this.legs[1].rotation.x = -s;
      // knee bends while the leg swings forward (lifting the foot), stays almost straight on the stance leg
      const c = Math.cos(this.phase);
      this.knees[0].rotation.x = Math.max(0, -c) * 0.9 + 0.05; this.knees[1].rotation.x = Math.max(0, c) * 0.9 + 0.05;
      this.arms[0].rotation.x = -s * 0.8; this.arms[1].rotation.x = s * 0.8;
      this.elbows[0].rotation.x = -0.25 - Math.max(0, s) * 0.5; this.elbows[1].rotation.x = -0.25 - Math.max(0, -s) * 0.5;
      this.rootPart.position.y = Math.abs(Math.cos(this.phase)) * 0.03;
    } else {
      this.legs.forEach((l) => { l.rotation.x *= 0.8; }); this.knees.forEach((k) => { k.rotation.x *= 0.8; });
      this.arms.forEach((a) => { a.rotation.x *= 0.8; });
      this.rootPart.position.y = 0;
      this.phase += dt;
      this.head.rotation.y = Math.sin(this.phase * 0.5) * 0.3;
    }
    if (this.waveT > 0) { this.arms[1].rotation.z = 2.6; this.arms[1].rotation.x = Math.sin(this.waveT * 14) * 0.3; }
    else this.arms[1].rotation.z *= 0.8;
  }
  wave(t = 2.5) { this.waveT = t; }
}

// Name tag sprite shown above waiting students.
export function nameTag(text, color = '#ffd60a') {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(0,0,0,0.6)'; x.beginPath(); x.roundRect(4, 8, 248, 48, 18); x.fill();
  x.fillStyle = color; x.font = 'bold 30px "Segoe UI", Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 128, 33);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(1.6, 0.4, 1); s.renderOrder = 10;
  return s;
}
