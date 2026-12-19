// HUD: speedometer, minimap with GPS route, objective card, toasts, banners and the day report.
import * as THREE from 'three';
import { ROADS, ROAD_W } from './world.js';
import { fmtTime, DAYS } from './missions.js';

const $ = (id) => document.getElementById(id);
const MAP = { x0: -420, z0: -1750, w: 840, h: 2200, s: 1 }; // base minimap canvas: 1 px per metre

export class UI {
  constructor(world, bus) {
    this.world = world; this.bus = bus; this.showTags = true;
    this.toasts = $('toasts'); this.routeT = 0; this.route = null; this.gaugeT = 0;
    this.speedo = $('speedo'); this.sctx = this.speedo.getContext('2d');
    this.mini = $('minimap'); this.mctx = this.mini.getContext('2d');
    this.buildMapBase();
    this.last = {};
  }

  // ---------------------------------------------------------- minimap base
  buildMapBase() {
    const c = document.createElement('canvas'); c.width = MAP.w; c.height = MAP.h;
    const g = c.getContext('2d'), X = (x) => x - MAP.x0, Z = (z) => z - MAP.z0;
    g.fillStyle = '#20301f'; g.fillRect(0, 0, c.width, c.height);
    // terrain shading from the heightmap
    const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
    for (let py = 0; py < c.height; py += 2) for (let px = 0; px < c.width; px += 2) {
      const h = this.world.heightAt(px + MAP.x0, py + MAP.z0);
      const k = Math.min(1, Math.max(0, h / 260));
      const r = 34 + k * 70, gg = 50 + k * 50, b = 32 + k * 48;
      for (let oy = 0; oy < 2; oy++) for (let ox = 0; ox < 2; ox++) { const i = ((py + oy) * c.width + px + ox) * 4; d[i] = r; d[i + 1] = gg; d[i + 2] = b; d[i + 3] = 255; }
    }
    g.putImageData(img, 0, 0);
    // town blocks
    g.fillStyle = '#2e3b2c';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) g.fillRect(X(ROADS[i]) + 5, Z(ROADS[j]) + 5, 110, 110);
    // houses
    for (const h of this.world.houses) { g.fillStyle = '#8a7f72'; g.fillRect(X(h.door.x) - 5, Z(h.door.z) - 5, 10, 10); }
    // mountain road
    const m = this.world.mtn;
    g.strokeStyle = '#d9d2c3'; g.lineWidth = 9; g.lineJoin = 'round'; g.lineCap = 'round';
    g.beginPath(); m.pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Z(p.z)) : g.moveTo(X(p.x), Z(p.z)))); g.stroke();
    // town roads
    g.strokeStyle = '#e8e4da'; g.lineWidth = ROAD_W;
    for (const r of ROADS) {
      g.beginPath(); g.moveTo(X(r), Z(ROADS[0])); g.lineTo(X(r), Z(ROADS[4])); g.stroke();
      g.beginPath(); g.moveTo(X(ROADS[0]), Z(r)); g.lineTo(X(ROADS[4]), Z(r)); g.stroke();
    }
    // lake
    if (this.world.zones.lake) { const l = this.world.zones.lake.wait; g.fillStyle = '#3d7fb0'; g.beginPath(); g.ellipse(X(l.x) + 40, Z(l.z), 55, 35, 0, 0, Math.PI * 2); g.fill(); }
    this.mapBase = c;
    this.icons = [
      ['school', '🏫'], ['fuel', '⛽'], ['wash', '🧽'], ['depot', '🅿️'], ['lake', '🏞️'], ['summit', '⛰️'],
    ].filter(([k]) => this.world.zones[k]).map(([k, e]) => ({ z: this.world.zones[k], e }));
  }

  drawMinimap(target, students, dt) {
    const g = this.mctx, W = this.mini.width, H = this.mini.height, bus = this.bus;
    const onMtn = bus.pos.z < -300, scale = onMtn ? 0.55 : 0.9;
    g.save(); g.clearRect(0, 0, W, H);
    g.beginPath(); g.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#1b261a'; g.fillRect(0, 0, W, H);
    g.translate(W / 2, H / 2 + 30); g.rotate(bus.heading + Math.PI); g.scale(scale, scale);
    g.translate(-(bus.pos.x - MAP.x0), -(bus.pos.z - MAP.z0));
    g.drawImage(this.mapBase, 0, 0);
    const X = (x) => x - MAP.x0, Z = (z) => z - MAP.z0;
    // GPS route
    this.routeT -= dt;
    if (target && (this.routeT <= 0 || !this.route)) { const to = new THREE.Vector3(target.x, 0, target.z), dx = Math.abs(to.x - bus.pos.x), dz = Math.abs(to.z - bus.pos.z);
      // same street and close: drive straight there instead of detouring through junctions
      const near = Math.hypot(dx, dz) < 80;
      this.route = near || ((dx < 7 || dz < 7) && dx + dz < 240 && bus.pos.z > -250) ? { pts: [bus.pos.clone(), to], len: near ? Math.hypot(dx, dz) : dx + dz } : this.world.route(bus.pos.clone(), to, bus.forward()); this.routeT = 0.7; }
    if (!target) this.route = null;
    if (this.route) {
      g.strokeStyle = 'rgba(255,199,44,0.95)'; g.lineWidth = 5 / scale; g.lineJoin = 'round'; g.setLineDash([]);
      g.beginPath(); this.route.pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Z(p.z)) : g.moveTo(X(p.x), Z(p.z)))); g.stroke();
    }
    // students waiting
    for (const s of students) {
      if (!s.person.group.visible || s.person.group.parent !== this.world.scene) continue;
      const p = s.person.group.position; g.fillStyle = '#4fc3f7'; g.beginPath(); g.arc(X(p.x), Z(p.z), 4 / scale, 0, Math.PI * 2); g.fill();
    }
    // icons (kept upright)
    g.font = `${18 / scale}px "Segoe UI Emoji", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const ic of this.icons) { g.save(); g.translate(X(ic.z.x), Z(ic.z.z)); g.rotate(-(bus.heading + Math.PI)); g.fillText(ic.e, 0, 0); g.restore(); }
    if (target) {
      g.save(); g.translate(X(target.x), Z(target.z)); g.rotate(-(bus.heading + Math.PI));
      g.fillStyle = '#ff5252'; g.strokeStyle = '#fff'; g.lineWidth = 2 / scale;
      g.beginPath(); g.arc(0, -10 / scale, 7 / scale, Math.PI, 0); g.lineTo(0, 4 / scale); g.closePath(); g.fill(); g.stroke(); g.restore();
    }
    g.restore();
    // bus arrow (always centre, pointing up)
    g.save(); g.translate(W / 2, H / 2 + 30);
    g.fillStyle = '#ffc72c'; g.strokeStyle = '#111'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, -11); g.lineTo(8, 9); g.lineTo(0, 4); g.lineTo(-8, 9); g.closePath(); g.fill(); g.stroke(); g.restore();
    // north marker
    const a = bus.heading + Math.PI, nx = W / 2 + Math.sin(-a) * -(W / 2 - 14), ny = H / 2 + Math.cos(-a) * -(H / 2 - 14);
    g.fillStyle = '#fff'; g.font = 'bold 12px Inter, "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.beginPath(); g.arc(nx, ny, 9, 0, Math.PI * 2); g.fillStyle = 'rgba(0,0,0,.6)'; g.fill(); g.fillStyle = '#ff6b6b'; g.fillText('N', nx, ny + 0.5);
    g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 2; g.beginPath(); g.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); g.stroke();
    return this.route ? this.route.len : null;
  }

  // ---------------------------------------------------------- speedometer
  drawSpeedo(limit) {
    const g = this.sctx, W = this.speedo.width, H = this.speedo.height, bus = this.bus, cx = W / 2, cy = H / 2 + 6, R = W / 2 - 14;
    const kmh = bus.speedKmh(), max = 100, a0 = Math.PI * 0.75, span = Math.PI * 1.5;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(10,13,18,.78)'; g.beginPath(); g.arc(cx, cy, R + 10, 0, Math.PI * 2); g.fill();
    // rpm ring
    const rf = Math.min(1, bus.rpm / 2800);
    g.lineCap = 'round'; g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,.08)'; g.beginPath(); g.arc(cx, cy, R + 3, a0, a0 + span); g.stroke();
    g.strokeStyle = rf > 0.85 ? '#ff5252' : '#4fc3f7'; g.beginPath(); g.arc(cx, cy, R + 3, a0, a0 + span * rf); g.stroke();
    // limit zone
    g.lineWidth = 8; g.strokeStyle = 'rgba(255,82,82,.55)'; g.beginPath(); g.arc(cx, cy, R - 8, a0 + span * Math.min(1, limit / max), a0 + span); g.stroke();
    // ticks
    for (let v = 0; v <= max; v += 5) {
      const a = a0 + span * v / max, big = v % 10 === 0, r1 = R - (big ? 18 : 12);
      g.strokeStyle = big ? '#e9edf2' : 'rgba(233,237,242,.45)'; g.lineWidth = big ? 2.5 : 1.5; g.lineCap = 'butt';
      g.beginPath(); g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.lineTo(cx + Math.cos(a) * (R - 4), cy + Math.sin(a) * (R - 4)); g.stroke();
      if (big && v % 20 === 0) { g.fillStyle = '#c9d1db'; g.font = '600 13px Inter, "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(v, cx + Math.cos(a) * (R - 32), cy + Math.sin(a) * (R - 32)); }
    }
    // needle
    const an = a0 + span * Math.min(1.05, kmh / max);
    g.save(); g.translate(cx, cy); g.rotate(an); g.fillStyle = '#ffc72c'; g.shadowColor = 'rgba(255,199,44,.7)'; g.shadowBlur = 10;
    g.beginPath(); g.moveTo(-10, -3); g.lineTo(R - 10, -1); g.lineTo(R - 10, 1); g.lineTo(-10, 3); g.closePath(); g.fill(); g.restore();
    g.fillStyle = '#0c0f14'; g.beginPath(); g.arc(cx, cy, 30, 0, Math.PI * 2); g.fill(); g.strokeStyle = 'rgba(255,255,255,.15)'; g.lineWidth = 1; g.stroke();
    g.fillStyle = kmh > limit + 5 ? '#ff6b6b' : '#fff'; g.font = '700 26px Inter, "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(Math.round(kmh), cx, cy - 2);
    g.fillStyle = '#8b96a5'; g.font = '600 10px Inter, "Segoe UI", sans-serif'; g.fillText('km/soat', cx, cy + 17);
    // gear
    const gear = bus.parking && kmh < 1 ? 'P' : bus.reverse ? 'R' : `D${bus.gear}`;
    g.fillStyle = gear === 'P' ? '#ff6b6b' : gear === 'R' ? '#ffb74d' : '#69f0ae'; g.font = '800 18px Inter, "Segoe UI", sans-serif'; g.fillText(gear, cx, cy + R * 0.62);
  }

  // ---------------------------------------------------------- per-frame HUD
  update(dt, m, env, students) {
    const bus = this.bus, c = m.career, tgt = m.target(), obj = m.objective();
    const set = (id, v) => { if (this.last[id] !== v) { this.last[id] = v; $(id).innerHTML = v; } };
    set('hud-time', fmtTime(m.time));
    set('hud-day', `${c.day}-kun · ${DAYS[m.weekday]}`);
    set('hud-weather', `${env.weather.icon} ${env.weather.name}`);
    set('hud-money', `$${Math.round(c.money + m.stats.earned - m.stats.fuelCost - m.stats.washCost).toLocaleString('en-US')}`);
    const stars = Math.round(c.reputation * 2) / 2;
    set('hud-rep', '★'.repeat(Math.floor(stars)) + (stars % 1 ? '⯪' : '') + '<span class="dim">' + '★'.repeat(5 - Math.ceil(stars)) + '</span>');
    set('obj-title', obj.title);
    set('obj-text', obj.text);
    const n = students.list.length, aboard = m.aboardCount();
    set('obj-count', `<b>${aboard}</b>/${n} 🎒`);
    // minimap at ~20 Hz is indistinguishable and much cheaper
    this.mapT = (this.mapT || 0) - dt; this.mapAcc = (this.mapAcc || 0) + dt;
    if (this.mapT <= 0) { this.mapLen = this.drawMinimap(tgt, students.list, this.mapAcc); this.mapT = 0.05; this.mapAcc = 0; }
    const len = this.mapLen;
    set('obj-target', tgt ? `📍 ${tgt.label} · <b>${len > 1000 ? (len / 1000).toFixed(1) + ' km' : Math.round(len || 0) + ' m'}</b>` : '');
    this.gaugeT -= dt;
    if (this.gaugeT <= 0) { this.drawSpeedo(m.limit || 50); this.gaugeT = 1 / 30; }
    set('limit-sign', m.limit || 50);
    $('bar-fuel').style.width = `${(bus.fuel / bus.tank) * 100}%`;
    $('bar-fuel').classList.toggle('low', bus.fuel < bus.tank * 0.2);
    $('bar-dirt').style.width = `${bus.dirt * 100}%`;
    $('bar-dmg').style.width = `${Math.min(100, bus.damage)}%`;
    const flag = (id, on) => $(id).classList.toggle('on', !!on);
    flag('ind-left', (bus.indicator === 1 || bus.hazard) && (bus.blink % 0.8) < 0.4);
    flag('ind-right', (bus.indicator === -1 || bus.hazard) && (bus.blink % 0.8) < 0.4);
    flag('ind-door', bus.doors); flag('ind-park', bus.parking); flag('ind-lights', bus.headlights);
    flag('ind-stop', bus.doorAnim > 0.3); flag('ind-engine', !bus.engineOn);
    const hint = touchHint(m.hint());
    set('hint', hint);
    $('hint').style.opacity = hint ? 1 : 0;
    // speed warning vignette
    document.body.classList.toggle('speeding', bus.speedKmh() > (m.limit || 50) + 5);
  }

  toast(text, kind = 'info') {
    if (kind === 'phase') { this.phaseCard(text); return; }
    const el = document.createElement('div'); el.className = `toast ${kind}`;
    el.innerHTML = `<span class="ti">${{ good: '✔', bad: '⚠', warn: '!', info: 'i' }[kind] || 'i'}</span><span>${text}</span>`;
    this.toasts.prepend(el);
    while (this.toasts.children.length > 5) this.toasts.lastChild.remove();
    setTimeout(() => el.classList.add('out'), 4200); setTimeout(() => el.remove(), 4700);
  }
  phaseCard(text) {
    const el = $('phase'); el.textContent = text; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }
  dayBanner(title, sub, weather) {
    const el = $('banner');
    el.innerHTML = `<div class="b-title">${title}</div><div class="b-sub">${sub}</div><div class="b-w">${weather.icon} ${weather.name}</div>`;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }

  showReport(r, actions) {
    const row = (t, v, cls = '') => `<div class="r-row ${cls}"><span>${t}</span><b>${v}</b></div>`;
    const money = (v) => `${v < 0 ? '−' : '+'}$${Math.abs(v).toFixed(0)}`;
    let h = `<h2>${r.day}-kun yakuni <small>${r.weekday}${r.trip ? ' · Sayohat' : ''}</small></h2>`;
    h += '<div class="r-grid"><div>';
    h += row(`Yetkazilgan o'quvchilar (${r.delivered})`, money(r.earned), 'pos');
    r.bonus.forEach((b) => { h += row(`Bonus: ${b.text}`, money(b.amt), 'pos'); });
    r.fines.forEach((f) => { h += row(`Jarima: ${f.text}`, money(-f.amt), 'neg'); });
    if (r.fuelCost) h += row('Yoqilg\'i', money(-r.fuelCost), 'neg');
    if (r.washCost) h += row('Avtomoyka', money(-r.washCost), 'neg');
    h += row('Kunlik sof daromad', money(r.net), r.net >= 0 ? 'total pos' : 'total neg');
    h += '</div><div class="r-side">';
    h += `<div class="r-stat"><span>Masofa</span><b>${r.km.toFixed(1)} km</b></div>`;
    h += `<div class="r-stat"><span>Qulaylik</span><b>${r.comfort.toFixed(0)}%</b></div>`;
    h += `<div class="r-stat"><span>Obro'</span><b>${r.reputation.toFixed(2)} ★ <small class="${r.rep >= 0 ? 'pos' : 'neg'}">${r.rep >= 0 ? '+' : ''}${r.rep.toFixed(2)}</small></b></div>`;
    h += `<div class="r-stat"><span>Balans</span><b>$${r.money.toFixed(0)}</b></div>`;
    h += `<div class="r-stat"><span>Shikast</span><b>${r.damage.toFixed(0)}%</b></div>`;
    h += '</div></div><div class="r-actions">';
    if (r.damage > 1) h += `<button id="btn-repair" class="ghost">🔧 Ta'mirlash ($${r.repairCost})</button>`;
    h += '<button id="btn-next" class="primary">Keyingi kun ▶</button></div>';
    const el = $('report'); el.querySelector('.card').innerHTML = h; el.classList.add('show');
    document.exitPointerLock?.();
    const rep = $('btn-repair');
    if (rep) rep.onclick = () => { if (actions.repair()) { rep.textContent = '✔ Ta\'mirlandi'; rep.disabled = true; } else this.toast('Pul yetarli emas', 'bad'); };
    $('btn-next').onclick = () => { el.classList.remove('show'); actions.next(); };
  }
}

// On phones the hints name the on-screen buttons instead of keyboard keys.
const TOUCH_KEYS = { F: '⛽', O: '🚪', T: '⏩', R: '🛻' };
function touchHint(h) {
  if (!h || !document.body.classList.contains('touch')) return h;
  if (h.startsWith('W — gaz')) return h.replace('W — gaz, S — tormoz, A/D — rul', 'GAZ va TORMOZ — o\'ngda, rul — chapda');
  return h.replace(/^([FOTR]) —/, (_, k) => `${TOUCH_KEYS[k]} —`).replace('(F — ', '(⛽ — ');
}
