// Entry point: loading, renderer, cameras, mirrors, input and the main loop.
import * as THREE from 'three';
import { World } from './world.js';
import { Bus } from './bus.js';
import { Environment } from './environment.js';
import { Traffic, CAR_ENV_MATS } from './traffic.js';
import { Students } from './students.js';
import { Audio } from './audio.js';
import { UI } from './ui.js';
import { Missions } from './missions.js';
import { isTouchDevice, setupTouch } from './touch.js';

// installable app + offline play (service worker lives at the site root so it covers the page)
if ('serviceWorker' in navigator && location.protocol !== 'file:') addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));

const $ = (id) => document.getElementById(id);
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const progress = async (pct, text) => { $('load-bar').style.width = `${pct}%`; $('load-text').textContent = text; await frame(); };

const TOUCH = isTouchDevice();
// phones start on low graphics and without mirrors; players can change it in the settings
const settings = Object.assign({ quality: TOUCH ? 'low' : 'high', volume: 0.7, mirrors: !TOUCH }, JSON.parse(localStorage.getItem('sariqAvtobusSettings') || '{}'));
const saveSettings = () => localStorage.setItem('sariqAvtobusSettings', JSON.stringify(settings));

async function loadConfig() {
  for (const url of ['api/config', 'game_config.json']) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch { /* try next */ }
  }
  throw new Error('game_config.json topilmadi');
}

// ------------------------------------------------------------------ input
const keys = new Set(); const pressed = new Set();
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
  if (!keys.has(e.code)) pressed.add(e.code);
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const once = (code) => { if (pressed.has(code)) { pressed.delete(code); return true; } return false; };
const touch = TOUCH ? setupTouch(keys, pressed) : null;

let steerKb = 0, look = { yaw: 0, pitch: -0.13 }, dragging = false;
function readInput(dt, bus) {
  const gp = navigator.getGamepads ? [...navigator.getGamepads()].find((g) => g) : null;
  let thr = keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0;
  let brk = keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0;
  const l = keys.has('KeyA') || keys.has('ArrowLeft'), r = keys.has('KeyD') || keys.has('ArrowRight');
  // keyboard steering: slower at speed, self-centres like a real wheel
  const rate = 1.6 / (1 + Math.abs(bus.v) * 0.05);
  if (l !== r) steerKb = THREE.MathUtils.clamp(steerKb + (l ? 1 : -1) * rate * dt, -1, 1);
  else steerKb -= Math.sign(steerKb) * Math.min(Math.abs(steerKb), dt * (1.2 + Math.abs(bus.v) * 0.08));
  let steer = steerKb;
  if (touch) { touch.update(dt); if (touch.wheelHeld || touch.steer !== 0) steer = touch.steer; }
  if (gp) {
    const ax = gp.axes[0] || 0; if (Math.abs(ax) > 0.08) steer = -ax;
    const rt = gp.buttons[7]?.value || 0, lt = gp.buttons[6]?.value || 0;
    thr = Math.max(thr, rt); brk = Math.max(brk, lt);
    if (gp.buttons[0]?.pressed && !readInput.gpA) pressed.add('KeyO'); readInput.gpA = gp.buttons[0]?.pressed;
    if (gp.buttons[3]?.pressed && !readInput.gpY) pressed.add('KeyC'); readInput.gpY = gp.buttons[3]?.pressed;
    if (gp.buttons[2]?.pressed && !readInput.gpX) pressed.add('KeyF'); readInput.gpX = gp.buttons[2]?.pressed;
    if (gp.buttons[1]?.pressed && !readInput.gpB) pressed.add('Space'); readInput.gpB = gp.buttons[1]?.pressed;
  }
  return { throttle: thr, brake: brk, steer, handbrakeToggle: once('Space'), interact: once('KeyF'), tow: once('KeyR') };
}

