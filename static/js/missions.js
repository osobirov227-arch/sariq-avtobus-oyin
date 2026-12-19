// Daily schedule, objectives, traffic rules, fines, pay, reputation and saving.
import * as THREE from 'three';

export const DAYS = ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'];
const TIME_SCALE = 0.1; // game minutes per real second (1 real s = 6 game s)
const hm = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
export const fmtTime = (min) => { const m = ((min % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`; };
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

const PHASE_TEXT = {
  pickup: ['Ertalabki yig\'ish', 'O\'quvchilarni uylaridan oling. Bekatda to\'xtang va O bilan eshikni oching.'],
  toSchool: ['Maktabga', 'Hamma avtobusda. 08:00 gacha maktab bekatiga yetib boring.'],
  midday: ['Bo\'sh vaqt', 'Darslar 14:30 da tugaydi. Zapravka/moykaga boring yoki T bilan vaqtni o\'tkazing.'],
  afternoonPickup: ['Darslar tugadi', 'Maktab bekatida o\'quvchilarni oling.'],
  dropoff: ['Uylarga tarqatish', 'Har bir o\'quvchini o\'z uyi oldidagi bekatda tushiring.'],
  toDepot: ['Depoga qaytish', 'Avtobusni depoga qo\'ying va F bilan kunni yakunlang.'],
  tripPickup: ['Tog\' sayohati', 'Dam olish kuni! O\'quvchilarni uylaridan yig\'ing.'],
  toDest: ['Tog\'ga yo\'l', 'Shimoldagi serpantin yo\'l bo\'ylab manzilga boring. Tezlik 40 km/soat.'],
  tripStay: ['Sayohat', 'Bolalar dam olmoqda. Kuting yoki T bilan vaqtni o\'tkazing.'],
  tripBoard: ['Qaytish', 'O\'quvchilar bekatda yig\'ilmoqda. Ularni oling.'],
  done: ['Kun yakunlandi', ''],
};

export class Missions {
  constructor(o) {
    Object.assign(this, o);
    this.econ = this.cfg.economy; this.sched = this.cfg.schedule;
    this.career = this.newCareer();
    this.time = hm(this.sched.dayStart); this.phase = 'pickup';
    this.cool = {}; this.speedT = 0; this.refuel = false; this.washT = 0; this.paused = false;
  }

  newCareer() { return { name: 'Haydovchi', day: 1, money: this.cfg.economy.startMoney, reputation: 4.0, xp: 0, delivered: 0, fuel: 70, dirt: 0.08, damage: 0, history: [] }; }
  get weekday() { return (this.career.day - 1) % 7; }
  get isTrip() { return this.weekday >= 5; }
  get payMult() { return 0.6 + this.career.reputation * 0.12; }
  aboardCount() { return this.students.aboard.length; }

  // ------------------------------------------------------------- day start
  startDay() {
    const c = this.career, z = this.world.zones, bus = this.bus;
    const r = rng(c.day * 977 + 13), roll = r();
    this.env.setWeather(roll < 0.5 ? 'clear' : roll < 0.7 ? 'cloudy' : roll < 0.84 ? 'rain' : roll < 0.91 ? 'fog' : 'snow');
    // winter gear on snowy days for everyone walking around
    const snowy = !!this.env.weather.snow, st = this.students;
    for (const s of st.list) { s.person.setWinter(snowy); s.parent.setWinter(snowy); }
    st.teacher.setWinter(snowy);
    for (const pd of this.traffic?.peds || []) pd.p.setWinter(snowy);
    this.time = this.isTrip ? hm(this.sched.tripStart) - 10 : hm(this.sched.dayStart);
    bus.place(z.depot.start.x, z.depot.start.z, z.depot.heading);
    bus.fuel = c.fuel; bus.dirt = c.dirt; bus.damage = c.damage; bus.engineOn = bus.fuel > 0; bus.doors = false; bus.doorAnim = 0;
    bus.headlights = this.time < 7 * 60 || this.env.kind !== 'clear';
    this.tripZone = null;
    if (this.isTrip) {
      const zone = this.weekday === 5 ? z.summit : z.lake;
      this.tripZone = { ...zone, spots: this.weekday === 5 ? this.world.campSpots : this.world.lakeSpots, name: this.weekday === 5 ? 'Oltin Cho\'qqi' : 'Moviy Ko\'l' };
    }
    this.students.resetForDay(this.isTrip ? 'trip' : 'school', this.time);
    this.phase = this.isTrip ? 'tripPickup' : 'pickup';
    this.stats = { earned: 0, fines: [], comfortHits: 0, comfortChecks: 0, late: 0, delivered: 0, missed: 0, fuelCost: 0, washCost: 0, startOdo: bus.odometer, collisions: 0 };
    this.cool = {}; this.speedT = 0; this.refuel = false; this.washT = 0; this.lateAt = undefined; this.stayUntil = 0;
    this.ui.dayBanner(`${c.day}-kun · ${DAYS[this.weekday]}`, this.isTrip ? `Dam olish kuni: ${this.tripZone.name}ga sayohat` : 'Maktab kuni', this.env.weather);
  }

  // ------------------------------------------------------------- per frame
  update(dt, input) {
    const bus = this.bus;
    this.time += dt * TIME_SCALE;
    if (this.phase === 'pickup' || this.phase === 'tripPickup') this.students.morningRelease(this.time);
    // students & their events
    const evs = this.students.update(dt, { showTags: this.ui.showTags, jolt: this.joltT > 0 });
    this.joltT = Math.max(0, (this.joltT || 0) - dt);
    for (const e of evs) this.onStudentEvent(e);
    this.checkRules(dt);
    this.services(dt, input);
    this.advancePhase();
    // amber pre-warning lights when slowing for a stop
    const tgt = this.target();
    bus.preWarn = !!(tgt && tgt.stop && !bus.doors && bus.pos.distanceTo(new THREE.Vector3(tgt.x, 0, tgt.z)) < 60 && bus.speedKmh() < 40);
    bus.passengers = this.aboardCount();
    if (this.time > 19 * 60 && !bus.headlights) { bus.headlights = true; this.ui.toast('Faralar yoqildi', 'info'); }
  }

  onStudentEvent(e) {
    const s = e.s;
    if (e.type === 'boarded') {
      s.dest = { pickup: 'school', afternoonPickup: 'home', tripPickup: 'trip', tripBoard: 'home', toSchool: 'school', dropoff: 'home', toDest: 'trip' }[this.phase] || 'home';
      s.tripZone = this.tripZone;
      this.ui.toast(`${s.name} avtobusga chiqdi`, 'good'); this.audio.tone(880, 0.12, 0.1);
    } else if (e.type === 'exited') {
      this.ui.toast(`${s.name} tushdi`, 'info');
    } else if (e.type === 'delivered') {
      const pay = this.econ.payPerStudent * (this.isTrip ? 1 : 0.5) * this.payMult;
      this.stats.earned += pay; this.stats.delivered++; this.career.delivered++;
      this.ui.toast(e.where === 'school' ? `${s.name} maktabga kirdi  +$${pay.toFixed(0)}` : `${s.name} uyiga yetdi  +$${pay.toFixed(0)}`, 'good');
      this.audio.good();
    } else if (e.type === 'standing') {
      this.fine('standingStudent', `${s.name} o'tirmasdan harakatlandingiz!`);
    } else if (e.type === 'missed') {
      this.stats.missed++; this.ui.toast(`${s.name} ga yetib kelishni kutmadingiz!`, 'bad'); this.audio.bad();
    }
  }

  fine(key, text, cooldown = 6) {
    if ((this.cool[key] || 0) > performance.now()) return;
    this.cool[key] = performance.now() + cooldown * 1000;
    const amt = this.econ.fines[key] || 20;
    this.stats.fines.push({ text, amt });
    this.ui.toast(`JARIMA $${amt}: ${text}`, 'bad'); this.audio.bad();
  }

  checkRules(dt) {
    const bus = this.bus, kmh = bus.speedKmh();
    const limit = this.world.speedLimitAt(bus.pos.x, bus.pos.z);
    this.limit = limit;
    if (kmh > limit + 5) { this.speedT += dt; if (this.speedT > 3) { this.fine('speeding', `Tezlik oshirildi: ${kmh.toFixed(0)} / ${limit} km/soat`, 12); this.speedT = 0; } }
    else this.speedT = Math.max(0, this.speedT - dt);
    if (bus.doorAnim > 0.3 && kmh > 6) this.fine('doorsOpenDriving', 'Eshik ochiq holda harakatlandingiz!', 10);
    // comfort with passengers aboard
    if (this.aboardCount() > 0 && kmh > 2) {
      this.stats.comfortChecks += dt;
      const aL = Math.abs(bus.aLong), aT = Math.abs(bus.aLat);
      if (aL > 3.0 || aT > 2.8) {
        this.stats.comfortHits += dt;
        if ((this.cool.comfort || 0) < performance.now()) { this.cool.comfort = performance.now() + 5000; this.ui.toast(aL > 3 ? 'Keskin tormoz! Bolalar silkinib ketdi' : 'Burilishda sekinroq! Bolalar qiynalmoqda', 'warn'); this.joltT = 0.6; }
      }
    }
  }

  // collisions & red lights come from bus / traffic
  onBusEvent(e) {
    if (e.type === 'collision') {
      this.stats.collisions++;
      this.audio.crash();
      if (e.obj && e.obj.car) this.traffic.onCarHit(e.obj.car);
      this.fine('collision', e.tag === 'car' ? 'Mashina bilan to\'qnashuv!' : 'To\'siqqa urildingiz!', 2);
    } else if (e.type === 'redLight') this.fine('redLight', 'Qizil chiroqqa o\'tdingiz!', 5);
    else if (e.type === 'fuelEmpty') { this.ui.toast('Yoqilg\'i tugadi! Motor o\'chdi. (Evakuator: $80)', 'bad'); }
    else if (e.type === 'info') this.ui.toast(e.text, 'info');
  }

  inZone(z, r = z.r) { return Math.hypot(this.bus.pos.x - z.x, this.bus.pos.z - z.z) < r; }
  stopped() { return Math.abs(this.bus.v) < 0.3; }

  hint() {
    const z = this.world.zones;
    if (this.inZone(z.fuel) && this.stopped()) return this.refuel ? 'Yoqilg\'i quyilmoqda... (F — to\'xtatish)' : `F — Yoqilg'i quyish (${this.econ.fuelPricePerLiter} $/L)`;
    if (this.inZone(z.wash) && this.stopped()) return this.washT > 0 ? 'Yuvilmoqda...' : `F — Avtobusni yuvish ($${this.econ.washPrice})`;
    if (this.phase === 'toDepot' && this.inZone(z.depot, 14) && this.stopped()) return 'F — Kunni yakunlash';
    if (!this.bus.engineOn && this.bus.fuel <= 0) return 'R — Evakuator chaqirish ($80)';
    if (this.canSkip()) return 'T — Vaqtni o\'tkazish';
    const tgt = this.target();
    if (tgt && tgt.stop && this.stopped() && !this.bus.doors && this.bus.pos.distanceTo(new THREE.Vector3(tgt.x, 0, tgt.z)) < 12) return 'O — Eshikni ochish';
    // beginner hints for the first days
    if (this.bus.doors && this.stopped() && this.doorsDone()) return 'O — Eshikni yopib, yo\'lga chiqing';
    if (this.career.day <= 2 && !this.bus.doors && (this.phase === 'pickup' || this.phase === 'tripPickup') && this.bus.odometer - (this.stats?.startOdo ?? 0) < 40)
      return 'W — gaz, S — tormoz, A/D — rul · Xaritadagi sariq chiziqqa ergashing';
    return '';
  }

  // doors are open but nobody is getting on or off here any more
  doorsDone() {
    const st = this.students, door = st.doorWorld();
    if (st.doorBusy > 0) return false;
    for (const s of st.list) {
      if (['toBus', 'climbing', 'aisle', 'aisleOut', 'climbDown'].includes(s.state)) return false;
      if (s.state === 'seated' && st.stopMatches(s, door)) return false;
      if (s.state === 'waiting' && s.shouldBoard && Math.hypot(s.person.group.position.x - door.x, s.person.group.position.z - door.z) < 9) return false;
      // still walking out of the house to this stop
      if (s.state === 'walking' && s.after === 'waiting' && Math.hypot(s.house.wait.x - door.x, s.house.wait.z - door.z) < 12) return false;
    }
    return true;
  }

  services(dt, input) {
    const bus = this.bus, z = this.world.zones;
    if (input.interact) {
      if (this.inZone(z.fuel) && this.stopped()) { this.refuel = !this.refuel; if (this.refuel) bus.engineOn = false; else bus.engineOn = bus.fuel > 0; }
      else if (this.inZone(z.wash) && this.stopped() && this.washT <= 0) {
        if (this.career.money + this.stats.earned < this.econ.washPrice) this.ui.toast('Pul yetarli emas', 'bad');
        else { this.washT = 5; this.stats.washCost += this.econ.washPrice; this.ui.toast('Avtomoyka ishga tushdi', 'info'); this.audio.burst({ freq: 1200, dur: 4.5, gain: 0.15, q: 0.4 }); }
      } else if (this.phase === 'toDepot' && this.inZone(z.depot, 14) && this.stopped()) this.endDay();
    }
    if (input.tow && !bus.engineOn && bus.fuel <= 0) { bus.fuel = 25; bus.engineOn = true; this.stats.fines.push({ text: 'Evakuator va 25 L yoqilg\'i', amt: 80 }); this.ui.toast('Evakuator 25 L yoqilg\'i olib keldi (-$80)', 'warn'); }
    if (this.refuel) {
      if (!this.inZone(z.fuel) || !this.stopped() || bus.fuel >= bus.tank) { this.refuel = false; bus.engineOn = true; this.ui.toast(`Bak: ${Math.round(bus.fuel)} L`, 'info'); }
      else { const add = Math.min(bus.tank - bus.fuel, 9 * dt); bus.fuel += add; this.stats.fuelCost += add * this.econ.fuelPricePerLiter; if (Math.random() < dt * 3) this.audio.pump(); }
    }
    if (this.washT > 0) {
      this.washT -= dt; this.world.washSpin = 1;
      bus.dirt = Math.max(0, bus.dirt - dt * 0.25);
      if (this.washT <= 0) { this.world.washSpin = 0; bus.dirt = 0; this.ui.toast('Avtobus toza!', 'good'); }
    }
  }

  canSkip() { return (this.phase === 'midday' && this.time < hm(this.sched.schoolEnd) - 5) || (this.phase === 'tripStay' && this.time < this.stayUntil - 2); }
  skipTime() {
    if (!this.canSkip()) return;
    if (this.phase === 'midday') this.time = hm(this.sched.schoolEnd) - 3;
    else this.time = this.stayUntil - 1;
    this.env.lastEnv = -999;
    this.ui.toast(`Vaqt o'tkazildi: ${fmtTime(this.time)}`, 'info');
  }

  advancePhase() {
    const st = this.students, n = st.list.length, aboard = this.aboardCount();
    const isAboard = (s) => ['seated', 'aisle', 'climbing', 'aisleOut'].includes(s.state);
    // collected = on the bus or already dropped at the destination (driver may drop some early)
    const collectedOut = st.list.every((s) => isAboard(s) || s.state === 'away' || s.state === 'wander' || (s.state === 'walking' && (s.after === 'wander' || s.after === 'enterSchool')));
    const collectedBack = st.list.every((s) => isAboard(s) || (s.delivered && (s.state === 'home' || s.state === 'walking')));
    const set = (p) => { this.phase = p; const t = PHASE_TEXT[p]; if (t) this.ui.toast(t[0], 'phase'); };
    switch (this.phase) {
      case 'pickup': if (collectedOut) set('toSchool'); break;
      case 'toSchool': if (st.list.every((s) => s.state === 'away')) {
        this.stats.late = Math.max(0, Math.round(this.lateAt ?? this.time) - hm(this.sched.schoolStart));
        if (this.stats.late > 0) this.stats.fines.push({ text: `Maktabga ${this.stats.late} daqiqa kechikish`, amt: this.stats.late * this.econ.lateFinePerMinute });
        set('midday');
      } else if (this.lateAt === undefined && st.list.some((s) => s.state === 'away' || (s.dest === 'school' && s.state === 'walking'))) this.lateAt = this.time; break;
      case 'midday': if (this.time >= hm(this.sched.schoolEnd)) { st.releaseFromSchool(); this.audio.bell(); set('afternoonPickup'); } break;
      case 'afternoonPickup': if (collectedBack) set('dropoff'); break;
      case 'dropoff': if (st.list.every((s) => s.state === 'home' && s.delivered)) set('toDepot'); break;
      case 'tripPickup': if (collectedOut) set('toDest'); break;
      case 'toDest': if (st.list.every((s) => s.state === 'wander' || (s.state === 'walking' && s.after === 'wander'))) { this.stayUntil = this.time + this.sched.tripStayMinutes; set('tripStay'); } break;
      case 'tripStay': if (this.time >= this.stayUntil) { st.gatherTrip(this.tripZone); set('tripBoard'); } break;
      case 'tripBoard': if (collectedBack) set('dropoff'); break;
      default: break;
    }
  }

  // current navigation target {x,z,label,stop}
  target() {
    const bus = this.bus, z = this.world.zones, st = this.students;
    const nearest = (list, key) => { let best = null, bd = 1e9; for (const s of list) { const p = key(s); const d = Math.hypot(p.x - bus.pos.x, p.z - bus.pos.z); if (d < bd) { bd = d; best = s; } } return best; };
    switch (this.phase) {
      case 'pickup': case 'tripPickup': {
        const s = nearest(st.list.filter((q) => !['seated', 'aisle', 'climbing'].includes(q.state)), (q) => q.house.stop);
        return s ? { x: s.house.stop.x, z: s.house.stop.z, label: `${s.name} bekati`, stop: true, s } : null;
      }
      case 'toSchool': case 'afternoonPickup': return { x: z.school.x, z: z.school.z, label: 'Maktab bekati', stop: true };
      case 'midday': return bus.fuel < bus.tank * 0.4 ? { x: z.fuel.x, z: z.fuel.z, label: 'Zapravka' } : bus.dirt > 0.45 ? { x: z.wash.x, z: z.wash.z, label: 'Avtomoyka' } : { x: z.school.x, z: z.school.z, label: 'Maktab bekati', stop: true };
      case 'dropoff': {
        const s = nearest(st.list.filter((q) => q.dest === 'home' && ['seated', 'aisle', 'climbing'].includes(q.state)), (q) => q.house.stop);
        return s ? { x: s.house.stop.x, z: s.house.stop.z, label: `${s.name} uyi`, stop: true, s } : null;
      }
      case 'toDest': case 'tripStay': case 'tripBoard': return { x: this.tripZone.x, z: this.tripZone.z, label: this.tripZone.name, stop: true };
      case 'toDepot': return { x: z.depot.x, z: z.depot.z, label: 'Avtobus parki' };
      default: return null;
    }
  }
  objective() { const t = PHASE_TEXT[this.phase] || ['', '']; return { title: t[0], text: t[1] }; }

  // ------------------------------------------------------------- day end
  endDay() {
    if (this.phase === 'done') return;
    this.phase = 'done';
    const s = this.stats, c = this.career, bus = this.bus, e = this.econ;
    const comfort = s.comfortChecks > 0 ? Math.max(0, 100 - (s.comfortHits / s.comfortChecks) * 400) : 100;
    const bonus = [];
    if (!this.isTrip && s.late === 0) bonus.push({ text: 'Maktabga o\'z vaqtida', amt: e.onTimeBonus });
    if (comfort >= 85) bonus.push({ text: `Silliq haydash (${comfort.toFixed(0)}%)`, amt: 20 });
    if (bus.dirt < 0.35) bonus.push({ text: 'Toza avtobus', amt: 10 });
    if (s.fines.length === 0) bonus.push({ text: 'Jarimasiz kun', amt: 25 });
    const fineSum = s.fines.reduce((a, f) => a + f.amt, 0), bonusSum = bonus.reduce((a, b) => a + b.amt, 0);
    const net = s.earned + bonusSum - fineSum - s.fuelCost - s.washCost;
    let rep = 0.15 - s.fines.length * 0.12 - s.missed * 0.1 - (bus.dirt > 0.6 ? 0.2 : 0) - (bus.damage > 40 ? 0.2 : 0) + (comfort > 85 ? 0.1 : comfort < 50 ? -0.2 : 0) - s.late * 0.02;
    c.reputation = Math.min(5, Math.max(0, c.reputation + rep));
    c.money += net; c.xp += Math.max(0, Math.round(net));
    c.fuel = bus.fuel; c.dirt = bus.dirt; c.damage = bus.damage;
    const km = (bus.odometer - s.startOdo) / 1000;
    const report = { day: c.day, weekday: DAYS[this.weekday], trip: this.isTrip, earned: s.earned, bonus, fines: s.fines, fuelCost: s.fuelCost, washCost: s.washCost, net, comfort, rep, reputation: c.reputation, money: c.money, km, delivered: s.delivered, damage: bus.damage, repairCost: Math.round(bus.damage * e.repairPerPoint) };
    c.history.push({ day: c.day, net: Math.round(net), rep: +c.reputation.toFixed(2) });
    this.save();
    const entry = { name: c.name, day: c.day, score: Math.round(net * 10 + comfort * 2), earned: net };
    // also kept on the device, so phones without the server still have a results table
    try { const b = JSON.parse(localStorage.getItem('sariqAvtobusBoard') || '[]'); b.push(entry); b.sort((x, y) => y.score - x.score); localStorage.setItem('sariqAvtobusBoard', JSON.stringify(b.slice(0, 20))); } catch { /* ignore */ }
    fetch('api/leaderboard', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry) }).catch(() => {});
    this.ui.showReport(report, {
      repair: () => { if (c.money >= report.repairCost) { c.money -= report.repairCost; c.damage = 0; bus.damage = 0; this.save(); return true; } return false; },
      next: () => { c.day++; this.save(); this.startDay(); },
    });
  }

  async save() {
    const data = { ...this.career, fuel: this.bus.fuel, dirt: this.bus.dirt, damage: this.bus.damage };
    try { localStorage.setItem('sariqAvtobusCareer', JSON.stringify(data)); } catch { /* ignore */ }
    try { await fetch('api/save/career', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); } catch { /* offline */ }
  }
  async load() {
    let data = null;
    try { const r = await fetch('api/save/career'); if (r.ok) data = await r.json(); } catch { /* offline */ }
    if (!data) { try { data = JSON.parse(localStorage.getItem('sariqAvtobusCareer')); } catch { data = null; } }
    if (data && data.day) { this.career = { ...this.newCareer(), ...data }; return true; }
    return false;
  }
  reset() { this.career = this.newCareer(); fetch('api/save/career', { method: 'DELETE' }).catch(() => {}); try { localStorage.removeItem('sariqAvtobusCareer'); } catch { /* ignore */ } }
}
