// Procedural canvas textures, upgraded in place with photo textures (static/textures, made with
// Nano Banana) once those load. If a photo fails to load the procedural version simply stays.
import * as THREE from 'three';

const cache = new Map();

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')];
}

function finish(c, repeat = 1, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function rand(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function speckle(ctx, size, n, colors, rmin, rmax, r) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors[(r() * colors.length) | 0];
    const rr = rmin + r() * (rmax - rmin);
    ctx.fillRect(r() * size, r() * size, rr, rr);
  }
}

// Photo replacements. Tinted materials (houses, terrain) get neutral grey detail maps so vertex colours still apply.
const PHOTO = {
  asphalt: 'asphalt.jpg', sidewalk: 'sidewalk.jpg', rock: 'rock.jpg',
  ground: 'ground_d.jpg', brick: 'brick_d.jpg', roof: 'roof_d.jpg', siding: 'siding_d.jpg',
  road: 'asphalt.jpg',
};
const BASE = 'static/textures/';

function loadImage(file) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = BASE + file; });
}

function upgrade(name, t) {
  const file = PHOTO[name]; if (!file) return;
  loadImage(file).then((im) => {
    if (name === 'road') { drawRoad(t.image, im); }
    else t.image = im;
    t.needsUpdate = true; // shared Source: clones (e.g. terrain detail) update too
  }).catch(() => { /* keep procedural texture */ });
}

// Road canvas: photo asphalt as base, then tyre wear and lane markings on top.
function drawRoad(c2, photo) {
  const y = c2.getContext('2d'), W = c2.width, H = c2.height;
  if (photo) { y.drawImage(photo, 0, 0, photo.width, photo.height, 0, 0, W, H); y.fillStyle = 'rgba(60,61,64,0.18)'; y.fillRect(0, 0, W, H); }
  y.fillStyle = 'rgba(20,20,22,0.12)';
  [0.2, 0.33, 0.67, 0.8].forEach((u) => y.fillRect(u * W - W * 0.04, 0, W * 0.08, H));
  y.fillStyle = 'rgba(233,233,226,0.92)';
  const lw = W * 0.0234;
  y.fillRect(W * 0.031, 0, lw, H); y.fillRect(W - W * 0.031 - lw, 0, lw, H);
  y.fillRect(W / 2 - lw / 2, 0, lw, H * 0.37);
}

export function get(name) {
  if (cache.has(name)) return cache.get(name);
  const t = make[name]();
  cache.set(name, t);
  upgrade(name, t);
  return t;
}