// ------------------------------------------------------------------ boot
async function boot() {
  await progress(3, 'Sozlamalar yuklanmoqda...');
  const cfg = await loadConfig();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, settings.quality === 'high' ? 1.25 : 1));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = settings.quality !== 'low';
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  $('game').appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.08, 9000);

  await progress(10, 'Relyef va tog\'lar yaratilmoqda...');
  const world = new World(scene);
  await progress(55, 'Avtobus yig\'ilmoqda...');
  const bus = new Bus(scene);
  await progress(65, 'Osmon va yorug\'lik...');
  const env = new Environment(scene, renderer, world);
  bus.chrome.userData.envK = 0.9; bus.glass.userData.envK = 0.6;
  env.envMats = [bus.paint, bus.chrome, bus.glass, bus.rim];
  if (settings.quality !== 'high') env.sun.shadow.mapSize.set(1024, 1024);
  await progress(72, 'Yo\'l harakati va piyodalar...');
  const traffic = new Traffic(scene, world, bus);
  env.envMats.push(...CAR_ENV_MATS); // car paints exist only after the cars are built
  await progress(82, 'O\'quvchilar va ota-onalar...');
  const students = new Students(scene, world, bus, cfg);
  const audio = new Audio(); audio.setVolume(settings.volume);
  const ui = new UI(world, bus);
  const missions = new Missions({ cfg, world, bus, env, students, traffic, ui, audio });
  const hasSave = await missions.load();
  await progress(92, 'Shaderlar tayyorlanmoqda...');
  missions.startDay();
  env.update(0, missions.time, bus.pos, camera);
  renderer.compile(scene, camera);
  await progress(100, 'Tayyor!');

  // ---------------------------------------------------------------- mirrors
  const mirrorRT = [0, 1].map(() => new THREE.WebGLRenderTarget(300, 184));
  mirrorRT.forEach((rt) => { rt.texture.colorSpace = THREE.SRGBColorSpace; });
  const mirrorCams = [1, -1].map((s) => { const c = new THREE.PerspectiveCamera(32, 300 / 184, 0.3, 320); c.userData.side = s; return c; });
  const overlay = new THREE.Scene(), ortho = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  const mirrorQuads = mirrorRT.map((rt) => {
    const tex = rt.texture; tex.wrapS = THREE.RepeatWrapping; tex.repeat.x = -1; tex.offset.x = 1;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    overlay.add(m); return m;
  });
  const frameMat = new THREE.MeshBasicMaterial({ color: 0x0c0c0c });
  const frames = mirrorQuads.map(() => { const f = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), frameMat); f.position.z = -0.5; overlay.add(f); return f; });
  function layoutMirrors() {
    const W = innerWidth, H = innerHeight; ortho.right = W; ortho.top = H; ortho.updateProjectionMatrix();
    const mw = Math.min(260, W * 0.17), mh = mw * 0.62;
    // driver-side mirror (left) and door-side mirror (right)
    const top = W < 780 ? 215 : 150; // below the objective card on narrow screens
    [[20 + mw / 2, H - top - mh / 2], [W - 20 - mw / 2, H - top - mh / 2]].forEach(([x, y], i) => {
      mirrorQuads[i].position.set(x, y, 0); mirrorQuads[i].scale.set(mw, mh, 1);
      frames[i].position.set(x, y, -0.5); frames[i].scale.set(mw + 10, mh + 10, 1);
    });
  }
  layoutMirrors();

  // ---------------------------------------------------------------- cameras
  const CAMS = ['cockpit', 'chase', 'door', 'top'], CAM_NAMES = { cockpit: 'Kabina', chase: 'Orqadan', door: 'Eshik', top: 'Yuqoridan' };
  let camMode = 0; const chasePos = new THREE.Vector3(), tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  let chaseInit = false, orbitT = 0;
  function updateCamera(dt, menu) {
    if (menu) {
      orbitT += dt * 0.05;
      const s = world.zones.school;
      camera.position.set(s.x + Math.cos(orbitT) * 60, world.heightAt(s.x, s.z) + 22, s.z + Math.sin(orbitT) * 60 + 20);
      camera.lookAt(s.x, 4, s.z - 20); camera.fov = 55; camera.updateProjectionMatrix(); return;
    }
    const mode = CAMS[camMode];
    const narrow = camera.aspect < 1; // portrait screens: wider view and a little downward tilt so the wheel and dash stay in frame
    camera.fov = mode === 'cockpit' ? (narrow ? 70 + (1 - camera.aspect) * 40 : 70) : (narrow ? 72 : 60);
    if (mode === 'cockpit') {
      bus.body.updateWorldMatrix(true, false);
      camera.position.copy(bus.body.localToWorld(tmp.copy(bus.eye)));
      const q = new THREE.Quaternion().setFromRotationMatrix(bus.body.matrixWorld);
      // auto-look into the turn and toward the door when it opens
      if (touch && (touch.lookDX || touch.lookDY)) {
        look.yaw = THREE.MathUtils.clamp(look.yaw - touch.lookDX * 0.006, -2.4, 2.4);
        look.pitch = THREE.MathUtils.clamp(look.pitch - touch.lookDY * 0.004, -0.9, 0.6);
        touch.lookDX = touch.lookDY = 0;
      }
      if (touch) dragging = touch.looking();
      const autoYaw = bus.steer * 0.35 + (bus.doorAnim > 0.5 && !dragging ? -0.5 : 0);
      if (!dragging) look.yaw += (0 - look.yaw) * Math.min(1, dt * 1.5);
      const e = new THREE.Euler(look.pitch - (narrow ? 0.2 : 0), Math.PI + look.yaw + autoYaw * 0.6, 0, 'YXZ');
      camera.quaternion.copy(q).multiply(new THREE.Quaternion().setFromEuler(e));
    } else if (mode === 'chase') {
      const f = bus.forward();
      const want = tmp.copy(bus.pos).addScaledVector(f, -15).setY(bus.y + 5.2);
      const gh = world.heightAt(want.x, want.z) + 2; if (want.y < gh) want.y = gh;
      if (!chaseInit) { chasePos.copy(want); chaseInit = true; }
      chasePos.lerp(want, 1 - Math.exp(-dt * 3.5));
      camera.position.copy(chasePos);
      camera.lookAt(tmp2.copy(bus.pos).addScaledVector(f, 4).setY(bus.y + 2));
    } else if (mode === 'door') {
      bus.root.updateWorldMatrix(true, false);
      camera.position.copy(bus.root.localToWorld(tmp.set(-5.5, 2.4, 6)));
      camera.lookAt(bus.root.localToWorld(tmp2.set(-1.2, 1.2, 1.5)));
    } else {
      camera.position.set(bus.pos.x, bus.y + 55, bus.pos.z + 0.01);
      camera.lookAt(bus.pos.x, bus.y, bus.pos.z);
      camera.rotation.z = -bus.heading + Math.PI;
    }
    camera.updateProjectionMatrix();
    // interior hidden from chase/top cameras would look wrong, so keep body visible
    students.driver.group.visible = mode !== 'cockpit';
  }
  function updateMirrorCams() {
    bus.body.updateWorldMatrix(true, false);
    for (const c of mirrorCams) {
      const s = c.userData.side;
      c.position.copy(bus.body.localToWorld(tmp.set(s * 1.75, 2.3, 2.9)));
      c.lookAt(bus.body.localToWorld(tmp2.set(s * 2.6, 1.3, -20)));
    }
  }

  // ---------------------------------------------------------------- mouse look
  renderer.domElement.addEventListener('mousedown', () => { dragging = true; });
  addEventListener('mouseup', () => { dragging = false; });
  addEventListener('mousemove', (e) => {
    if (!dragging || CAMS[camMode] !== 'cockpit') return;
    look.yaw = THREE.MathUtils.clamp(look.yaw - e.movementX * 0.004, -2.4, 2.4);
    look.pitch = THREE.MathUtils.clamp(look.pitch - e.movementY * 0.003, -0.9, 0.6);
  });

  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); layoutMirrors(); });

  // ---------------------------------------------------------------- menus
  let state = 'menu';
  $('loading').classList.add('hide');
  $('menu').classList.add('show');
  $('btn-continue').style.display = hasSave ? '' : 'none';
  if (hasSave) $('save-info').textContent = `Saqlangan: ${missions.career.day}-kun · $${Math.round(missions.career.money)} · ${missions.career.reputation.toFixed(1)}★`;
  const startGame = (fresh) => {
    audio.init();
    if (fresh) { missions.reset(); const nm = $('driver-name').value.trim(); if (nm) missions.career.name = nm.slice(0, 24); missions.startDay(); }
    $('menu').classList.remove('show'); $('hud').classList.add('show');
    state = 'play'; chaseInit = false;
  };
  $('btn-new').onclick = () => startGame(true);
  $('btn-continue').onclick = () => startGame(false);
  $('btn-help').onclick = () => $('help').classList.add('show');
  $('btn-help-close').onclick = () => $('help').classList.remove('show');
  $('btn-resume').onclick = () => { $('pause').classList.remove('show'); state = 'play'; };
  $('btn-save-quit').onclick = async () => { await missions.save(); location.reload(); };
  $('opt-quality').value = settings.quality;
  $('opt-quality').onchange = (e) => { settings.quality = e.target.value; saveSettings(); ui.toast('Grafika sozlamasi qayta yuklashdan keyin qo\'llanadi', 'info'); };
  $('opt-volume').value = settings.volume;
  $('opt-volume').oninput = (e) => { settings.volume = +e.target.value; audio.setVolume(settings.volume); saveSettings(); };
  const localBoard = () => { try { return JSON.parse(localStorage.getItem('sariqAvtobusBoard') || '[]'); } catch { return []; } };
  fetch('api/leaderboard').then((r) => { if (!r.ok) throw new Error(); return r.json(); }).catch(() => localBoard()).then((rows) => {
    const list = (Array.isArray(rows) ? rows : rows.entries || []).slice(0, 5);
    $('leaders').innerHTML = list.length ? list.map((e, i) => `<li><span>${i + 1}. ${String(e.name).replace(/[<>&]/g, '')}</span><b>${e.score}</b></li>`).join('') : '<li class="dim">Hali natijalar yo\'q</li>';
  }).catch(() => { $('leaders').innerHTML = '<li class="dim">Server bilan aloqa yo\'q</li>'; });

  // ---------------------------------------------------------------- loop
  const clock = new THREE.Clock(); let t = 0, fpsT = 0, frames2 = 0, mirrorFlip = 0, gaugeT = 0;
  // dynamic resolution: keeps the game smooth on weak / integrated GPUs
  const maxPR = Math.min(devicePixelRatio, settings.quality === 'high' ? 1.25 : 1); let pr = maxPR, slowT = 0;
  function loop() {
    requestAnimationFrame(loop);
    // up to 0.1 s per frame keeps game speed real on slow GPUs; physics is sub-stepped below
    const dt = Math.min(clock.getDelta(), 0.1); t += dt;
    const reportOpen = $('report').classList.contains('show');
    if (touch && touch.active !== (state === 'play' && !reportOpen)) touch.show(state === 'play' && !reportOpen);
    if (state === 'play' && !reportOpen) {
      // one-shot keys
      if (once('Escape') || once('KeyP')) { state = 'pause'; $('pause').classList.add('show'); }
      if (once('KeyC')) { camMode = (camMode + 1) % CAMS.length; chaseInit = false; ui.toast(`Kamera: ${CAM_NAMES[CAMS[camMode]]}`, 'info'); }
      if (once('KeyM')) { settings.mirrors = !settings.mirrors; saveSettings(); }
      if (once('KeyN')) ui.showTags = !ui.showTags;
      if (once('KeyL')) bus.headlights = !bus.headlights;
      if (once('KeyQ')) bus.indicator = bus.indicator === 1 ? 0 : 1;
      if (once('KeyE')) bus.indicator = bus.indicator === -1 ? 0 : -1;
      if (once('KeyX')) bus.hazard = !bus.hazard;
      if (once('KeyT')) missions.skipTime();
      if (once('KeyO')) {
        if (bus.speedKmh() > 3 && !bus.doors) ui.toast('Avval to\'liq to\'xtang!', 'warn');
        else { bus.doors = !bus.doors; audio.door(); if (bus.doors) { bus.parking = true; bus.hazard = false; } }
      }
      if (once('KeyH')) audio.init();
      const input = readInput(dt, bus);
      if (bus.doors) { input.throttle = 0; }
      const steps = Math.ceil(dt / 0.034), h = dt / steps;
      for (let k = 0; k < steps; k++) { for (const e of bus.update(h, k ? { ...input, handbrakeToggle: false } : input, world, { wet: env.wet > 0.4, snow: !!env.weather.snow })) missions.onBusEvent(e); }
      for (const e of traffic.update(dt, env.nightK)) missions.onBusEvent(e);
      missions.update(dt, input);
      // indicators cancel themselves after a turn
      if (bus.indicator && Math.abs(bus.steer) > 0.25) bus._turned = true;
      if (bus.indicator && bus._turned && Math.abs(bus.steer) < 0.05) { bus.indicator = 0; bus._turned = false; }
      audio.update(dt, bus, env, missions.aboardCount(), keys.has('KeyH'), CAMS[camMode] === 'cockpit');
      gaugeT -= dt; if (gaugeT <= 0) { bus.drawGauges(missions.limit || 50); gaugeT = 0.1; } // dashboard texture at 10 Hz
      ui.update(dt, missions, env, students);
    } else if (state === 'pause') {
      if (once('Escape') || once('KeyP')) { state = 'play'; $('pause').classList.remove('show'); }
    } else if (state === 'menu') {
      traffic.update(dt, env.nightK);
      students.update(dt, { showTags: false, jolt: false });
    }
    pressed.clear();
    env.update(dt, missions.time, state === 'menu' ? new THREE.Vector3(world.zones.school.x, 0, world.zones.school.z) : bus.pos, camera);
    bus.setCabinLight(env.daylight ?? 1);
    world.update(t, dt);
    updateCamera(dt, state === 'menu');
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
    const showMirrors = state === 'play' && settings.mirrors && CAMS[camMode] !== 'top';
    if (showMirrors) {
      updateMirrorCams();
      // refresh mirrors on alternate frames to save GPU time
      // refresh one mirror per frame on two of every three frames; reuse this frame's shadow map
      const f = mirrorFlip++ % 3;
      if (f < 2) {
        renderer.shadowMap.autoUpdate = false;
        renderer.setRenderTarget(mirrorRT[f]); renderer.render(scene, mirrorCams[f]); renderer.setRenderTarget(null);
        renderer.shadowMap.autoUpdate = true;
      }
      renderer.autoClear = false; renderer.clearDepth(); renderer.render(overlay, ortho); renderer.autoClear = true;
    }
    // FPS counter
    frames2++; fpsT += dt;
    if (fpsT > 1) {
      const f = frames2 / fpsT; $('fps').textContent = `${Math.round(f)} FPS · ${Math.round(pr * 100)}%`;
      if (f < 28 && pr > 0.55) { slowT++; if (slowT >= 2) { pr = Math.max(0.55, pr - 0.15); renderer.setPixelRatio(pr); slowT = 0; } }
      else if (f > 50 && pr < maxPR) { pr = Math.min(maxPR, pr + 0.1); renderer.setPixelRatio(pr); slowT = 0; } else slowT = 0;
      frames2 = 0; fpsT = 0;
    }
  }
  loop();
  window.__game = { world, bus, env, traffic, students, missions, ui, audio, camera, renderer, scene };
}

boot().catch((e) => {
  console.error(e);
  $('load-text').textContent = `Xatolik: ${e.message}`;
  $('load-text').classList.add('err');
});
