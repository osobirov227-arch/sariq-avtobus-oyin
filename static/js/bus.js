// School bus: detailed procedural model + drivetrain/vehicle physics.
// Local frame: +Z forward, +Y up, driver on the left (+X), passenger door on the right (-X).
import * as THREE from 'three';
import * as TEX from './textures.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const G = 9.81;
const WHEELBASE = 6.0, REAR_AXLE = -2.6, FRONT_AXLE = REAR_AXLE + WHEELBASE;
const HALF_W = 1.25, HALF_L = 5.8, CENTER_Z = -0.25; // collision box (relative to origin)
const GEARS = [3.49, 1.86, 1.41, 1.0, 0.75], FINAL = 4.33, REV = 3.6, WHEEL_R = 0.5;
const IDLE = 700, RED = 2600;

export const BUS_DIM = { HALF_W, HALF_L, CENTER_Z, WHEELBASE };

function torque(rpm) { const x = (rpm - 1400) / 1500; return Math.max(380, 1000 * (1 - x * x)); }

export class Bus {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();      // world transform (position + heading)
    this.body = new THREE.Group();      // suspension pitch/roll
    this.root.add(this.body); scene.add(this.root);
    this.mats();
    this.buildBody();
    this.buildInterior();
    this.buildWheels();
    this.buildLights();
    // state
    this.pos = new THREE.Vector3(); this.heading = 0; this.y = 0;
    this.v = 0; this.steer = 0; this.yawRate = 0; this.gear = 1; this.reverse = false; this.rpm = IDLE;
    this.shiftTimer = 0; this.throttle = 0; this.brake = 0; this.brakeAir = 0;
    this.fuel = 70; this.tank = 120; this.engineOn = true; this.parking = true;
    this.doors = false; this.doorAnim = 0; this.indicator = 0; this.hazard = false; this.headlights = false;
    this.damage = 0; this.dirt = 0.05; this.odometer = 0; this.passengers = 0;
    this.aLong = 0; this.aLat = 0; this.pitchS = 0; this.rollS = 0; this.pitchV = 0; this.rollV = 0;
    this.blink = 0; this.collideCooldown = 0; this.wheelSpin = 0; this.reverseHold = 0;
    this.grip = 1;
  }

  mats() {
    const std = (o) => new THREE.MeshStandardMaterial(o);
    this.paint = new THREE.MeshPhysicalMaterial({ color: 0xf5b400, roughness: 0.38, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.12 }); // glossy lacquer
    this.paintBase = new THREE.Color(0xf5b400); this.mud = new THREE.Color(0x8a6a35);
    this.black = std({ color: 0x141414, roughness: 0.6 });
    this.rubber = std({ color: 0x1b1b1b, roughness: 0.92 });
    this.chrome = std({ color: 0xdddddd, roughness: 0.18, metalness: 1 });
    this.rim = std({ color: 0xe9e9e9, roughness: 0.35, metalness: 0.6 });
    this.glass = std({ color: 0x1c2b35, roughness: 0.04, metalness: 0.6, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
    this.seatMat = std({ color: 0x356f4e, roughness: 0.42, map: vinylTexture(), envMapIntensity: 0.4 });
    this.frameMat = std({ color: 0x8d9296, roughness: 0.35, metalness: 0.8 });
    this.trimDark = std({ color: 0x3a3d40, roughness: 0.6 });
    this.liner = std({ color: 0xcfcfc8, roughness: 0.8, side: THREE.DoubleSide });
    this.floorMat = std({ color: 0x3b3b3b, roughness: 0.9, map: floorTexture() });
    this.dash = std({ color: 0x2a2a2c, roughness: 0.7 });
    this.cabinLight = std({ color: 0xfafaf2, emissive: 0xfff4dc, emissiveIntensity: 0.15 });
    this.btnMats = [0xd62828, 0x2a9d8f, 0xffb000, 0x3a86ff].map((c) => std({ color: c, emissive: c, emissiveIntensity: 0.35, roughness: 0.4 }));
    // interior surfaces get a small fake bounce light (the roof blocks the sun, and real lights would cost the whole scene)
    this.cabinMats = [this.seatMat, this.liner, this.floorMat, this.dash, this.trimDark];
    this.headMat = std({ color: 0xffffff, emissive: 0xfff6e0, emissiveIntensity: 0.2 });
    this.tailMat = std({ color: 0x7a0000, emissive: 0xff1a00, emissiveIntensity: 0.3 });
    this.revMat = std({ color: 0xdddddd, emissive: 0xffffff, emissiveIntensity: 0 });
    this.ambL = std({ color: 0x7a4b00, emissive: 0xffa000, emissiveIntensity: 0 });
    this.ambR = std({ color: 0x7a4b00, emissive: 0xffa000, emissiveIntensity: 0 });
    this.warnRed = std({ color: 0x5a0000, emissive: 0xff0000, emissiveIntensity: 0 });
    this.warnAmb = std({ color: 0x5a3a00, emissive: 0xffb000, emissiveIntensity: 0 });
  }

  add(parent, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, shadow = true) {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m;
  }
  box(parent, w, h, d, mat, x, y, z, shadow = true) { return this.add(parent, new THREE.BoxGeometry(w, h, d), mat, x, y, z, 0, 0, 0, shadow); }

  buildBody() {
    const B = this.body, P = this.paint, K = this.black;
    const z0 = -5.9, z1 = 3.0, L = z1 - z0, zc = (z0 + z1) / 2;
    // side walls: lower panel, rub rails, window band, top band
    for (const s of [1, -1]) {
      const x = s * 1.19;
      if (s === 1) this.box(B, 0.06, 0.95, L, P, x, 1.475, zc);
      else { this.box(B, 0.06, 0.95, 1.55 - z0, P, x, 1.475, (z0 + 1.55) / 2); this.box(B, 0.06, 0.95, z1 - 2.6, P, x, 1.475, (2.6 + z1) / 2); }
      // skirts between / behind wheels
      const skEnd = s === 1 ? 2.85 : 1.5;
      this.box(B, 0.06, 0.42, skEnd + 1.95, P, x, 0.79, (skEnd - 1.95) / 2);
      this.box(B, 0.06, 0.42, (-3.3) - z0, P, x, 0.79, (z0 - 3.3) / 2);
      for (const y of [1.08, 1.5, 1.92]) {
        if (s === -1) { this.box(B, 0.05, 0.08, 1.55 - z0, K, s * 1.235, y, (z0 + 1.55) / 2); this.box(B, 0.05, 0.08, z1 - 2.6, K, s * 1.235, y, (2.6 + z1) / 2); }
        else this.box(B, 0.05, 0.08, L, K, s * 1.235, y, zc);
      }
      this.box(B, 0.06, 0.24, L, P, x, 2.86, zc);
      // windows (passenger windows with pillars)
      const zEnd = s === 1 ? 1.9 : 1.45;
      let z = -5.65;
      while (z + 0.64 <= zEnd) {
        this.add(B, new THREE.BoxGeometry(0.02, 0.78, 0.64), this.glass, s * 1.2, 2.35, z + 0.32, 0, 0, 0, false);
        this.box(B, 0.08, 0.1, 0.66, K, s * 1.2, 2.72, z + 0.32);
        this.box(B, 0.065, 0.82, 0.13, P, x, 2.35, z + 0.705);
        this.box(B, 0.012, 0.82, 0.15, this.liner, s * 1.152, 2.35, z + 0.705, false);
        z += 0.77;
      }
      this.box(B, 0.065, 0.82, z - (-5.9) > 0 ? 0.26 : 0.1, P, x, 2.35, -5.78);
      if (s === 1) { // driver window (larger, sliding)
        this.add(B, new THREE.BoxGeometry(0.02, 0.85, 1.0), this.glass, 1.2, 2.33, 2.45, 0, 0, 0, false);
        this.box(B, 0.065, 0.85, 0.08, P, x, 2.33, 1.92); this.box(B, 0.065, 0.85, 0.08, P, x, 2.33, 2.98);
        this.box(B, 0.065, 0.82, 1.92 - z, P, x, 2.35, (z + 1.92) / 2);
      } else this.box(B, 0.065, 0.82, 1.6 - z, P, x, 2.35, (z + 1.55) / 2 + 0.02);
      // fixed glass above / front of the door
      if (s === -1) { this.box(B, 0.06, 0.82, 0.4, P, x, 2.35, 2.8); }
    }
    // text on sides
    const sideTxt = TEX.textTexture(['12-MAKTAB'], { w: 512, h: 96, bg: '#f5b400', color: '#111', border: false });
    const sideM = new THREE.MeshStandardMaterial({ map: sideTxt, roughness: 0.4 });
    this.add(B, new THREE.PlaneGeometry(2.6, 0.32), sideM, 1.225, 1.72, -2.0, 0, Math.PI / 2, 0, false);
    this.add(B, new THREE.PlaneGeometry(2.6, 0.32), sideM, -1.225, 1.72, -2.0, 0, -Math.PI / 2, 0, false);
    // roof (rounded edges)
    this.box(B, 2.0, 0.08, L, P, 0, 3.16, zc);
    const edge = (ts) => { const g = new THREE.CylinderGeometry(0.22, 0.22, L, 10, 1, true, ts, Math.PI / 2); g.rotateX(Math.PI / 2); return g; };
    const er = this.add(B, edge(Math.PI / 2), P, 1.0, 2.98, zc); er.material = P;
    this.add(B, edge(Math.PI), P, -1.0, 2.98, zc);
    this.box(B, 0.9, 0.08, 0.9, this.liner, 0, 3.23, -0.8); this.box(B, 0.9, 0.08, 0.9, this.liner, 0, 3.23, -4.0);
    // ceiling & floor & interior liners
    this.box(B, 2.3, 0.03, L, this.liner, 0, 3.07, zc, false);
    this.box(B, 2.34, 0.06, L, this.floorMat, 0, 1.0, zc, false);
    this.box(B, 0.03, 0.9, L, this.liner, 1.15, 1.5, zc, false);
    this.box(B, 0.03, 0.9, 1.55 - z0, this.liner, -1.15, 1.5, (z0 + 1.55) / 2, false);
    // interior trim so the yellow paint never shows from inside
    for (const s of [1, -1]) this.box(B, 0.012, 0.36, L, this.liner, s * 1.152, 2.88, zc, false);
    this.box(B, 2.3, 0.42, 0.012, this.liner, 0, 2.98, z1 - 0.05, false);
    this.box(B, 2.3, 0.42, 0.012, this.liner, 0, 2.98, z0 + 0.05, false);
    this.box(B, 2.3, 0.9, 0.012, this.dash, 0, 1.5, z1 - 0.07, false);
    for (const x of [1.15, -1.15]) this.box(B, 0.14, 0.85, 0.012, this.liner, x, 2.37, z1 - 0.05, false);
    for (const x of [-1.15, -0.5, 0.5, 1.15]) this.box(B, 0.14, 0.82, 0.012, this.liner, x, 2.35, z0 + 0.05, false);
    // front cap: windshield with pillars and header with sign
    this.box(B, 2.44, 0.9, 0.06, P, 0, 1.5, z1 - 0.03);
    this.box(B, 0.12, 0.85, 0.08, P, 1.17, 2.37, z1); this.box(B, 0.12, 0.85, 0.08, P, -1.17, 2.37, z1);
    this.box(B, 0.06, 0.85, 0.07, K, 0, 2.37, z1 + 0.01);
    this.box(B, 2.44, 0.42, 0.08, P, 0, 3.0, z1);
    this.add(B, new THREE.PlaneGeometry(1.1, 0.86), this.glass, 0.57, 2.37, z1 + 0.02, -0.0, 0, 0, false);
    this.add(B, new THREE.PlaneGeometry(1.1, 0.86), this.glass, -0.57, 2.37, z1 + 0.02, 0, 0, 0, false);
    const signTex = TEX.textTexture(['MAKTAB AVTOBUSI'], { w: 512, h: 72, bg: '#f5b400', color: '#111', border: false });
    const signM = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4 });
    this.add(B, new THREE.PlaneGeometry(1.5, 0.21), signM, 0, 3.02, z1 + 0.045, 0, 0, 0, false);
    this.add(B, new THREE.PlaneGeometry(1.5, 0.21), signM, 0, 3.02, z0 - 0.045, 0, Math.PI, 0, false);
    // rear cap: emergency door with window, rear windows, lights
    this.box(B, 2.44, 0.95, 0.06, P, 0, 1.475, z0 + 0.03);
    this.box(B, 2.44, 0.42, 0.08, P, 0, 3.0, z0);
    for (const x of [-0.85, 0.85]) { this.add(B, new THREE.PlaneGeometry(0.62, 0.78), this.glass, x, 2.35, z0 - 0.02, 0, Math.PI, 0, false); }
    this.add(B, new THREE.PlaneGeometry(0.8, 0.7), this.glass, 0, 2.38, z0 - 0.02, 0, Math.PI, 0, false);
    for (const x of [-1.19, -0.5, 0.5, 1.19]) this.box(B, x === -1.19 || x === 1.19 ? 0.1 : 0.12, 0.82, 0.08, P, x, 2.35, z0);
    this.box(B, 0.06, 1.7, 0.03, K, -0.5, 1.9, z0 - 0.04); this.box(B, 0.06, 1.7, 0.03, K, 0.5, 1.9, z0 - 0.04);
    this.box(B, 2.52, 0.3, 0.25, K, 0, 0.7, z0 - 0.12);
    const plate = TEX.textTexture(['01 A 707 MB'], { w: 256, h: 56, bg: '#ffffff', color: '#111', borderColor: '#111' });
    const plateM = new THREE.MeshStandardMaterial({ map: plate, roughness: 0.5 });
    this.add(B, new THREE.PlaneGeometry(0.52, 0.12), plateM, 0, 1.0, z0 - 0.035, 0, Math.PI, 0, false);
    // hood (extruded side profile)
    const prof = new THREE.Shape();
    prof.moveTo(3.0, 0.95); prof.lineTo(5.32, 0.95); prof.lineTo(5.42, 1.32); prof.quadraticCurveTo(5.43, 1.62, 5.12, 1.66); prof.lineTo(3.0, 1.94); prof.lineTo(3.0, 0.95);
    const hood = new THREE.ExtrudeGeometry(prof, { depth: 2.1, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 2, steps: 1 });
    hood.rotateY(-Math.PI / 2); hood.translate(1.05, 0, 0);
    this.add(B, hood, P, 0, 0, 0);
    // grille, headlights, bumper, fenders
    this.box(B, 1.3, 0.72, 0.06, K, 0, 1.2, 5.44);
    this.box(B, 1.4, 0.8, 0.03, this.chrome, 0, 1.2, 5.41);
    for (let i = 0; i < 7; i++) this.box(B, 1.22, 0.025, 0.02, this.chrome, 0, 0.9 + i * 0.1, 5.48, false);
    for (const x of [-0.82, 0.82]) {
      this.add(B, new THREE.CylinderGeometry(0.14, 0.14, 0.06, 18), this.chrome, x, 1.12, 5.44, Math.PI / 2, 0, 0);
      this.add(B, new THREE.CylinderGeometry(0.115, 0.115, 0.07, 18), this.headMat, x, 1.12, 5.46, Math.PI / 2, 0, 0, false);
      this.add(B, new THREE.BoxGeometry(0.16, 0.1, 0.05), x < 0 ? this.ambR : this.ambL, x * 1.16, 1.42, 5.39, 0, 0, 0, false);
    }
    this.box(B, 2.54, 0.3, 0.32, K, 0, 0.68, 5.55);
    const plateF = this.add(B, new THREE.PlaneGeometry(0.52, 0.12), plateM, 0, 0.7, 5.72, 0, 0, 0, false); void plateF;
    for (const s of [1, -1]) {
      const fender = new THREE.CylinderGeometry(0.66, 0.66, 0.42, 16, 1, true, 0, Math.PI); fender.rotateZ(Math.PI / 2);
      this.add(B, fender, K, s * 1.05, 0.55, FRONT_AXLE, 0, 0, 0);
      const rf = new THREE.CylinderGeometry(0.64, 0.64, 0.7, 16, 1, true, 0, Math.PI); rf.rotateZ(Math.PI / 2);
      this.add(B, rf, K, s * 0.96, 0.55, REAR_AXLE, 0, 0, 0);
      // mirrors
      this.add(B, new THREE.CylinderGeometry(0.02, 0.02, 0.55, 6), K, s * 1.42, 2.55, 2.95, 0, 0, Math.PI / 2);
      this.box(B, 0.12, 0.5, 0.26, K, s * 1.66, 2.35, 2.98);
      this.add(B, new THREE.PlaneGeometry(0.22, 0.44), new THREE.MeshStandardMaterial({ color: 0xaab4bb, metalness: 1, roughness: 0.05 }), s * 1.66, 2.35, 3.115, 0, 0, 0, false);
      this.add(B, new THREE.SphereGeometry(0.13, 12, 8), K, s * 1.12, 2.05, 5.05);
      this.add(B, new THREE.CylinderGeometry(0.015, 0.015, 0.4, 6), K, s * 1.1, 1.85, 5.05);
    }
    // warning lights (front & rear): amber outer, red inner
    for (const zz of [z1 + 0.05, z0 - 0.05]) {
      const ry = zz > 0 ? 0 : Math.PI;
      for (const x of [-1.0, 1.0]) this.add(B, new THREE.CylinderGeometry(0.09, 0.09, 0.06, 14), this.warnAmb, x, 2.98, zz, Math.PI / 2, ry, 0, false);
      for (const x of [-0.72, 0.72]) this.add(B, new THREE.CylinderGeometry(0.09, 0.09, 0.06, 14), this.warnRed, x, 2.98, zz, Math.PI / 2, ry, 0, false);
    }
    // tail / brake / reverse / indicator lights
    for (const x of [-0.95, 0.95]) {
      this.add(B, new THREE.CylinderGeometry(0.12, 0.12, 0.05, 16), this.tailMat, x, 1.35, z0 - 0.04, Math.PI / 2, 0, 0, false);
      this.add(B, new THREE.CylinderGeometry(0.1, 0.1, 0.05, 16), x < 0 ? this.ambR : this.ambL, x, 1.65, z0 - 0.04, Math.PI / 2, 0, 0, false);
      this.add(B, new THREE.CylinderGeometry(0.07, 0.07, 0.05, 12), this.revMat, x * 0.75, 1.1, z0 - 0.04, Math.PI / 2, 0, 0, false);
    }
    for (const z of [-3.5, 0.5]) { this.box(B, 0.04, 0.08, 0.16, this.ambL, 1.24, 1.25, z, false); this.box(B, 0.04, 0.08, 0.16, this.ambR, -1.24, 1.25, z, false); }
    // chassis, fuel tank, exhaust
    this.box(B, 1.5, 0.34, 10.8, K, 0, 0.55, -0.3);
    this.box(B, 0.6, 0.45, 1.3, this.chrome, 1.0, 0.6, -0.9);
    this.add(B, new THREE.CylinderGeometry(0.06, 0.06, 0.6, 8), this.chrome, 1.0, 0.45, -5.6, Math.PI / 2, 0, 0);

    // mud flaps behind both axles, roof clearance lights, black window gaskets, body rivet lines
    for (const sx of [1, -1]) for (const z of [FRONT_AXLE - 0.72, REAR_AXLE - 0.72]) this.box(B, 0.34, 0.5, 0.02, this.rubber, sx * (z === REAR_AXLE - 0.72 ? 0.92 : 1.05), 0.48, z);
    for (const x of [-0.45, 0, 0.45]) for (const zz of [z1 + 0.06, z0 - 0.06]) this.add(B, new THREE.SphereGeometry(0.035, 8, 6), zz > 0 ? this.warnAmb : this.warnRed, x, 3.2, zz, 0, 0, 0, false);
    for (const sx of [1, -1]) {
      this.box(B, 0.03, 0.03, L, K, sx * 1.205, 2.77, zc, false); this.box(B, 0.03, 0.03, L, K, sx * 1.205, 1.94, zc, false);
      for (const y of [1.27, 1.72]) this.box(B, 0.015, 0.012, L - 0.1, this.chrome, sx * 1.224, y, zc, false); // rivet rows
    }
    this.markerLights = true;

    // entry door (two folding glass leaves on the right side)
    this.doorLeaves = [];
    for (const [hz, dir] of [[1.56, 1], [2.56, -1]]) {
      const pivot = new THREE.Group(); pivot.position.set(-1.21, 0, hz); B.add(pivot);
      const leaf = new THREE.Group(); leaf.position.set(0, 0, dir * 0.25); pivot.add(leaf);
      this.add(leaf, new THREE.BoxGeometry(0.04, 0.06, 0.5), K, 0, 0.5, 0);
      this.add(leaf, new THREE.BoxGeometry(0.04, 0.06, 0.5), K, 0, 2.72, 0);
      this.add(leaf, new THREE.BoxGeometry(0.04, 2.25, 0.05), K, 0, 1.61, dir * 0.23);
      this.add(leaf, new THREE.BoxGeometry(0.04, 2.25, 0.05), K, 0, 1.61, -dir * 0.23);
      this.add(leaf, new THREE.BoxGeometry(0.02, 1.0, 0.42), this.glass, 0, 2.15, 0, 0, 0, 0, false);
      this.add(leaf, new THREE.BoxGeometry(0.02, 0.9, 0.42), this.glass, 0, 1.05, 0, 0, 0, 0, false);
      this.add(leaf, new THREE.BoxGeometry(0.04, 0.06, 0.45), K, 0, 1.58, 0);
      this.doorLeaves.push({ pivot, dir });
    }
    // steps
    this.box(B, 0.6, 0.06, 0.95, this.floorMat, -0.9, 0.45, 2.06);
    this.box(B, 0.4, 0.06, 0.95, this.floorMat, -1.0, 0.73, 2.06);
    this.box(B, 0.05, 0.6, 0.95, K, -0.62, 0.72, 2.06);
    // stop arm (driver side) and crossing arm (front bumper)
    this.stopArm = new THREE.Group(); this.stopArm.position.set(1.26, 2.15, 1.75); B.add(this.stopArm);
    const oct = new THREE.PlaneGeometry(0.62, 0.62); oct.rotateY(Math.PI / 2);
    const sc = document.createElement('canvas'); sc.width = sc.height = 256; const sx = sc.getContext('2d');
    const octPath = (r) => { sx.beginPath(); for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4; sx.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); } sx.closePath(); };
    sx.fillStyle = '#ffffff'; octPath(126); sx.fill(); sx.fillStyle = '#c62828'; octPath(114); sx.fill();
    sx.fillStyle = '#fff'; sx.font = 'bold 78px Arial'; sx.textAlign = 'center'; sx.textBaseline = 'middle'; sx.fillText('STOP', 128, 132);
    const stopTex = new THREE.CanvasTexture(sc); stopTex.colorSpace = THREE.SRGBColorSpace;
    const stopM = new THREE.MeshStandardMaterial({ map: stopTex, side: THREE.DoubleSide, roughness: 0.5, alphaTest: 0.5, transparent: false });
    const st = this.add(this.stopArm, oct, stopM, 0.01, 0, -0.36); st.material = stopM;
    // UVs of CircleGeometry map to texture fine (centre-based)
    for (const y of [0.24, -0.24]) this.add(this.stopArm, new THREE.SphereGeometry(0.045, 8, 6), this.warnRed, 0.03, y, -0.36, 0, 0, 0, false);
    this.crossArm = new THREE.Group(); this.crossArm.position.set(-1.15, 0.72, 5.68); B.add(this.crossArm);
    const armMat = new THREE.MeshStandardMaterial({ color: 0xf5b400, roughness: 0.4 });
    this.add(this.crossArm, new THREE.BoxGeometry(1.7, 0.05, 0.05), armMat, 0.85, 0, 0);
  }

  buildInterior() {
    const B = this.body;
    this.seats = [];
    // --- passenger bench: padded cushion + tall rounded backrest (one geometry, instanced 18x)
    const rounded = (w, h, r) => { // rounded rectangle in the (z, y) plane, centred
      const sh = new THREE.Shape(), x0 = -w / 2, y0 = -h / 2;
      sh.moveTo(x0 + r, y0); sh.lineTo(x0 + w - r, y0); sh.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
      sh.lineTo(x0 + w, y0 + h - r); sh.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
      sh.lineTo(x0 + r, y0 + h); sh.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r); sh.lineTo(x0, y0 + r); sh.quadraticCurveTo(x0, y0, x0 + r, y0);
      return sh;
    };
    const slab = (w, h, len, r, bev) => { // extrude the profile across the bus width (x)
      const g = new THREE.ExtrudeGeometry(rounded(w, h, r), { depth: len - 2 * bev, bevelEnabled: true, bevelSize: bev, bevelThickness: bev, bevelSegments: 2, curveSegments: 5 });
      g.translate(0, 0, -(len - 2 * bev) / 2); g.rotateY(Math.PI / 2); return g;
    };
    const cushion = slab(0.44, 0.12, 0.92, 0.05, 0.025); cushion.translate(0, 1.44, 0.0);
    const back = slab(0.11, 0.74, 0.92, 0.05, 0.025); back.rotateX(-0.1); back.translate(0, 1.84, -0.25);
    const seam = slab(0.02, 0.02, 0.94, 0.008, 0.004); seam.translate(0, 1.505, 0.2); // front piping
    const benchGeo = mergeGeometries([cushion.toNonIndexed(), back.toNonIndexed(), seam.toNonIndexed()]);
    const tube = (len, x, y, z, rx = 0, rz = 0) => { const g = new THREE.CylinderGeometry(0.016, 0.016, len, 8); g.rotateX(rx); g.rotateZ(rz); g.translate(x, y, z); return g; };
    const frameGeo = mergeGeometries([
      tube(0.42, 0.44, 1.21, 0.0), tube(0.42, 0.44, 1.21, -0.3), tube(0.3, 0.44, 1.02, -0.15, Math.PI / 2), // aisle legs + foot
      tube(0.88, 0, 2.2, -0.31, 0, Math.PI / 2), // grab bar on top of the backrest
      tube(0.88, 0, 1.36, -0.2, 0, Math.PI / 2), // under-seat rail
    ]);
    const rows = 9, n = rows * 2;
    const benches = new THREE.InstancedMesh(benchGeo, this.seatMat, n), frames = new THREE.InstancedMesh(frameGeo, this.frameMat, n);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(1, 1, 1);
    let i = 0;
    for (let k = 0; k < rows; k++) {
      const z = 1.05 - k * 0.76;
      for (const s of [1, -1]) {
        const x = s * 0.62;
        M.compose(new THREE.Vector3(x, 0, z), Q, S);
        benches.setMatrixAt(i, M);
        // legs belong on the aisle side
        const Mf = new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), Q, new THREE.Vector3(-s, 1, 1)); frames.setMatrixAt(i, Mf);
        i++;
        for (const o of [-0.23, 0.23]) this.seats.push({ pos: new THREE.Vector3(x + o * (s > 0 ? 1 : -1), 1.0, z - 0.02), taken: null, row: k });
      }
    }
    benches.receiveShadow = true; frames.receiveShadow = true; B.add(benches); B.add(frames);
    // order seats: front rows first, aisle seats later for realism
    this.seats.sort((a, b) => a.row - b.row);
    // padded barriers behind door and driver
    for (const x of [-0.62, 0.62]) { const g = slab(0.06, 0.95, 0.9, 0.025, 0.02); g.translate(x, 1.62, 1.5); this.add(B, g, this.seatMat, 0, 0, 0, 0, 0, 0, false); }
    // --- floor: centre aisle strip with yellow safety edges, rear emergency door marking
    this.box(B, 0.5, 0.008, 7.4, this.trimDark, 0, 1.035, -2.2, false);
    for (const x of [-0.26, 0.26]) this.box(B, 0.03, 0.01, 7.4, this.btnMats[2], x, 1.037, -2.2, false);
    // two shadowless lamps light the cabin (the roof keeps the sun out)
    this.cabinLamps = [1.2, -3.6].map((z) => { const l = new THREE.PointLight(0xeef4ff, 3, 6.5, 1.2); l.position.set(0, 2.85, z); B.add(l); return l; });
    // --- ceiling: light strips, air vents and roof hatch frames
    for (const x of [-0.55, 0.55]) this.box(B, 0.16, 0.025, 7.6, this.cabinLight, x, 3.05, -2.2, false);
    for (let z = 0.8; z > -5.6; z -= 1.6) this.box(B, 0.5, 0.02, 0.12, this.trimDark, 0, 3.055, z, false);
    // vertical stanchions at the front
    this.add(B, new THREE.CylinderGeometry(0.02, 0.02, 2.0, 8), this.frameMat, -0.2, 2.05, 1.55, 0, 0, 0, false);
    this.add(B, new THREE.CylinderGeometry(0.02, 0.02, 2.0, 8), this.frameMat, -1.05, 2.05, 1.55, 0, 0, 0, false);
    // stairwell grab rail
    this.add(B, new THREE.CylinderGeometry(0.018, 0.018, 1.1, 8), this.frameMat, -0.55, 1.45, 2.2, 0.75, 0, 0, false);

    // --- driver's seat: cushion, high back, headrest, belt, pedestal
    const dSeat = mergeGeometries([
      (() => { const g = slab(0.5, 0.13, 0.52, 0.05, 0.03); g.translate(0, 1.47, 0); return g.toNonIndexed(); })(),
      (() => { const g = slab(0.12, 0.72, 0.5, 0.05, 0.03); g.rotateX(-0.18); g.translate(0, 1.9, -0.27); return g.toNonIndexed(); })(),
      (() => { const g = slab(0.1, 0.2, 0.3, 0.04, 0.02); g.rotateX(-0.18); g.translate(0, 2.4, -0.37); return g.toNonIndexed(); })(),
    ]);
    this.add(B, dSeat, this.dash, 0.6, 0, 2.15, 0, 0, 0, false);
    this.box(B, 0.3, 0.38, 0.3, this.frameMat, 0.6, 1.22, 2.15, false);
    this.add(B, new THREE.BoxGeometry(0.05, 0.75, 0.01), this.black, 0.45, 1.95, 2.0, -0.2, 0, 0.5, false); // seat belt

    // --- dashboard: sculpted console with instrument hood, switch panel and centre stack
    const dashProf = new THREE.Shape();
    dashProf.moveTo(0, 0); dashProf.lineTo(0.62, 0); dashProf.lineTo(0.62, 0.5); dashProf.quadraticCurveTo(0.55, 0.62, 0.32, 0.6); dashProf.lineTo(0.05, 0.42); dashProf.lineTo(0, 0);
    const dg = new THREE.ExtrudeGeometry(dashProf, { depth: 2.3, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2 });
    dg.translate(0, 0, -1.15); dg.rotateY(-Math.PI / 2); // profile depth now along -z..+z, width along x
    this.add(B, dg, this.dash, 0, 1.5, 2.42, 0, 0, 0, false);
    // instrument hood over the gauges
    const hood = new THREE.CylinderGeometry(0.42, 0.42, 0.75, 20, 1, true, -Math.PI / 2 - 0.5, 1.0); hood.rotateZ(Math.PI / 2);
    this.add(B, hood, this.trimDark, 0.6, 1.73, 2.62, 0, 0, 0, false);
    this.gaugeCanvas = document.createElement('canvas'); this.gaugeCanvas.width = 512; this.gaugeCanvas.height = 192;
    this.gaugeTex = new THREE.CanvasTexture(this.gaugeCanvas); this.gaugeTex.colorSpace = THREE.SRGBColorSpace;
    this.add(B, new THREE.PlaneGeometry(0.7, 0.26), new THREE.MeshBasicMaterial({ map: this.gaugeTex }), 0.6, 2.0, 2.5, 0.5, Math.PI, 0, false);
    // switch panel left of the wheel: rows of coloured buttons (door, stop arm, lights, hazards)
    this.box(B, 0.42, 0.02, 0.22, this.trimDark, 0.05, 2.05, 2.55, false).rotation.x = 0.35;
    for (let c = 0; c < 4; c++) for (let rw = 0; rw < 2; rw++) {
      this.box(B, 0.05, 0.02, 0.04, this.btnMats[(c + rw) % 4], -0.1 + c * 0.1, 2.07 - rw * 0.03, 2.5 + rw * 0.08, false).rotation.x = 0.35;
    }
    // radio / CB unit and air vents
    this.box(B, 0.3, 0.09, 0.03, this.black, -0.35, 1.95, 2.36, false);
    for (const x of [-0.85, 0.15, 1.05]) { const v = this.box(B, 0.16, 0.06, 0.02, this.black, x, 2.02, 2.38, false); v.rotation.x = 0.4; }

    // --- steering wheel: thick rim, three spokes, padded horn hub, column with shroud
    this.wheelPivot = new THREE.Group(); this.wheelPivot.position.set(0.6, 1.98, 2.3); this.wheelPivot.rotation.x = -1.05; B.add(this.wheelPivot);
    const grip = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.55 });
    this.add(this.wheelPivot, new THREE.TorusGeometry(0.235, 0.032, 12, 40), grip, 0, 0, 0, Math.PI / 2, 0, 0, false);
    for (const a of [Math.PI / 2, Math.PI * 7 / 6, -Math.PI / 6]) {
      const sp = new THREE.BoxGeometry(0.2, 0.025, 0.05); sp.translate(0.11, 0, 0);
      this.add(this.wheelPivot, sp, this.trimDark, 0, -0.01, 0, 0, a, 0, false);
    }
    this.add(this.wheelPivot, new THREE.CylinderGeometry(0.075, 0.085, 0.06, 18), this.trimDark, 0, -0.01, 0, 0, 0, 0, false);
    this.add(this.wheelPivot, new THREE.CylinderGeometry(0.05, 0.05, 0.012, 18), this.btnMats[2], 0, 0.025, 0, 0, 0, 0, false); // horn emblem
    this.add(B, new THREE.CylinderGeometry(0.035, 0.05, 0.55, 10), this.trimDark, 0.6, 1.78, 2.46, -1.05, 0, 0, false);
    this.add(B, new THREE.BoxGeometry(0.16, 0.12, 0.2), this.trimDark, 0.6, 1.9, 2.4, -1.05 + Math.PI / 2, 0, 0, false); // column shroud
    // pedals
    for (const [x, w] of [[0.48, 0.1], [0.72, 0.07]]) this.box(B, w, 0.16, 0.02, this.frameMat, x, 1.18, 2.72, false).rotation.x = -0.6;
    // interior rear-view mirror and crossover mirror
    this.box(B, 0.5, 0.12, 0.03, this.black, 0, 2.92, 2.85, false);
    // overhead handrail
    this.add(B, new THREE.CylinderGeometry(0.02, 0.02, 6.6, 6), this.chrome, 0.95, 2.85, -2.2, Math.PI / 2, 0, 0, false);
    this.add(B, new THREE.CylinderGeometry(0.02, 0.02, 6.6, 6), this.chrome, -0.95, 2.85, -2.2, Math.PI / 2, 0, 0, false);
    this.driverSeat = new THREE.Vector3(0.6, 1.02, 2.1);
    this.eye = new THREE.Vector3(0.6, 2.42, 2.12);
    this.doorOutside = new THREE.Vector3(-1.9, 0, 2.06);
    this.doorInside = new THREE.Vector3(-0.85, 1.0, 1.95);
  }

  buildWheels() {
    this.wheels = [];
    // tyre: rounded sidewall + tread grooves; rim: dished steel wheel with lug nuts
    const R = WHEEL_R, tp = [[0.29, -0.14], [0.44, -0.155], [R, -0.12], [R, 0.12], [0.44, 0.155], [0.29, 0.14]].map(([r, y]) => new THREE.Vector2(r, y));
    const tire = mergeGeometries([new THREE.LatheGeometry(tp, 32).toNonIndexed(),
      ...[-0.06, 0, 0.06].map((y) => new THREE.TorusGeometry(R - 0.004, 0.008, 4, 40).rotateX(Math.PI / 2).translate(0, y, 0).toNonIndexed())]);
    tire.rotateZ(Math.PI / 2);
    const rp = [[0.0, 0.13], [0.1, 0.13], [0.13, 0.11], [0.2, 0.1], [0.24, 0.13], [0.3, 0.14], [0.3, -0.12], [0.0, -0.12]].map(([r, y]) => new THREE.Vector2(r, y));
    const rim = new THREE.LatheGeometry(rp, 24); rim.rotateZ(Math.PI / 2);
    const nuts = []; for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; nuts.push(new THREE.CylinderGeometry(0.018, 0.018, 0.05, 6).rotateZ(Math.PI / 2).translate(0.13, Math.sin(a) * 0.16, Math.cos(a) * 0.16).toNonIndexed()); }
    const hub = mergeGeometries([new THREE.CylinderGeometry(0.07, 0.09, 0.06, 12).rotateZ(Math.PI / 2).translate(0.13, 0, 0).toNonIndexed(), ...nuts]);
    const mk = (x, z, steer) => {
      const pivot = new THREE.Group(); pivot.position.set(x, WHEEL_R, z); this.body.add(pivot);
      const spin = new THREE.Group(); pivot.add(spin);
      this.add(spin, tire, this.rubber, 0, 0, 0);
      const side = Math.sign(x); // dish and nuts face outward
      const rm = this.add(spin, rim, this.rim, 0, 0, 0); rm.scale.x = side;
      const hb = this.add(spin, hub, this.chrome, 0, 0, 0, 0, 0, 0, false); hb.scale.x = side;
      this.wheels.push({ pivot, spin, steer });
    };
    mk(1.06, FRONT_AXLE, true); mk(-1.06, FRONT_AXLE, true);
    for (const x of [1.08, 0.76, -0.76, -1.08]) mk(x, REAR_AXLE, false);
  }

  buildLights() {
    this.spots = [];
    for (const x of [-0.82, 0.82]) {
      const s = new THREE.SpotLight(0xfff3d6, 0, 70, 0.5, 0.45, 1.2);
      s.position.set(x, 1.12, 5.5); s.target.position.set(x * 3, 0, 26); s.castShadow = false;
      this.body.add(s, s.target); this.spots.push(s);
    }
    this.cabinLight = new THREE.PointLight(0xfff0d0, 0, 8, 1.5); this.cabinLight.position.set(0, 2.9, -1.5); this.body.add(this.cabinLight);
  }

  // fake bounce light inside the cabin; dome lights come on with the headlights at dusk
  setCabinLight(daylight) {
    const on = this.headlights && daylight < 0.6;
    // skylight through the windows during the day, warm dome lights at night
    this.cabinLamps.forEach((l) => { l.intensity = daylight * 3.2 + (on ? 4 : 0.15); l.color.setHex(on && daylight < 0.3 ? 0xfff0d0 : 0xeef4ff); });
    this.cabinLight.emissiveIntensity = on ? 2.2 : 0.15 + daylight * 0.2;
  }

  // ------------------------------------------------------------- placement
  place(x, z, heading) {
    if (![x, z, heading].every(Number.isFinite)) return; // never poison the physics state
    this.pos.set(x, 0, z); this.heading = heading; this.v = 0; this.steer = 0; this.yawRate = 0; this.rpm = IDLE;
    this.gear = 1; this.reverse = false; this.parking = true;
  }
  forward() { return new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading)); }
  right() { return new THREE.Vector3(-Math.cos(this.heading), 0, Math.sin(this.heading)); }
  localToWorld(v) { return this.root.localToWorld(v.clone()); }
  speedKmh() { return Math.abs(this.v) * 3.6; }
  get mass() { return 11500 + this.passengers * 40; }

  // ------------------------------------------------------------- physics
  update(dt, input, world, weather) {
    const events = [];
    const f = this.forward();
    this.grip = weather.snow ? 0.45 : weather.wet ? 0.62 : 1; // packed snow is slipperier than a wet road
    // --- input mapping (automatic gearbox + reverse logic)
    let thr = 0, brk = 0;
    const absV = Math.abs(this.v);
    if (!this.reverse) {
      thr = input.throttle; brk = input.brake;
      if (input.brake > 0.1 && absV < 0.4 && input.throttle < 0.05) { this.reverseHold += dt; if (this.reverseHold > 0.45) { this.reverse = true; this.reverseHold = 0; } }
      else this.reverseHold = 0;
    } else {
      thr = input.brake; brk = input.throttle;
      if (input.throttle > 0.1 && absV < 0.4 && input.brake < 0.05) { this.reverseHold += dt; if (this.reverseHold > 0.3) { this.reverse = false; this.reverseHold = 0; } }
      else this.reverseHold = 0;
    }
    if (input.handbrakeToggle) this.parking = !this.parking;
    if (this.parking && thr > 0.3 && absV < 0.5) { this.parking = false; events.push({ type: 'info', text: 'Qo\'l tormozi tushirildi' }); }
    if (!this.engineOn || this.fuel <= 0) thr = 0;
    this.throttle = THREE.MathUtils.lerp(this.throttle, thr, Math.min(1, dt * 5));
    // air brakes respond with a short lag
    this.brakeAir += (brk - this.brakeAir) * Math.min(1, dt * 6);
    this.brake = this.brakeAir;
    // --- gearbox
    const dir = this.reverse ? -1 : 1;
    const wheelRpm = absV / WHEEL_R * 60 / (2 * Math.PI);
    const ratio = this.reverse ? REV : GEARS[this.gear - 1];
    let rpm = wheelRpm * ratio * FINAL;
    if (!this.reverse && this.shiftTimer <= 0) {
      if (rpm > 2150 && this.gear < 5) { this.gear++; this.shiftTimer = 0.45; }
      else if (rpm < 1050 && this.gear > 1) { this.gear--; this.shiftTimer = 0.35; }
    }
    this.shiftTimer -= dt;
    const slip = Math.max(IDLE + this.throttle * 900, rpm); // torque converter
    const targetRpm = this.engineOn && this.fuel > 0 ? Math.min(RED, rpm < IDLE + 400 ? slip : rpm) : 0;
    this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 6);
    // --- forces
    const m = this.mass;
    let Fdrive = 0;
    if (this.shiftTimer <= 0 && this.engineOn && this.fuel > 0) {
      const tq = torque(Math.max(this.rpm, 900)) * this.throttle;
      Fdrive = tq * ratio * FINAL * 0.85 / WHEEL_R;
      if (absV > 26.5 && !this.reverse) Fdrive = 0; // governor ~95 km/h
      if (this.reverse) { Fdrive *= 0.45; if (absV > 2.5) Fdrive = 0; } // reverse: slow, ~9 km/h
      // automatic transmission creep
      if (this.throttle < 0.05 && this.brake < 0.05 && !this.parking && absV < 1.6) Fdrive += 2600;
    }
    // slope along heading (from terrain): positive when the nose points uphill
    const hF = world.heightAt(this.pos.x + f.x * 3, this.pos.z + f.z * 3), hR = world.heightAt(this.pos.x - f.x * 3, this.pos.z - f.z * 3);
    const slope = Math.atan2(hF - hR, 6);
    const Froll = 0.008 * m * G, Faero = 3.3 * this.v * this.v;
    const Fbrake = this.brake * m * 6.8 * this.grip + (this.parking ? m * 4 : 0);
    const engBrake = this.throttle < 0.05 && absV > 1 ? 1100 * (this.gear <= 2 ? 1.6 : 1) : 0;
    // acceleration along +forward, then resistances oppose motion without crossing zero
    const a = (dir * Fdrive) / m - G * Math.sin(slope);
    const resist = (Froll + Faero + Fbrake + engBrake) / m;
    let v = this.v + a * dt;
    if (Math.abs(this.v) < 0.05 && Math.abs(a) <= resist) v = 0;
    else if (v !== 0) { const dv = resist * dt; v = Math.abs(v) <= dv ? 0 : v - Math.sign(v) * dv; }
    this.v = v;
    // --- steering (rate limited, less lock at speed)
    const lock = 0.62 / (1 + (this.v * this.v) / 380);
    const target = input.steer * lock;
    const rate = input.steer !== 0 ? 1.1 : 1.6;
    this.steer += THREE.MathUtils.clamp(target - this.steer, -rate * dt, rate * dt);
    let yaw = this.v * Math.tan(this.steer) / WHEELBASE;
    const latMax = 7.5 * this.grip;
    if (Math.abs(this.v * yaw) > latMax) yaw = Math.sign(yaw) * latMax / Math.max(1, Math.abs(this.v));
    this.yawRate = yaw;
    // kinematic bicycle about the rear axle
    const rear = this.pos.clone().addScaledVector(f, REAR_AXLE);
    this.heading += yaw * dt;
    const f2 = this.forward();
    rear.addScaledVector(f2, this.v * dt);
    const prev = this.pos.clone();
    this.pos.copy(rear).addScaledVector(f2, -REAR_AXLE);
    // --- collisions with static world
    const hit = this.collide(world);
    if (hit) {
      const impact = Math.abs(this.v);
      this.pos.x += hit.x; this.pos.z += hit.z;
      if (impact > 0.3) this.v *= -0.15;
      if (impact > 1.6 && this.collideCooldown <= 0) { this.damage = Math.min(100, this.damage + impact * 2.2); events.push({ type: 'collision', impact, tag: hit.tag, obj: hit.obj }); this.collideCooldown = 1.2; }
    }
    this.collideCooldown -= dt;
    const moved = this.pos.distanceTo(prev);
    this.odometer += moved;
    // dirt: more in rain and on the mountain road
    const onMtn = world.onMountain(this.pos.x, this.pos.z);
    this.dirt = Math.min(1, this.dirt + moved * 0.00005 * (weather.wet ? 2.6 : 1) * (onMtn ? 2.2 : 1));
    // fuel (scaled so a working day uses a meaningful amount)
    const power = Math.max(0, Fdrive * absV);
    if (this.engineOn) this.fuel = Math.max(0, this.fuel - dt * (0.0006 + power * 7.3e-8) * 12);
    if (this.fuel <= 0 && this.engineOn) { this.engineOn = false; events.push({ type: 'fuelEmpty' }); }
    // accelerations for comfort
    const aL = (this.v - (this._pv ?? this.v)) / Math.max(dt, 1e-3); this._pv = this.v;
    this.aLong += (aL - this.aLong) * Math.min(1, dt * 4);
    this.aLat += (this.v * yaw - this.aLat) * Math.min(1, dt * 4);
    // --- height & attitude from terrain
    const r = this.right();
    const sample = (lz, lx) => world.heightAt(this.pos.x + f2.x * lz + r.x * lx, this.pos.z + f2.z * lz + r.z * lx);
    const hfl = sample(FRONT_AXLE, -1), hfr = sample(FRONT_AXLE, 1), hrl = sample(REAR_AXLE, -1), hrr = sample(REAR_AXLE, 1);
    const yFront = (hfl + hfr) / 2, yRear = (hrl + hrr) / 2;
    this.y = yRear + (yFront - yRear) * (0 - REAR_AXLE) / WHEELBASE;
    const pitch = -Math.atan2(yFront - yRear, WHEELBASE), roll = Math.atan2(((hfl + hrl) - (hfr + hrr)) / 2, 2);
    // suspension spring for body motion
    const tp = -this.aLong * 0.008, tr = this.aLat * 0.014;
    this.pitchV += ((tp - this.pitchS) * 60 - this.pitchV * 9) * dt; this.pitchS += this.pitchV * dt;
    this.rollV += ((tr - this.rollS) * 50 - this.rollV * 8) * dt; this.rollS += this.rollV * dt;
    // --- apply transforms
    this.root.position.set(this.pos.x, this.y, this.pos.z);
    this.root.rotation.set(0, 0, 0);
    this.root.rotateY(this.heading); this.root.rotateX(pitch); this.root.rotateZ(roll);
    this.body.rotation.set(this.pitchS, 0, this.rollS);
    // wheels
    this.wheelSpin += this.v * dt / WHEEL_R;
    for (const w of this.wheels) { w.spin.rotation.x = this.wheelSpin; if (w.steer) w.pivot.rotation.y = this.steer; }
    this.wheelPivot.rotation.y = this.steer * 6;
    // doors & arms
    const dTarget = this.doors ? 1 : 0;
    this.doorAnim += THREE.MathUtils.clamp(dTarget - this.doorAnim, -dt * 1.6, dt * 1.6);
    for (const l of this.doorLeaves) l.pivot.rotation.y = l.dir * this.doorAnim * 1.45;
    this.stopArm.rotation.y = -this.doorAnim * Math.PI / 2;
    this.crossArm.rotation.y = -this.doorAnim * Math.PI / 2;
    // lights
    this.blink += dt;
    const on = (this.blink % 0.8) < 0.4;
    const left = this.hazard || this.indicator === 1, rightI = this.hazard || this.indicator === -1;
    this.ambL.emissiveIntensity = left && on ? 3 : 0; this.ambR.emissiveIntensity = rightI && on ? 3 : 0;
    const flash = (this.blink % 0.6) < 0.3;
    this.warnRed.emissiveIntensity = this.doorAnim > 0.05 ? (flash ? 4 : 0) : 0;
    this.warnAmb.emissiveIntensity = !this.doors && this.preWarn ? (flash ? 4 : 0) : 0;
    this.tailMat.emissiveIntensity = (this.headlights ? 0.8 : 0.15) + (this.brake > 0.1 || this.parking && absV < 0.1 ? 2.5 : 0);
    this.revMat.emissiveIntensity = this.reverse ? 2.5 : 0;
    this.headMat.emissiveIntensity = this.headlights ? 3 : 0.15;
    this.spots.forEach((s) => { s.intensity = this.headlights ? 60 : 0; });
    // dirt look
    this.paint.color.copy(this.paintBase).lerp(this.mud, this.dirt * 0.55);
    this.paint.roughness = 0.32 + this.dirt * 0.55;
    this.glass.opacity = 0.32 + this.dirt * 0.25;
    return events;
  }

  // 2D separating-axis test between the bus box and nearby colliders
  collide(world) {
    const f = this.forward(), r = this.right();
    const cx = this.pos.x + f.x * CENTER_Z, cz = this.pos.z + f.z * CENTER_Z;
    let total = null;
    for (const c of world.nearbyColliders(cx, cz, 10)) {
      const res = obbOverlap(cx, cz, f, r, HALF_W, HALF_L, c);
      if (res && (!total || res.depth > total.depth)) total = { ...res, tag: c.tag, obj: c };
    }
    for (const c of this.dynamicColliders || []) {
      const res = obbOverlap(cx, cz, f, r, HALF_W, HALF_L, c);
      if (res && (!total || res.depth > total.depth)) total = { ...res, tag: c.tag, obj: c };
    }
    return total ? { x: total.nx * total.depth, z: total.nz * total.depth, tag: total.tag, obj: total.obj } : null;
  }

  drawGauges(limit) {
    const c = this.gaugeCanvas.getContext('2d'); const W = 512, H = 192;
    c.fillStyle = '#0b0b0c'; c.fillRect(0, 0, W, H);
    const dial = (cx, cy, r, val, max, label, ticks, red) => {
      c.strokeStyle = '#666'; c.lineWidth = 3; c.beginPath(); c.arc(cx, cy, r, Math.PI * 0.75, Math.PI * 2.25); c.stroke();
      c.fillStyle = '#ddd'; c.font = 'bold 16px Arial'; c.textAlign = 'center';
      for (let i = 0; i <= ticks; i++) { const a = Math.PI * 0.75 + (i / ticks) * Math.PI * 1.5; c.save(); c.translate(cx, cy); c.rotate(a); c.fillStyle = red && i / ticks > red ? '#e53935' : '#ccc'; c.fillRect(r - 12, -1.5, 12, 3); c.restore(); }
      for (let i = 0; i <= ticks; i += 2) { const a = Math.PI * 0.75 + (i / ticks) * Math.PI * 1.5; c.fillText(Math.round(max * i / ticks / (label === 'x100' ? 100 : 1)), cx + Math.cos(a) * (r - 26), cy + Math.sin(a) * (r - 26) + 6); }
      const a = Math.PI * 0.75 + Math.min(1, val / max) * Math.PI * 1.5;
      c.strokeStyle = '#ff6d00'; c.lineWidth = 4; c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a) * (r - 8), cy + Math.sin(a) * (r - 8)); c.stroke();
      c.fillStyle = '#999'; c.font = '13px Arial'; c.fillText(label, cx, cy + r * 0.55);
    };
    dial(110, 100, 85, this.speedKmh(), 120, 'km/h', 12, limit ? limit / 120 : 0);
    dial(400, 100, 85, this.rpm, 3000, 'x100', 10, 0.86);
    c.fillStyle = '#ffb300'; c.font = 'bold 30px Arial'; c.textAlign = 'center';
    c.fillText(this.reverse ? 'R' : this.speedKmh() < 0.5 && this.parking ? 'P' : 'D' + this.gear, 256, 70);
    c.fillStyle = '#ddd'; c.font = '15px Arial';
    c.fillText(`Yoqilg'i ${Math.round(this.fuel / this.tank * 100)}%`, 256, 110);
    if (this.doors) { c.fillStyle = '#e53935'; c.fillText('ESHIK OCHIQ', 256, 140); }
    if (this.parking) { c.fillStyle = '#e53935'; c.fillText('(P) TORMOZ', 256, 165); }
    this.gaugeTex.needsUpdate = true;
  }
}