const make = {
  asphalt() {
    const [c, x] = canvas(512); const r = rand(7);
    x.fillStyle = '#4a4b4d'; x.fillRect(0, 0, 512, 512);
    speckle(x, 512, 26000, ['#3d3e40', '#57585b', '#454648', '#626366', '#353638'], 1, 2.5, r);
    // patches & cracks
    for (let i = 0; i < 14; i++) {
      x.fillStyle = `rgba(30,30,32,${0.08 + r() * 0.12})`;
      x.beginPath(); x.ellipse(r() * 512, r() * 512, 20 + r() * 60, 10 + r() * 40, r() * 3, 0, 7); x.fill();
    }
    x.strokeStyle = 'rgba(25,25,25,0.5)'; x.lineWidth = 1;
    for (let i = 0; i < 8; i++) {
      x.beginPath(); let px = r() * 512, py = r() * 512; x.moveTo(px, py);
      for (let k = 0; k < 6; k++) { px += (r() - 0.5) * 40; py += (r() - 0.5) * 40; x.lineTo(px, py); }
      x.stroke();
    }
    return finish(c);
  },
  grass() {
    const [c, x] = canvas(512); const r = rand(11);
    x.fillStyle = '#5d7d3a'; x.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 40; i++) {
      x.fillStyle = `rgba(${70 + r() * 40},${100 + r() * 40},${40 + r() * 20},0.25)`;
      x.beginPath(); x.arc(r() * 512, r() * 512, 20 + r() * 70, 0, 7); x.fill();
    }
    for (let i = 0; i < 30000; i++) {
      const g = 90 + r() * 70;
      x.strokeStyle = `rgba(${g * 0.6},${g},${g * 0.35},0.55)`;
      const px = r() * 512, py = r() * 512;
      x.beginPath(); x.moveTo(px, py); x.lineTo(px + (r() - 0.5) * 3, py - 2 - r() * 4); x.stroke();
    }
    return finish(c);
  },
  ground() {
    // Neutral detail map; terrain colour comes from vertex colours.
    const [c, x] = canvas(512); const r = rand(31);
    x.fillStyle = '#e6e6e6'; x.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 60; i++) {
      x.fillStyle = `rgba(${r() < 0.5 ? 255 : 150},${r() < 0.5 ? 255 : 150},${r() < 0.5 ? 255 : 150},0.08)`;
      x.beginPath(); x.arc(r() * 512, r() * 512, 15 + r() * 60, 0, 7); x.fill();
    }
    for (let i = 0; i < 22000; i++) {
      const g = 170 + r() * 85 | 0;
      x.strokeStyle = `rgba(${g},${g},${g},0.6)`;
      const px = r() * 512, py = r() * 512;
      x.beginPath(); x.moveTo(px, py); x.lineTo(px + (r() - 0.5) * 3, py - 2 - r() * 4); x.stroke();
    }
    return finish(c);
  },
  road() {
    // 2-lane road: u across width, v along length (one repeat = 12 m).
    const r = rand(41);
    const c2 = document.createElement('canvas'); c2.width = 512; c2.height = 1024;
    const y = c2.getContext('2d');
    y.fillStyle = '#4a4b4d'; y.fillRect(0, 0, 512, 1024);
    speckle(y, 1024, 30000, ['#3d3e40', '#57585b', '#454648', '#5e5f62'], 1, 4, r);
    drawRoad(c2, null);
    const t = new THREE.CanvasTexture(c2);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; t.colorSpace = THREE.SRGBColorSpace;
    return t;
  },
  dirt() {
    const [c, x] = canvas(256); const r = rand(5);
    x.fillStyle = '#7a6448'; x.fillRect(0, 0, 256, 256);
    speckle(x, 256, 9000, ['#6b563d', '#8a7253', '#5e4b35', '#9a8463'], 1, 3, r);
    return finish(c);
  },
  rock() {
    const [c, x] = canvas(256); const r = rand(9);
    x.fillStyle = '#7d7a74'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 60; i++) {
      x.fillStyle = `rgba(${90 + r() * 60},${88 + r() * 55},${82 + r() * 50},0.5)`;
      x.beginPath(); x.ellipse(r() * 256, r() * 256, 8 + r() * 30, 4 + r() * 12, r() * 3, 0, 7); x.fill();
    }
    speckle(x, 256, 5000, ['#5f5c57', '#94918a', '#6e6b65'], 1, 2, r);
    return finish(c);
  },
  sidewalk() {
    const [c, x] = canvas(256); const r = rand(3);
    x.fillStyle = '#b5b1a8'; x.fillRect(0, 0, 256, 256);
    speckle(x, 256, 7000, ['#a8a49b', '#c2beb5', '#9d998f'], 1, 2, r);
    x.strokeStyle = '#8c887f'; x.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 256); x.stroke(); x.beginPath(); x.moveTo(0, i); x.lineTo(256, i); x.stroke(); }
    return finish(c);
  },
  brick() {
    const [c, x] = canvas(512); const r = rand(13);
    x.fillStyle = '#d8d2c8'; x.fillRect(0, 0, 512, 512);
    const bh = 16, bw = 48;
    for (let row = 0; row < 512 / bh; row++) {
      const off = (row % 2) * bw / 2;
      for (let col = -1; col < 512 / bw + 1; col++) {
        const v = 0.75 + r() * 0.35;
        x.fillStyle = `rgb(${255 * v | 0},${255 * v * 0.98 | 0},${255 * v * 0.95 | 0})`;
        x.fillRect(col * bw + off + 1.5, row * bh + 1.5, bw - 3, bh - 3);
      }
    }
    return finish(c);
  },
  siding() {
    const [c, x] = canvas(256);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      const g = x.createLinearGradient(0, y, 0, y + 16);
      g.addColorStop(0, '#f2f2f2'); g.addColorStop(0.85, '#ffffff'); g.addColorStop(1, '#b9b9b9');
      x.fillStyle = g; x.fillRect(0, y, 256, 16);
    }
    return finish(c);
  },
  roof() {
    const [c, x] = canvas(256); const r = rand(17);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 256, 256);
    for (let row = 0; row < 16; row++) {
      for (let col = 0; col < 9; col++) {
        const v = 0.7 + r() * 0.3;
        x.fillStyle = `rgb(${255 * v | 0},${255 * v | 0},${255 * v | 0})`;
        x.fillRect(col * 32 + (row % 2) * 16, row * 16, 30, 14);
      }
    }
    return finish(c);
  },
  window() {
    // Window panes with frame; emissive variant uses same UV.
    const [c, x] = canvas(128);
    x.fillStyle = '#e8e8e8'; x.fillRect(0, 0, 128, 128);
    const g = x.createLinearGradient(0, 0, 128, 128);
    g.addColorStop(0, '#9fb8c8'); g.addColorStop(0.5, '#4d6475'); g.addColorStop(1, '#2b3a46');
    x.fillStyle = g; x.fillRect(8, 8, 52, 52); x.fillRect(68, 8, 52, 52); x.fillRect(8, 68, 52, 52); x.fillRect(68, 68, 52, 52);
    return finish(c, 1);
  },
  windowLit() {
    const [c, x] = canvas(128);
    x.fillStyle = '#000'; x.fillRect(0, 0, 128, 128);
    x.fillStyle = '#ffd89a'; x.fillRect(8, 8, 52, 52); x.fillRect(68, 8, 52, 52); x.fillRect(8, 68, 52, 52); x.fillRect(68, 68, 52, 52);
    return finish(c, 1);
  },
  water() {
    const [c, x] = canvas(256); const r = rand(21);
    x.fillStyle = '#2f5d70'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 400; i++) {
      x.strokeStyle = `rgba(200,230,240,${0.05 + r() * 0.12})`;
      const px = r() * 256, py = r() * 256;
      x.beginPath(); x.moveTo(px, py); x.quadraticCurveTo(px + 6, py - 2, px + 12, py); x.stroke();
    }
    return finish(c);
  },
  wood() {
    const [c, x] = canvas(128); const r = rand(23);
    x.fillStyle = '#8a5a33'; x.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 60; i++) {
      x.strokeStyle = `rgba(${60 + r() * 40},${35 + r() * 25},${20},0.5)`;
      const y = r() * 128; x.beginPath(); x.moveTo(0, y); x.bezierCurveTo(40, y + 3, 80, y - 3, 128, y); x.stroke();
    }
    return finish(c);
  },
  field() {
    const [c, x] = canvas(512);
    for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#3f8a3a' : '#4a9a43'; x.fillRect(i * 64, 0, 64, 512); }
    return finish(c, 1);
  },
};

// Text label texture (signs). Not cached because text varies.
export function textTexture(lines, opts = {}) {
  const w = opts.w || 512, h = opts.h || 128;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = opts.bg || '#1b5e20'; x.fillRect(0, 0, w, h);
  if (opts.border !== false) { x.strokeStyle = opts.borderColor || '#fff'; x.lineWidth = Math.max(4, h * 0.04); x.strokeRect(6, 6, w - 12, h - 12); }
  x.fillStyle = opts.color || '#fff';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  const arr = Array.isArray(lines) ? lines : [lines];
  let fs = Math.min(opts.size || 999, Math.floor(h / (arr.length + 0.45)));
  const fit = () => { x.font = `bold ${fs}px "Segoe UI", Arial, sans-serif`; return Math.max(...arr.map((l) => x.measureText(l).width)); };
  while (fs > 8 && fit() > w * 0.9) fs -= 2;
  arr.forEach((ln, i) => x.fillText(ln, w / 2, h / 2 + (i - (arr.length - 1) / 2) * fs * 1.1));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
