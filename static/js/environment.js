// Sky, sun/moon, day-night cycle, fog, rain and stars.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

export const WEATHER = {
  clear: { name: 'Ochiq', icon: '☀️', fog: [500, 2600], sun: 1, turb: 2, wet: 0, rain: 0 },
  cloudy: { name: 'Bulutli', icon: '⛅', fog: [300, 1800], sun: 0.55, turb: 8, wet: 0, rain: 0 },
  rain: { name: 'Yomg\'ir', icon: '🌧️', fog: [90, 800], sun: 0.25, turb: 14, wet: 1, rain: 1 },
  fog: { name: 'Tuman', icon: '🌫️', fog: [25, 260], sun: 0.4, turb: 12, wet: 0.3, rain: 0 },
  snow: { name: 'Qor', icon: '❄️', fog: [70, 650], sun: 0.4, turb: 12, wet: 0.6, rain: 0, snow: 1 },
};

export class Environment {
  constructor(scene, renderer, world) {
    this.scene = scene; this.renderer = renderer; this.world = world;
    this.sky = new Sky(); this.sky.scale.setScalar(9000); scene.add(this.sky);
    const u = this.sky.material.uniforms;
    u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.005; u.mieDirectionalG.value = 0.8;
    this.sun = new THREE.DirectionalLight(0xfff1dc, 3);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera; sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 700;
    this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0003; this.sun.shadow.normalBias = 0.025; this.sun.shadow.radius = 3;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xbcd7ff, 0x4a5a35, 0.8); scene.add(this.hemi);
    scene.fog = new THREE.Fog(0xb8c8d8, 500, 2600);
    // stars
    const sp = []; for (let i = 0; i < 2500; i++) { const v = new THREE.Vector3().randomDirection(); if (v.y < 0.05) v.y = Math.abs(v.y) + 0.05; v.multiplyScalar(4000); sp.push(v.x, v.y, v.z); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    scene.add(this.stars);
    // cloud layer: tileable fbm noise baked once, coverage/colour driven by a small shader
    this.clouds = this.buildClouds(); scene.add(this.clouds);
    this.cloudCov = 0.5;
    // rain streaks
    this.RN = 6000; const rp = new Float32Array(this.RN * 6);
    for (let i = 0; i < this.RN; i++) { const x = (Math.random() - 0.5) * 70, y = Math.random() * 35, z = (Math.random() - 0.5) * 70; rp.set([x, y, z, x, y - 0.6, z], i * 6); }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(rp, 3));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xaabbcc, transparent: true, opacity: 0.45, depthWrite: false }));
    this.rain.frustumCulled = false; this.rain.visible = false; scene.add(this.rain);
    // snowflakes: soft round sprites drifting down around the camera
    this.SN = 5000; const snp = new Float32Array(this.SN * 3); this.snowPhase = new Float32Array(this.SN);
    for (let i = 0; i < this.SN; i++) { snp.set([(Math.random() - 0.5) * 60, Math.random() * 30, (Math.random() - 0.5) * 60], i * 3); this.snowPhase[i] = Math.random() * 6.28; }
    const sg2 = new THREE.BufferGeometry(); sg2.setAttribute('position', new THREE.BufferAttribute(snp, 3));
    const fc = document.createElement('canvas'); fc.width = fc.height = 32; const fx = fc.getContext('2d');
    const grd = fx.createRadialGradient(16, 16, 0, 16, 16, 16); grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.45, 'rgba(255,255,255,0.75)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    fx.fillStyle = grd; fx.fillRect(0, 0, 32, 32);
    this.snow = new THREE.Points(sg2, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(fc), size: 0.11, sizeAttenuation: true, transparent: true, opacity: 0.9, depthWrite: false, color: 0xffffff }));
    this.snow.frustumCulled = false; this.snow.visible = false; scene.add(this.snow);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene(); this.envSky = new Sky(); this.envSky.scale.setScalar(1000); this.envScene.add(this.envSky);
    this.lastEnv = -999; this.weather = WEATHER.clear; this.kind = 'clear'; this.wet = 0; this.nightK = 0; this.daylight = 1;
    this.sunDir = new THREE.Vector3(); this.envMats = [];
  }

  buildClouds() {
    const N = 256, data = new Uint8Array(N * N * 4);
    const hash = (x, y) => { const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); };
    const vnoise = (x, y, p) => { // periodic value noise with period p
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), m = (a) => ((a % p) + p) % p;
      const a = hash(m(xi), m(yi)), b = hash(m(xi + 1), m(yi)), c = hash(m(xi), m(yi + 1)), d = hash(m(xi + 1), m(yi + 1));
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let n = 0, amp = 0.5, f = 4;
      for (let o = 0; o < 6; o++) { n += vnoise(x / N * f, y / N * f, f) * amp; amp *= 0.5; f *= 2; }
      const i = (y * N + x) * 4, val = Math.round(Math.min(1, n) * 255); data[i] = data[i + 1] = data[i + 2] = val; data[i + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, N, N); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.needsUpdate = true;
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, side: THREE.BackSide,
      uniforms: { map: { value: tex }, cov: { value: 0.5 }, offset: { value: new THREE.Vector2() }, lit: { value: new THREE.Color(1, 1, 1) }, shade: { value: new THREE.Color(0.6, 0.65, 0.72) }, opacity: { value: 1 } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform sampler2D map; uniform float cov; uniform vec2 offset; uniform vec3 lit; uniform vec3 shade; uniform float opacity; varying vec3 vDir;
        void main(){
          if (vDir.y < 0.0) discard;
          vec2 uv = vDir.xz / (vDir.y + 0.12) * 0.35 + offset;   // flat cloud plane projected onto the dome
          float n = texture2D(map, uv).r * 0.7 + texture2D(map, uv * 2.7 + 0.31).r * 0.3;
          float a = smoothstep(1.0 - cov, 1.0 - cov + 0.28, n);
          float dens = smoothstep(1.0 - cov, 1.0, n);
          vec3 col = mix(lit, shade, dens * 0.85);
          float horizon = smoothstep(0.0, 0.18, vDir.y);
          gl_FragColor = vec4(col, a * horizon * opacity);
        }`,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(4200, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), mat);
    mesh.renderOrder = -2; mesh.frustumCulled = false;
    return mesh;
  }

  setWeather(kind) {
    this.kind = kind; this.weather = WEATHER[kind]; this.rain.visible = !!this.weather.rain; this.snow.visible = !!this.weather.snow; this.lastEnv = -999;
    if (this.world.snowU) this.world.snowU.value = this.weather.snow ? 0.9 : 0; // the town is already white on a snowy morning
  }

  update(dt, minutes, focus, camera) {
    const h = minutes / 60;
    // sunrise 06:10, sunset 19:10 (spring in Central Asia)
    const dayT = (h - 6.17) / 13;
    const el = Math.sin(Math.PI * dayT) * 62 * Math.PI / 180 - (dayT < 0 || dayT > 1 ? 0.25 : 0);
    const az = (90 + 180 * dayT) * Math.PI / 180;
    this.sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
    const w = this.weather;
    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir); u.turbidity.value = w.turb;
    this.nightK = smooth(0.05, -0.12, el);
    this.daylight = 1 - this.nightK;
    const low = smooth(0.35, 0.02, el);
    this.sun.color.setRGB(1, 0.95 - low * 0.35, 0.86 - low * 0.55);
    const moon = this.nightK;
    this.sun.intensity = (0.6 + Math.min(1, Math.sin(Math.max(0, el)) * 1.6) * 2.0) * w.sun * (el > 0 ? 1 : 0) + moon * 0.09;
    if (el < 0) { this.sun.color.setRGB(0.55, 0.65, 0.95); this.sunDir.set(0.3, 0.8, 0.2).normalize(); }
    // shadow box sits ahead of the camera (where the player looks) and snaps to whole shadow texels, so edges stay crisp and don't shimmer
    const fwd = camera.getWorldDirection(this._fwd || (this._fwd = new THREE.Vector3())); fwd.y = 0;
    if (fwd.lengthSq() > 1e-6) fwd.normalize();
    const center = (this._sc || (this._sc = new THREE.Vector3())).copy(camera.position).addScaledVector(fwd, 30); center.y = focus.y;
    const texel = (this.sun.shadow.camera.right - this.sun.shadow.camera.left) / this.sun.shadow.mapSize.x;
    const q = this._q || (this._q = new THREE.Quaternion()); q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.sunDir);
    const ls = center.clone().applyQuaternion(q.clone().invert()); ls.x = Math.round(ls.x / texel) * texel; ls.y = Math.round(ls.y / texel) * texel; ls.applyQuaternion(q);
    this.sun.position.copy(ls).addScaledVector(this.sunDir, 300);
    this.sun.target.position.copy(ls);
    // sky fill: blue from above, warm green bounce from the ground; golden hour tints both
    this.hemi.intensity = 0.1 + this.daylight * (1.15 - (1 - w.sun) * 0.15);
    this.hemi.color.setRGB(0.66 + low * 0.25 - moon * 0.4, 0.76 + low * 0.08 - moon * 0.4, 1 - low * 0.15);
    this.hemi.groundColor.setRGB(0.36 + low * 0.1, 0.34, 0.22).multiplyScalar(0.25 + this.daylight * 0.75);
    // fog colour follows the horizon
    const fc = new THREE.Color().setRGB(0.72, 0.79, 0.86).lerp(new THREE.Color(0.78, 0.62, 0.5), low * 0.6 * this.daylight).lerp(new THREE.Color(0.03, 0.04, 0.07), this.nightK);
    if (w.snow) fc.lerp(new THREE.Color(0.8, 0.83, 0.88).multiplyScalar(0.25 + this.daylight * 0.75), 0.65);
    else if (w.rain || this.kind === 'fog') fc.lerp(new THREE.Color(0.55, 0.58, 0.62).multiplyScalar(0.3 + this.daylight * 0.7), 0.6);
    this.scene.fog.color.copy(fc); if (this.world.distant) this.world.distant.material.color.copy(fc).lerp(new THREE.Color(0.42, 0.5, 0.6).multiplyScalar(0.12 + this.daylight * 0.88), 0.4).multiplyScalar(0.85); if (w.snow && this.world.distant) this.world.distant.material.color.lerp(new THREE.Color(1, 1, 1).multiplyScalar(0.3 + this.daylight * 0.7), 0.12); this.scene.fog.near = w.fog[0]; this.scene.fog.far = w.fog[1];
    this.stars.material.opacity = this.nightK * (w.rain ? 0.1 : 0.9);
    this.stars.position.copy(camera.position);
    // clouds: coverage per weather, drift with wind, warm tint at sunrise/sunset, dark at night
    const covT = { clear: 0.32, cloudy: 0.62, rain: 0.92, fog: 0.75, snow: 0.88 }[this.kind] ?? 0.4;
    this.cloudCov += (covT - this.cloudCov) * Math.min(1, dt * 0.3);
    const cu = this.clouds.material.uniforms;
    cu.cov.value = this.cloudCov; cu.offset.value.x += dt * 0.0012; cu.offset.value.y += dt * 0.0005;
    const day = this.daylight, warm = low * day;
    cu.lit.value.setRGB(1, 0.97 - warm * 0.25, 0.94 - warm * 0.45).multiplyScalar(0.08 + day * 0.92 * (w.rain ? 0.6 : 1));
    cu.shade.value.setRGB(0.55, 0.58, 0.65).multiplyScalar(0.05 + day * 0.85 * (w.rain ? 0.55 : 1));
    cu.opacity.value = 0.92;
    this.clouds.position.copy(camera.position);
    // brighter exposure at dusk/night so dim scenes stay readable (the eye adapts), slightly lower under overcast glare
    this.renderer.toneMappingExposure = 0.78 - this.daylight * 0.06 + (w.sun < 0.6 ? 0.06 : 0);
    // wet roads
    this.wet += ((w.wet) - this.wet) * Math.min(1, dt * 0.2);
    this.world.setWet(this.wet);
    this.world.setNight(Math.max(this.nightK, w.rain ? 0.4 : 0, h < 7 ? 0.3 : 0));
    // snow follows the camera: slow fall with a little sideways sway
    if (this.snow.visible) {
      const p = this.snow.geometry.attributes.position.array, cx = camera.position.x, cy = camera.position.y, cz = camera.position.z, t = performance.now() / 1000;
      for (let i = 0; i < this.SN; i++) {
        const o = i * 3, ph = this.snowPhase[i];
        p[o] += Math.sin(t * 0.9 + ph) * dt * 0.5 + dt * 0.4; p[o + 1] -= dt * (1.1 + (ph % 1) * 0.6); p[o + 2] += Math.cos(t * 0.7 + ph) * dt * 0.4;
        if (p[o + 1] < cy - 6 || Math.abs(p[o] - cx) > 30 || Math.abs(p[o + 2] - cz) > 30) { p[o] = cx + (Math.random() - 0.5) * 60; p[o + 2] = cz + (Math.random() - 0.5) * 60; p[o + 1] = cy + 4 + Math.random() * 22; }
      }
      this.snow.geometry.attributes.position.needsUpdate = true;
      this.snow.material.color.setScalar(0.35 + this.daylight * 0.65);
    }
    // rain follows the camera
    if (this.rain.visible) {
      const p = this.rain.geometry.attributes.position.array, cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
      for (let i = 0; i < this.RN; i++) {
        const o = i * 6; let y = p[o + 1] - dt * 22;
        if (y < cy - 8 || Math.abs(p[o] - cx) > 35 || Math.abs(p[o + 2] - cz) > 35) {
          const x = cx + (Math.random() - 0.5) * 70, z = cz + (Math.random() - 0.5) * 70; y = cy + 6 + Math.random() * 25;
          p[o] = x; p[o + 2] = z; p[o + 3] = x + 0.08; p[o + 5] = z;
        }
        p[o + 1] = y; p[o + 4] = y - 0.7;
      }
      this.rain.geometry.attributes.position.needsUpdate = true;
    }
    // environment map for reflections (refresh every ~10 game minutes)
    // three r160 has no scene.environmentIntensity, so reflections go only on chosen (shiny) materials
    for (const m of this.envMats) m.envMapIntensity = this.daylight * this.daylight * (m.userData.envK ?? 0.35);
    if (Math.abs(minutes - this.lastEnv) > 10) {
      this.lastEnv = minutes;
      const eu = this.envSky.material.uniforms;
      eu.sunPosition.value.copy(this.sunDir); eu.turbidity.value = w.turb; eu.rayleigh.value = 1.6;
      if (this.envRT) this.envRT.dispose();
      this.envRT = this.pmrem.fromScene(this.envScene, 0.04);
      for (const m of this.envMats) { m.envMap = this.envRT.texture; m.needsUpdate = true; }
    }
  }
}
