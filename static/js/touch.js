// On-screen controls for phones and tablets: a steering wheel you turn with one thumb, gas and brake
// pedals for the other, and small buttons for doors, camera, handbrake and the rest. Buttons feed the
// same key set the keyboard uses, so the game logic does not care where the input came from.

export function isTouchDevice() {
  return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}

export function setupTouch(keys, pressed) {
  const state = { steer: 0, active: false, wheelHeld: false, lookDX: 0, lookDY: 0 };
  const root = document.createElement('div');
  root.id = 'touch';
  root.innerHTML = `
    <div class="t-wheel" id="t-wheel"><div class="t-wheel-rim"><div class="t-wheel-spoke"></div><div class="t-wheel-hub"></div></div></div>
    <div class="t-pedals">
      <div class="t-pedal t-brake" data-key="KeyS">TORMOZ</div>
      <div class="t-pedal t-gas" data-key="KeyW">GAZ</div>
    </div>
    <div class="t-btns">
      <div class="t-btn t-big" data-tap="KeyO" title="Eshik">🚪</div>
      <div class="t-btn" data-tap="Space" title="Qo'l tormozi">P</div>
      <div class="t-btn" data-tap="KeyF" title="Xizmat">⛽</div>
      <div class="t-btn" data-tap="KeyC" title="Kamera">🎥</div>
      <div class="t-btn" data-tap="KeyQ" title="Chap signal">◀</div>
      <div class="t-btn" data-tap="KeyE" title="O'ng signal">▶</div>
      <div class="t-btn" data-hold="KeyH" title="Signal">📯</div>
      <div class="t-btn" data-tap="KeyL" title="Faralar">💡</div>
      <div class="t-btn" data-tap="KeyT" title="Vaqtni o'tkazish">⏩</div>
      <div class="t-btn" data-tap="KeyR" title="Evakuator">🛻</div>
      <div class="t-btn" data-tap="KeyX" title="Avariya chiroqlari">⚠</div>
      <div class="t-btn" data-tap="Escape" title="Pauza">⏸</div>
    </div>`;
  document.body.appendChild(root); document.body.classList.add('touch');

  // hold buttons (pedals, horn): key is down while the finger stays on it
  const hold = (el, code) => {
    const on = (e) => { e.preventDefault(); if (!keys.has(code)) pressed.add(code); keys.add(code); el.classList.add('on'); };
    const off = (e) => { e.preventDefault(); keys.delete(code); el.classList.remove('on'); };
    el.addEventListener('pointerdown', on); el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off); el.addEventListener('pointerleave', off);
  };
  root.querySelectorAll('[data-key]').forEach((el) => hold(el, el.dataset.key));
  root.querySelectorAll('[data-hold]').forEach((el) => hold(el, el.dataset.hold));
  // tap buttons: one press per tap
  root.querySelectorAll('[data-tap]').forEach((el) => {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); pressed.add(el.dataset.tap); el.classList.add('on'); setTimeout(() => el.classList.remove('on'), 150); });
  });

  // steering wheel: angle of the finger around the wheel centre, up to ±135°, springs back on release
  const wheel = root.querySelector('#t-wheel'), rim = wheel.firstElementChild;
  let pid = null, startAng = 0, baseSteer = 0;
  const ang = (e) => { const r = wheel.getBoundingClientRect(); return Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))); };
  wheel.addEventListener('pointerdown', (e) => { e.preventDefault(); pid = e.pointerId; wheel.setPointerCapture(pid); startAng = ang(e); baseSteer = state.steer; state.wheelHeld = true; });
  wheel.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) return;
    let d = ang(e) - startAng; d = Math.atan2(Math.sin(d), Math.cos(d));
    state.steer = Math.max(-1, Math.min(1, baseSteer - d / 2.36)); // turning clockwise steers right (negative in game)
  });
  const release = (e) => { if (e.pointerId !== pid) return; pid = null; state.wheelHeld = false; };
  wheel.addEventListener('pointerup', release); wheel.addEventListener('pointercancel', release);

  // drag on the empty screen to look around in the cockpit
  let lookId = null, lx = 0, ly = 0;
  addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || e.target.tagName !== 'CANVAS' || lookId !== null) return;
    lookId = e.pointerId; lx = e.clientX; ly = e.clientY;
  });
  addEventListener('pointermove', (e) => { if (e.pointerId !== lookId) return; state.lookDX += e.clientX - lx; state.lookDY += e.clientY - ly; lx = e.clientX; ly = e.clientY; });
  const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
  addEventListener('pointerup', endLook); addEventListener('pointercancel', endLook);
  state.looking = () => lookId !== null;

  state.update = (dt) => {
    if (!state.wheelHeld) state.steer -= Math.sign(state.steer) * Math.min(Math.abs(state.steer), dt * 2.2); // self-centring
    rim.style.transform = `rotate(${-state.steer * 135}deg)`;
  };
  state.show = (on) => { root.classList.toggle('show', on); state.active = on; };
  return state;
}