// OBB vs OBB (2D). Bus: centre (cx,cz), axes f (length) and r (width).
export function obbOverlap(cx, cz, f, r, hw, hl, c) {
  const ax = [[r.x, r.z], [f.x, f.z], [c.cos, -c.sin], [c.sin, c.cos]];
  // collider local axes: x-axis (cos,-sin) after rotation rot about Y; z-axis (sin,cos)
  const dx = c.cx - cx, dz = c.cz - cz;
  let best = 1e9, bn = null;
  for (const [ux, uz] of ax) {
    const pa = hw * Math.abs(r.x * ux + r.z * uz) + hl * Math.abs(f.x * ux + f.z * uz);
    const pb = c.hw * Math.abs(c.cos * ux - c.sin * uz) + c.hd * Math.abs(c.sin * ux + c.cos * uz);
    const d = dx * ux + dz * uz, o = pa + pb - Math.abs(d);
    if (!(o > 0)) return null; // also rejects NaN
    if (o < best) { best = o; bn = d > 0 ? [-ux, -uz] : [ux, uz]; }
  }
  return { depth: best, nx: bn[0], nz: bn[1] };
}

// Black-green vinyl with fine grain, like school bus seat covers.
function vinylTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  x.fillStyle = '#d9d9d9'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) { const g = 200 + Math.random() * 55 | 0; x.fillStyle = `rgb(${g},${g},${g})`; x.fillRect(Math.random() * 256, Math.random() * 256, 1.5, 1.5); }
  x.strokeStyle = 'rgba(120,120,120,0.5)'; x.lineWidth = 2; // stitched panels
  for (const y of [64, 192]) { x.beginPath(); x.moveTo(0, y); x.lineTo(256, y); x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
// Ribbed rubber floor covering.
function floorTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  x.fillStyle = '#9a9a9a'; x.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 8) { x.fillStyle = '#b8b8b8'; x.fillRect(0, y, 256, 3); x.fillStyle = '#7c7c7c'; x.fillRect(0, y + 3, 256, 1); }
  for (let i = 0; i < 4000; i++) { x.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`; x.fillRect(Math.random() * 256, Math.random() * 256, 2, 2); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 30); t.colorSpace = THREE.SRGBColorSpace; return t;
}
