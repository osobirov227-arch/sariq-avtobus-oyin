// Procedural audio with the Web Audio API: diesel engine, air brakes, doors, horn,
// indicator relay, reverse beeper, rain, birds and children chatter. No sound files.
export class Audio {
  constructor() { this.ctx = null; this.volume = 0.7; }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    const ctx = this.ctx = new C();
    this.master = ctx.createGain(); this.master.gain.value = this.volume; this.master.connect(ctx.destination);
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    const noise = () => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };
    // engine: firing-frequency oscillators through a low-pass + intake noise
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 400;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    this.o1 = ctx.createOscillator(); this.o1.type = 'sawtooth';
    this.o2 = ctx.createOscillator(); this.o2.type = 'square';
    const g2 = ctx.createGain(); g2.gain.value = 0.5;
    this.o1.connect(this.engFilter); this.o2.connect(g2); g2.connect(this.engFilter);
    this.engFilter.connect(this.engGain); this.engGain.connect(this.master);
    this.o1.start(); this.o2.start();
    const n1 = noise(); this.intake = ctx.createBiquadFilter(); this.intake.type = 'bandpass'; this.intake.frequency.value = 900; this.intake.Q.value = 0.8;
    this.intakeGain = ctx.createGain(); this.intakeGain.gain.value = 0; n1.connect(this.intake); this.intake.connect(this.intakeGain); this.intakeGain.connect(this.master);
    // rain
    const n2 = noise(); const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1500;
    this.rainGain = ctx.createGain(); this.rainGain.gain.value = 0; n2.connect(hp); hp.connect(this.rainGain); this.rainGain.connect(this.master);
    // children chatter (band-passed noise with wobble)
    const n3 = noise(); this.chat = ctx.createBiquadFilter(); this.chat.type = 'bandpass'; this.chat.frequency.value = 1300; this.chat.Q.value = 3;
    this.chatGain = ctx.createGain(); this.chatGain.gain.value = 0; n3.connect(this.chat); this.chat.connect(this.chatGain); this.chatGain.connect(this.master);
    // tyre / road noise
    const n4 = noise(); this.road = ctx.createBiquadFilter(); this.road.type = 'lowpass'; this.road.frequency.value = 300;
    this.roadGain = ctx.createGain(); this.roadGain.gain.value = 0; n4.connect(this.road); this.road.connect(this.roadGain); this.roadGain.connect(this.master);
    // horn
    this.hornGain = ctx.createGain(); this.hornGain.gain.value = 0;
    const hf = ctx.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 1800;
    for (const f of [330, 415]) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f; o.connect(hf); o.start(); }
    hf.connect(this.hornGain); this.hornGain.connect(this.master);
    this.lastBlink = false; this.beepT = 0; this.birdT = 2; this.prevV = 0; this.brakeHeld = 0;
  }

  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }

  burst({ freq = 2000, q = 1, dur = 0.5, gain = 0.4, type = 'bandpass', sweep = 0 }) {
    if (!this.ctx) return; const ctx = this.ctx, t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(50, freq + sweep), t + dur); f.Q.value = q;
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t); s.stop(t + dur + 0.05);
  }
  tone(freq, dur, gain = 0.2, type = 'sine', when = 0) {
    if (!this.ctx) return; const ctx = this.ctx, t = ctx.currentTime + when;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }
  door() { this.burst({ freq: 2500, q: 0.7, dur: 0.9, gain: 0.35, sweep: -1800 }); this.tone(90, 0.25, 0.3, 'triangle', 0.75); }
  airBrake() { this.burst({ freq: 3500, q: 0.5, dur: 1.1, gain: 0.25, type: 'highpass' }); }
  clunk() { this.tone(70, 0.2, 0.35, 'triangle'); }
  good() { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.25, 0.15, 'sine', i * 0.09)); }
  bad() { this.tone(180, 0.35, 0.2, 'sawtooth'); this.tone(140, 0.4, 0.2, 'sawtooth', 0.15); }
  crash() { this.burst({ freq: 400, q: 0.4, dur: 0.6, gain: 0.8, type: 'lowpass' }); this.tone(60, 0.5, 0.5, 'triangle'); }
  pump() { this.burst({ freq: 800, q: 2, dur: 0.4, gain: 0.08 }); }
  bell() { [1320, 1320].forEach((f, i) => this.tone(f, 0.6, 0.12, 'triangle', i * 0.35)); }

  update(dt, bus, env, passengers, horn, inside) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, on = bus.engineOn && bus.fuel > 0;
    const fire = Math.max(20, bus.rpm / 60 * 3);
    this.o1.frequency.setTargetAtTime(fire, t, 0.05); this.o2.frequency.setTargetAtTime(fire * 0.5, t, 0.05);
    this.engFilter.frequency.setTargetAtTime(250 + bus.throttle * 900 + bus.rpm * 0.15, t, 0.08);
    const vol = inside ? 0.7 : 1;
    this.engGain.gain.setTargetAtTime(on ? (0.07 + bus.throttle * 0.09) * vol : 0, t, 0.1);
    this.intakeGain.gain.setTargetAtTime(on ? bus.throttle * 0.05 * (bus.rpm / 2600) : 0, t, 0.1);
    const sp = Math.abs(bus.v);
    this.roadGain.gain.setTargetAtTime(Math.min(0.25, sp * 0.012) * (env.wet > 0.5 ? 1.6 : 1), t, 0.2);
    this.rainGain.gain.setTargetAtTime(env.weather.rain ? (inside ? 0.06 : 0.12) : 0, t, 0.5);
    this.chatGain.gain.setTargetAtTime(passengers > 0 && inside ? Math.min(0.06, passengers * 0.006) * (0.6 + Math.sin(t * 3.1) * 0.4) : 0, t, 0.3);
    this.chat.frequency.setTargetAtTime(1100 + Math.sin(t * 7.3) * 300, t, 0.1);
    this.hornGain.gain.setTargetAtTime(horn ? 0.12 : 0, t, 0.02);
    // indicator relay
    const blinking = bus.hazard || bus.indicator !== 0, phase = (bus.blink % 0.8) < 0.4;
    if (blinking && phase !== this.lastBlink) this.burst({ freq: phase ? 3000 : 2000, q: 4, dur: 0.04, gain: 0.25 });
    this.lastBlink = phase;
    // reverse beeper
    if (bus.reverse) { this.beepT -= dt; if (this.beepT <= 0) { this.tone(1050, 0.35, 0.08, 'square'); this.beepT = 0.9; } } else this.beepT = 0;
    // air brake release when coming to a stop after braking
    if (bus.brake > 0.2) this.brakeHeld += dt;
    if (this.prevV > 0.6 && sp < 0.05 && this.brakeHeld > 0.6) { this.airBrake(); this.brakeHeld = 0; }
    if (sp > 1) this.brakeHeld = Math.min(this.brakeHeld, 2);
    this.prevV = sp;
    // birds during daytime when it is dry
    this.birdT -= dt;
    if (this.birdT <= 0 && env.daylight > 0.7 && !env.weather.rain) {
      const b = 2500 + Math.random() * 1500;
      for (let i = 0; i < 3; i++) this.tone(b + Math.random() * 600, 0.08, 0.03, 'sine', i * 0.11);
      this.birdT = 3 + Math.random() * 6;
    }
  }
}
