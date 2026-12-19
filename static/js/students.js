// Student AI: leave home, wait at the curb, walk to the bus door, climb in, find a seat,
// get off at the right stop and walk to school / home / around the trip destination.
import * as THREE from 'three';
import { Person, nameTag } from './people.js';

const WALK = 1.35;
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export class Students {
  constructor(scene, world, bus, cfg) {
    this.scene = scene; this.world = world; this.bus = bus;
    this.list = []; this.events = []; this.doorBusy = 0;
    const r = rng(42);
    // pick 12 houses spread over the town (one per block where possible)
    const byBlock = {};
    world.houses.forEach((h) => { (byBlock[h.block.join(',')] ||= []).push(h); });
    const chosen = [];
    const blocks = Object.values(byBlock);
    for (let round = 0; chosen.length < cfg.students.length && round < 6; round++)
      for (const b of blocks) { if (chosen.length >= cfg.students.length) break; const h = b[(round * 4 + 1) % b.length]; if (!chosen.includes(h)) chosen.push(h); }
    cfg.students.forEach((info, i) => {
      const p = new Person({ child: true, gender: info.gender, backpack: true, height: 1.12 + info.grade * 0.05 + r() * 0.06, rand: r });
      const tag = nameTag(info.name); tag.position.y = p.height + 0.35; tag.visible = false; p.group.add(tag);
      const parent = new Person({ child: false, rand: r });
      parent.group.visible = false; scene.add(parent.group);
      p.group.visible = false; scene.add(p.group);
      this.list.push({ ...info, idx: i, house: chosen[i], person: p, tag, parent, state: 'home', dest: null, path: [], seat: null, shouldBoard: false, zone: null, t: 0, wanderT: 0, standingFlag: false, outTime: 0 });
    });
    // teacher at school entrance
    this.teacher = new Person({ child: false, gender: 'f', shirt: '#1d3557', rand: r });
    const e = world.zones.school.entrance; this.teacher.group.position.set(e.x + 2.5, 0.6, e.z - 1.5); this.teacher.group.rotation.y = 0; scene.add(this.teacher.group);
    // bus driver (seated, hidden in cockpit view)
    this.driver = new Person({ child: false, gender: 'm', shirt: '#2f4858', rand: r });
    this.driver.setPose('sit'); bus.body.add(this.driver.group);
    this.driver.group.position.set(bus.driverSeat.x, 1.52 - 0.92 * this.driver.scale, bus.driverSeat.z - 0.05);
    this.driver.arms.forEach((a) => { a.rotation.x = -1.2; });
  }

  get aboard() { return this.list.filter((s) => ['seated', 'aisle', 'climbing', 'aisleOut'].includes(s.state)); }
  get seated() { return this.list.filter((s) => s.state === 'seated'); }

  groundY(x, z) { return this.world.heightAt(x, z) + this.walkLift(x, z); }
  walkLift(x, z) {
    if (Math.abs(x) > 246 || Math.abs(z) > 246) return 0;
    let dx = 1e9, dz = 1e9; for (const r of [-240, -120, 0, 120, 240]) { dx = Math.min(dx, Math.abs(x - r)); dz = Math.min(dz, Math.abs(z - r)); }
    if (dx < 5 || dz < 5) return 0.03;
    if (dx < 8.2 || dz < 8.2) return 0.16;
    return 0;
  }

  // ---------------------------------------------------------- day control
  resetForDay(kind, startMin) {
    const r = rng(startMin * 7 + this.list.length);
    for (const s of this.list) {
      this.detachFromBus(s);
      s.state = 'home'; s.dest = null; s.path = []; s.shouldBoard = false; s.zone = null; s.standingFlag = false;
      s.person.group.visible = false; s.person.setPose('idle'); s.tag.visible = false; s.parent.group.visible = false;
      s.outTime = startMin + 8 + r() * 14;
      s.kind = kind;
      s.delivered = false;
    }
    this.bus.seats.forEach((seat) => { seat.taken = null; });
    this.doorBusy = 0;
  }

  // students leave their houses and walk to the curb at their out time
  morningRelease(time) {
    for (const s of this.list) {
      if (s.state === 'home' && !s.delivered && time >= s.outTime) {
        const h = s.house, p = s.person;
        p.group.visible = true; p.group.position.copy(h.door); p.group.position.y = this.groundY(h.door.x, h.door.z);
        const jitter = (s.idx % 3 - 1) * 0.6;
        const wait = h.wait.clone().addScaledVector(new THREE.Vector3(-h.n.z, 0, h.n.x), jitter);
        this.walk(s, [new THREE.Vector3(h.door.x, 0, h.door.z + (wait.z - h.door.z) * 0.5), wait], 'waiting');
        s.shouldBoard = true; s.zone = { type: 'house', id: h.id }; s.waitPos = wait;
        s.parent.group.visible = true; s.parent.group.position.copy(h.door); s.parent.group.position.y = this.groundY(h.door.x, h.door.z);
        s.parent.group.rotation.y = Math.atan2(-h.n.x, -h.n.z); s.parent.wave(4); s.parentHide = 7;
      }
    }
  }

  // afternoon: everybody comes out of school to the bus stop
  releaseFromSchool() {
    const z = this.world.zones.school;
    this.list.forEach((s, i) => {
      if (s.state !== 'away') return;
      const p = s.person; p.group.visible = true;
      p.group.position.set(z.entrance.x + (i % 4 - 1.5) * 0.8, 0, z.entrance.z);
      const wait = z.wait.clone().add(new THREE.Vector3((i - 5.5) * 0.85, 0, (i % 2) * 0.7));
      this.walk(s, [new THREE.Vector3(wait.x, 0, wait.z - 8), wait], 'waiting');
      s.shouldBoard = true; s.zone = { type: 'school' }; s.waitPos = wait; s.delay = i * 0.6;
    });
  }

  // trip: gather at the destination's waiting point
  gatherTrip(zone) {
    this.list.forEach((s, i) => {
      // recall everyone at the site, including children walking between spots
      if (s.state !== 'wander' && !(s.state === 'walking' && s.after === 'wander')) return;
      const wait = zone.wait.clone().add(new THREE.Vector3((i % 6 - 2.5) * 0.8, 0, Math.floor(i / 6) * 0.8 - 0.4));
      this.walk(s, [wait], 'waiting'); s.shouldBoard = true; s.zone = { type: 'trip' }; s.waitPos = wait;
    });
  }

  // ---------------------------------------------------------- helpers
  walk(s, pts, then) { s.path = pts.map((p) => p.clone()); s.state = 'walking'; s.after = then; }
  busReady() { return Math.abs(this.bus.v) < 0.25 && this.bus.doorAnim > 0.95; }
  doorWorld() { return this.bus.localToWorld(this.bus.doorOutside); }
  attachToBus(s) { this.bus.body.attach(s.person.group); }
  detachFromBus(s) { if (s.person.group.parent !== this.scene) this.scene.attach(s.person.group); s.person.group.rotation.x = 0; s.person.group.rotation.z = 0; }
  freeSeat() { return this.bus.seats.find((st) => !st.taken); }
  stopMatches(s, door) {
    // which students should get off here?
    const z = this.world.zones;
    if (s.dest === 'school') return door.distanceTo(new THREE.Vector3(z.school.wait.x, door.y, z.school.wait.z)) < 7;
    if (s.dest === 'home') return door.distanceTo(new THREE.Vector3(s.house.wait.x, door.y, s.house.wait.z)) < 7;
    if (s.dest === 'trip') return s.tripZone && door.distanceTo(new THREE.Vector3(s.tripZone.wait.x, door.y, s.tripZone.wait.z)) < 9;
    return false;
  }

  // ---------------------------------------------------------- update
  update(dt, ctx) {
    const bus = this.bus, ready = this.busReady(), door = this.doorWorld();
    const moving = Math.abs(bus.v) > 1.2;
    this.doorBusy = Math.max(0, this.doorBusy - dt);
    // exits: one student at a time through the door
    if (ready && this.doorBusy <= 0) {
      const leaving = this.seated.find((s) => this.stopMatches(s, door));
      if (leaving) this.startExit(leaving);
    }
    for (const s of this.list) {
      const p = s.person, g = p.group;
      if (s.parentHide !== undefined) { s.parentHide -= dt; if (s.parentHide <= 0) { s.parent.group.visible = false; s.parentHide = undefined; } }
      s.parent.animate(dt, 0);
      switch (s.state) {
        case 'walking': {
          if (s.delay > 0) { s.delay -= dt; p.animate(dt, 0); break; }
          const target = s.path[0];
          const dx = target.x - g.position.x, dz = target.z - g.position.z, d = Math.hypot(dx, dz);
          const sp = (s.run ? 2.3 : WALK) * (p.child ? 1 : 0.95);
          if (d < 0.15) { s.path.shift(); if (!s.path.length) this.arrive(s); break; }
          const step = Math.min(d, sp * dt);
          g.position.x += dx / d * step; g.position.z += dz / d * step;
          g.position.y = this.groundY(g.position.x, g.position.z);
          g.rotation.y = lerpAngle(g.rotation.y, Math.atan2(dx, dz), Math.min(1, dt * 8));
          p.animate(dt, sp);
          break;
        }
        case 'waiting': {
          p.animate(dt, 0);
          // face the road / the bus
          const toBus = Math.hypot(door.x - g.position.x, door.z - g.position.z);
          if (toBus < 40) g.rotation.y = lerpAngle(g.rotation.y, Math.atan2(door.x - g.position.x, door.z - g.position.z), dt * 3);
          s.tag.visible = ctx.showTags && toBus < 70;
          if (s.shouldBoard && ready && toBus < 7.5) { s.state = 'toBus'; s.tag.visible = false; }
          break;
        }
        case 'toBus': {
          if (!ready && Math.hypot(door.x - g.position.x, door.z - g.position.z) > 2.5) {
            // bus left or closed the doors before the student reached it
            if (moving) this.events.push({ type: 'missed', s });
            this.walk(s, [s.waitPos], 'waiting'); break;
          }
          const dx = door.x - g.position.x, dz = door.z - g.position.z, d = Math.hypot(dx, dz);
          if (d < 0.35) {
            if (this.doorBusy > 0) { p.animate(dt, 0); break; }
            const seat = this.freeSeat(); if (!seat) { p.animate(dt, 0); break; }
            seat.taken = s; s.seat = seat; this.doorBusy = 1.1;
            s.state = 'climbing'; s.t = 0; s.climbFrom = g.position.clone();
            break;
          }
          const step = Math.min(d, WALK * dt);
          g.position.x += dx / d * step; g.position.z += dz / d * step; g.position.y = this.groundY(g.position.x, g.position.z);
          g.rotation.y = lerpAngle(g.rotation.y, Math.atan2(dx, dz), Math.min(1, dt * 8));
          p.animate(dt, WALK);
          break;
        }
        case 'climbing': {
          s.t += dt / 1.0;
          const inside = bus.localToWorld(bus.doorInside);
          g.position.lerpVectors(s.climbFrom, inside, Math.min(1, s.t));
          g.rotation.y = bus.heading + Math.PI / 2;
          p.animate(dt, 0.9);
          if (s.t >= 1) {
            this.attachToBus(s); g.position.copy(bus.doorInside); g.rotation.set(0, 0, 0);
            s.state = 'aisle'; s.path = [new THREE.Vector3(0, 1.0, 1.95), new THREE.Vector3(0, 1.0, s.seat.pos.z), s.seat.pos.clone().setY(1.0)];
            this.events.push({ type: 'boarded', s });
          }
          break;
        }
        case 'aisle': case 'aisleOut': {
          if (s.state === 'aisleOut' && !ready && !this.bus.doors) {
            // driver closed the doors before this student got out: walk back and sit down again
            const seat = this.freeSeat();
            if (seat) {
              seat.taken = s; s.seat = seat; s.state = 'aisle';
              s.path = [new THREE.Vector3(0, 1.0, g.position.z), new THREE.Vector3(0, 1.0, seat.pos.z), seat.pos.clone().setY(1.0)];
            }
          }
          const target = s.path[0];
          const dx = target.x - g.position.x, dz = target.z - g.position.z, d = Math.hypot(dx, dz);
          if (moving && !s.standingFlag) { s.standingFlag = true; this.events.push({ type: 'standing', s }); }
          if (d < 0.08) {
            s.path.shift();
            if (!s.path.length) {
              if (s.state === 'aisle') { s.state = 'seated'; p.setPose('sit'); g.position.set(s.seat.pos.x, 1.52 - 0.92 * p.scale, s.seat.pos.z - 0.08); g.rotation.set(0, 0, 0); s.standingFlag = false; }
              else { this.detachFromBus(s); s.state = 'climbDown'; s.t = 0; s.climbFrom = g.position.clone(); this.doorBusy = 1.0; }
            }
            break;
          }
          const step = Math.min(d, 1.1 * dt);
          g.position.x += dx / d * step; g.position.z += dz / d * step; g.position.y = 1.0;
          g.rotation.y = Math.atan2(dx, dz);
          p.animate(dt, 1.1);
          break;
        }
        case 'seated': p.animate(dt, 0); if (ctx.jolt) g.position.z = s.seat.pos.z - 0.08 + Math.sin(performance.now() / 60) * 0.03; break;
        case 'climbDown': {
          s.t += dt / 0.9;
          g.position.lerpVectors(s.climbFrom, door, Math.min(1, s.t));
          g.rotation.y = bus.heading - Math.PI / 2;
          p.animate(dt, 0.9);
          if (s.t >= 1) this.finishExit(s);
          break;
        }
        case 'wander': {
          s.wanderT -= dt; p.animate(dt, 0);
          if (s.wanderT <= 0 && s.spots) { const sp = s.spots[(Math.random() * s.spots.length) | 0]; this.walk(s, [sp.clone().add(new THREE.Vector3(Math.random() * 3 - 1.5, 0, Math.random() * 3 - 1.5))], 'wander'); s.wanderT = 6 + Math.random() * 10; }
          break;
        }
        default: break;
      }
    }
    this.driver.animate(dt, 0);
    this.teacher.animate(dt, 0);
    const out = this.events; this.events = []; return out;
  }

  startExit(s) {
    this.doorBusy = 1.2;
    const seat = s.seat;
    s.person.setPose('idle');
    s.person.group.position.set(seat.pos.x, 1.0, seat.pos.z);
    s.state = 'aisleOut';
    s.path = [new THREE.Vector3(0, 1.0, seat.pos.z), new THREE.Vector3(0, 1.0, 1.95), this.bus.doorInside.clone()];
    seat.taken = null; s.seat = null;
  }

  finishExit(s) {
    const z = this.world.zones, g = s.person.group;
    this.events.push({ type: 'exited', s, dest: s.dest });
    const d = s.dest; s.dest = null; s.shouldBoard = false;
    if (d === 'school') {
      this.walk(s, [new THREE.Vector3(g.position.x, 0, z.school.wait.z - 3), z.school.entrance.clone()], 'enterSchool');
    } else if (d === 'home') {
      const h = s.house;
      this.walk(s, [h.wait.clone(), h.door.clone()], 'enterHome');
      s.parent.group.visible = true; s.parent.group.position.copy(h.door); s.parent.group.position.y = this.groundY(h.door.x, h.door.z);
      s.parent.group.rotation.y = Math.atan2(-h.n.x, -h.n.z); s.parent.wave(5); s.parentHide = undefined;
    } else if (d === 'trip') {
      s.spots = s.tripZone.spots; s.state = 'wander'; s.wanderT = Math.random() * 2;
    }
  }

  arrive(s) {
    const then = s.after; s.after = null; s.run = false;
    if (then === 'waiting') { s.state = 'waiting'; }
    else if (then === 'enterSchool') { s.state = 'away'; s.person.group.visible = false; this.events.push({ type: 'delivered', s, where: 'school' }); }
    else if (then === 'enterHome') { s.state = 'home'; s.delivered = true; s.person.group.visible = false; s.parentHide = 3; this.events.push({ type: 'delivered', s, where: 'home' }); }
    else if (then === 'wander') { s.state = 'wander'; }
    else s.state = 'idle';
  }

  // after boarding the mission decides where each student goes
  setDestinationForAboard(dest, tripZone) { for (const s of this.list) if (['seated', 'aisle', 'climbing'].includes(s.state) && !s.dest) { s.dest = dest; s.tripZone = tripZone; } }
}

export function lerpAngle(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
