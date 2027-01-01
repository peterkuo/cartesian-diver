'use strict';

(() => {
  const TAU = Math.PI * 2;

  const GEOM = Object.freeze({
    deskY: -1.14,
    baseTopY: -0.96,
    floorY: -0.935,
    rimY: 0.96,
    waterBaseY: 0.855,
    collarBotY: 0.932,
    collarTopY: 1.006,
    capTopY: 1.105,
    rOut: 0.380,
    rIn: 0.342,
    rBase: 0.465,
    rDiver: 0.094,
    yFloat: 0.635,
    yHover: -0.05,
    yFloor: -0.695
  });

  const PHYS_DEFAULTS = Object.freeze({
    v0: 0.72,          // Trapped air fraction at atmospheric pressure (P_ext = 0)
    alpha: 1.38,       // Boyle's-law pressure compression coefficient
    pCrit: 0.42,       // Critical neutral-buoyancy squeeze pressure
    gBuoy: 15.4,       // Hydrostatic buoyancy gain (crisp ~1.6s full dive & ~1.4s buoyant ascent)
    kStrat: 0.22,      // Gentle thermal/compressibility mid-column stability gradient
    dragLin: 1.92,
    dragQuad: 2.55,
    jetSpinGain: 17.5, // Tangential water-jet reaction torque on curved helical glass tail
    vaneSpinGain: 2.9, // Helical tail hydrodynamic spin coupling
    spinDamp: 1.82,
    membraneRate: 11.5,
    subStep: 1 / 240,
    maxFrameDt: 0.05
  });

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function wrapAngle(a) {
    let r = a % TAU;
    if (r > Math.PI) r -= TAU;
    if (r < -Math.PI) r += TAU;
    return r;
  }

  function createCartesianDiverPhysics(overrides) {
    const P = Object.assign({}, PHYS_DEFAULTS, overrides || {});
    const vCrit = P.v0 / (1 + P.alpha * P.pCrit);
    const kMeniscus = 88.0;
    const aTop0 = P.gBuoy * (P.v0 - vCrit) - P.kStrat * (GEOM.yFloat - GEOM.yHover);
    const ySurfStart = GEOM.yFloat - aTop0 / kMeniscus;
    const MAX_BUBBLES = 6;

    function makeInitialBubbles() {
      return [
        { active: true, x: 0.032, y: -0.04, z: 0.018, vy: 0.36, r: 0.016, phase: 0.4 },
        { active: true, x: -0.024, y: -0.15, z: 0.025, vy: 0.33, r: 0.013, phase: 1.9 },
        { active: true, x: 0.018, y: -0.27, z: -0.020, vy: 0.30, r: 0.011, phase: 3.5 },
        { active: false, x: 0, y: -0.5, z: 0, vy: 0.3, r: 0.012, phase: 0 },
        { active: false, x: 0, y: -0.5, z: 0, vy: 0.3, r: 0.012, phase: 0 },
        { active: false, x: 0, y: -0.5, z: 0, vy: 0.3, r: 0.012, phase: 0 }
      ];
    }

    // Welcoming initial ascent so opening view showcases buoyant motion & micro-bubbles, settling cleanly to rest in ~2.8s
    const state = {
      y: 0.24,
      vy: 0.22,
      psi: 0.42,
      omega: 1.25,
      x: 0.010,
      z: 0.008,
      pExt: 0.0,
      pTarget: 0.0,
      manualPressure: 0.0,
      pressing: false,
      hoverLocked: false,
      pulseActive: false,
      pulseTime: 0,
      pulsePhase: 0, // 0 = squeezing down, 1 = releasing up
      airFrac: P.v0,
      waterY: GEOM.waterBaseY,
      tintIndex: 0,  // 0 = Cobalt Murano, 1 = Ruby Venetian, 2 = Emerald Glass
      bubbleCooldown: 0,
      lastBubblePop: 0,
      lastJetRate: 0,
      atRest: false,
      bubbles: makeInitialBubbles()
    };

    function computeAirFraction(pExt) {
      const p = clamp(Number.isFinite(pExt) ? pExt : 0, 0, 1.25);
      return P.v0 / (1 + P.alpha * p);
    }

    function getTailNozzleWorld() {
      // Local tail tip sits at (0.044, -0.208, 0.016) rotated by psi
      const cs = Math.cos(state.psi);
      const sn = Math.sin(state.psi);
      const lx = 0.044;
      const lz = 0.016;
      return {
        x: state.x + lx * cs + lz * sn,
        y: state.y - 0.208,
        z: state.z - lx * sn + lz * cs
      };
    }

    function spawnMicroBubble(strength) {
      let slot = null;
      for (let i = 0; i < MAX_BUBBLES; i++) {
        if (!state.bubbles[i].active) {
          slot = state.bubbles[i];
          break;
        }
      }
      if (!slot) return false;
      const tip = getTailNozzleWorld();
      if (tip.y >= state.waterY - 0.05) return false;
      const idx = state.bubbles.indexOf(slot);
      const jitter = ((idx * 0.6180339) % 1) - 0.5;
      slot.active = true;
      slot.x = clamp(tip.x + jitter * 0.016, -0.24, 0.24);
      slot.y = Math.max(GEOM.floorY + 0.03, tip.y - 0.008);
      slot.z = clamp(tip.z - jitter * 0.014, -0.24, 0.24);
      slot.r = clamp(0.0105 + Math.min(0.0085, strength * 0.012) + (idx % 3) * 0.0018, 0.010, 0.020);
      slot.vy = 0.26 + slot.r * 7.5;
      slot.phase = idx * 1.7 + state.psi;
      return true;
    }

    function sanitize() {
      if (!Number.isFinite(state.y) || !Number.isFinite(state.vy) ||
          !Number.isFinite(state.psi) || !Number.isFinite(state.omega) ||
          !Number.isFinite(state.pExt)) {
        state.y = GEOM.yFloat;
        state.vy = 0;
        state.psi = 0.42;
        state.omega = 0;
        state.pExt = 0;
        state.pTarget = 0;
      }
      state.pExt = clamp(state.pExt, 0, 1);
      state.pTarget = clamp(state.pTarget, 0, 1);
      state.y = clamp(state.y, GEOM.yFloor - 0.04, GEOM.yFloat + 0.05);
      state.vy = clamp(state.vy, -2.5, 2.5);
      state.omega = clamp(state.omega, -14, 14);
      if (Math.abs(state.psi) > 2000) state.psi = wrapAngle(state.psi);
      state.airFrac = computeAirFraction(state.pExt);
      state.waterY = GEOM.waterBaseY + 0.016 * (P.v0 - state.airFrac) - 0.012 * state.pExt;
    }

    function stepSingle(h) {
      // Determine desired diaphragm pressure pTarget
      if (state.pressing) {
        state.pTarget = clamp(state.manualPressure, 0, 1);
      } else if (state.pulseActive) {
        state.pulseTime += h;
        if (state.pulsePhase === 0) {
          state.pTarget = 0.94;
          if ((state.y <= GEOM.yFloor + 0.055 && state.pulseTime >= 1.15) || state.pulseTime >= 2.15) {
            state.pulsePhase = 1;
            state.pulseTime = 0;
          }
        } else {
          state.pTarget = 0.0;
          if (state.y >= GEOM.yFloat - 0.025 && Math.abs(state.vy) < 0.04 && state.pulseTime >= 0.8) {
            state.pulseActive = false;
            state.pulsePhase = 0;
            state.pulseTime = 0;
          }
        }
      } else if (state.hoverLocked) {
        // Closed-loop tactile finger trim maintaining neutral buoyancy right at mid-column yHover!
        const trim = clamp(0.52 * (state.y - GEOM.yHover) + 0.36 * state.vy, -0.16, 0.16);
        state.pTarget = clamp(P.pCrit + trim, 0.24, 0.60);
      } else {
        state.pTarget = 0.0;
      }

      const prevP = state.pExt;
      const dp = (state.pTarget - prevP) * Math.min(1, P.membraneRate * h);
      state.pExt = clamp(prevP + dp, 0, 1);
      const dpDt = dp / Math.max(h, 1e-5);

      // Boyle's Law: V_air = V_0 / (1 + alpha * P_ext)
      const denom = 1 + P.alpha * state.pExt;
      state.airFrac = P.v0 / denom;
      const dAirDt = (-P.v0 * P.alpha * dpDt) / (denom * denom);
      state.lastJetRate = dAirDt;
      state.waterY = GEOM.waterBaseY + 0.016 * (P.v0 - state.airFrac) - 0.012 * state.pExt;

      // Vertical hydrostatic buoyancy + exact meniscus immersion equilibrium at yFloat + glass floor cushion + water drag
      let ay = P.gBuoy * (state.airFrac - vCrit) - P.kStrat * (state.y - GEOM.yHover);
      if (state.y > ySurfStart) {
        ay += -kMeniscus * (state.y - ySurfStart) - 7.5 * Math.max(0, state.vy);
      }
      if (state.y < GEOM.yFloor) {
        ay += 72.0 * (GEOM.yFloor - state.y) - 7.5 * Math.min(0, state.vy);
      }
      ay -= P.dragLin * state.vy + P.dragQuad * state.vy * Math.abs(state.vy);

      state.vy += ay * h;
      state.y += state.vy * h;

      // Tangential helical tail nozzle reaction-jet torque + hydrodynamic swirl
      const dOmega = -P.jetSpinGain * dAirDt + P.vaneSpinGain * state.vy - P.spinDamp * state.omega;
      state.omega += dOmega * h;
      state.psi += state.omega * h;

      // Delicate 3D precession inside the water column (strictly clear of R_IN = 0.342)
      const swirlAmp = 0.008 + 0.012 * clamp(Math.abs(state.vy) + Math.abs(state.omega) * 0.15, 0, 1);
      const tx = Math.cos(state.psi * 0.85) * swirlAmp;
      const tz = Math.sin(state.psi * 0.85) * swirlAmp;
      state.x += (tx - state.x) * Math.min(1, 5.0 * h);
      state.z += (tz - state.z) * Math.min(1, 5.0 * h);

      // Emit glistening micro-bubbles from helical glass tail as trapped air expands on release!
      if (state.bubbleCooldown > 0) state.bubbleCooldown = Math.max(0, state.bubbleCooldown - h);
      if (dAirDt > 0.055 && state.bubbleCooldown <= 0) {
        if (spawnMicroBubble(dAirDt)) {
          state.bubbleCooldown = 0.11;
        }
      }

      // Advance active micro-bubbles toward free water meniscus
      for (let i = 0; i < MAX_BUBBLES; i++) {
        const b = state.bubbles[i];
        if (!b.active) continue;
        b.phase += h * 6.2;
        b.vy = clamp(b.vy + 0.42 * h, 0.22, 0.62);
        b.y += b.vy * h;
        b.x = clamp(b.x + Math.cos(b.phase) * 0.035 * h, -0.26, 0.26);
        b.z = clamp(b.z + Math.sin(b.phase) * 0.035 * h, -0.26, 0.26);
        if (b.y >= state.waterY - b.r * 0.6) {
          b.active = false;
          state.lastBubblePop = b.r;
        }
      }
    }

    function countActiveBubbles() {
      let c = 0;
      for (let i = 0; i < MAX_BUBBLES; i++) {
        if (state.bubbles[i].active) c++;
      }
      return c;
    }

    function step(dtRaw) {
      if (!Number.isFinite(dtRaw) || dtRaw <= 0) return state;
      const dt = Math.min(dtRaw, P.maxFrameDt);
      if (state.atRest && !state.pressing && !state.hoverLocked && !state.pulseActive) {
        return state;
      }
      state.atRest = false;
      state.lastBubblePop = 0;

      const count = Math.max(1, Math.ceil(dt / P.subStep));
      const h = dt / count;
      for (let i = 0; i < count; i++) {
        stepSingle(h);
      }
      sanitize();

      const activeBubs = countActiveBubbles();
      if (!state.pressing && !state.pulseActive && activeBubs === 0) {
        if (!state.hoverLocked) {
          if (state.pExt < 0.002 &&
              Math.abs(state.y - GEOM.yFloat) < 0.0025 &&
              Math.abs(state.vy) < 0.0025 &&
              Math.abs(state.omega) < 0.006) {
            state.pExt = 0;
            state.y = GEOM.yFloat;
            state.vy = 0;
            state.omega = 0;
            state.airFrac = P.v0;
            state.atRest = true;
          }
        } else {
          // Hovering settled cleanly at mid-column critical equilibrium
          if (Math.abs(state.y - GEOM.yHover) < 0.0025 &&
              Math.abs(state.vy) < 0.002 &&
              Math.abs(state.omega) < 0.006 &&
              Math.abs(state.pExt - P.pCrit) < 0.004) {
            state.y = GEOM.yHover;
            state.vy = 0;
            state.omega = 0;
            state.pExt = P.pCrit;
            state.airFrac = computeAirFraction(P.pCrit);
            state.atRest = true;
          }
        }
      }
      return state;
    }

    function stepExact(totalSeconds, subDt) {
      const h = subDt || P.subStep;
      const steps = Math.max(1, Math.round(totalSeconds / h));
      state.atRest = false;
      for (let i = 0; i < steps; i++) {
        stepSingle(h);
      }
      sanitize();
      return state;
    }

    function beginSqueeze(pressure) {
      state.pressing = true;
      state.pulseActive = false;
      state.hoverLocked = false;
      state.manualPressure = clamp(Number.isFinite(pressure) ? pressure : 0.92, 0, 1);
      state.atRest = false;
    }

    function updateSqueeze(pressure) {
      if (!state.pressing) return;
      state.manualPressure = clamp(Number.isFinite(pressure) ? pressure : state.manualPressure, 0, 1);
      state.atRest = false;
    }

    function endSqueeze() {
      if (!state.pressing) return;
      state.pressing = false;
      state.manualPressure = 0;
      state.atRest = false;
    }

    function triggerDivePulse() {
      state.pressing = false;
      state.hoverLocked = false;
      state.pulseActive = true;
      state.pulsePhase = 0;
      state.pulseTime = 0;
      state.atRest = false;
    }

    function setHoverLock(on) {
      state.pressing = false;
      state.pulseActive = false;
      state.hoverLocked = Boolean(on);
      state.atRest = false;
    }

    function cycleTint() {
      state.tintIndex = (state.tintIndex + 1) % 3;
      return state.tintIndex;
    }

    function setState(patch) {
      if (!patch || typeof patch !== 'object') return state;
      if (typeof patch.y === 'number') state.y = patch.y;
      if (typeof patch.vy === 'number') state.vy = patch.vy;
      if (typeof patch.psi === 'number') state.psi = patch.psi;
      if (typeof patch.omega === 'number') state.omega = patch.omega;
      if (typeof patch.pExt === 'number') state.pExt = patch.pExt;
      if (typeof patch.pTarget === 'number') state.pTarget = patch.pTarget;
      if (typeof patch.hoverLocked === 'boolean') state.hoverLocked = patch.hoverLocked;
      if (typeof patch.pressing === 'boolean') state.pressing = patch.pressing;
      if (typeof patch.manualPressure === 'number') state.manualPressure = patch.manualPressure;
      if (typeof patch.pulseActive === 'boolean') state.pulseActive = patch.pulseActive;
      if (typeof patch.tintIndex === 'number') state.tintIndex = ((patch.tintIndex % 3) + 3) % 3;
      if (typeof patch.atRest === 'boolean') state.atRest = patch.atRest;
      if (patch.clearBubbles) {
        for (let i = 0; i < MAX_BUBBLES; i++) state.bubbles[i].active = false;
      }
      sanitize();
      return state;
    }

    return {
      params: P,
      geom: GEOM,
      vCrit,
      state,
      computeAirFraction,
      countActiveBubbles,
      step,
      stepExact,
      beginSqueeze,
      updateSqueeze,
      endSqueeze,
      triggerDivePulse,
      setHoverLock,
      cycleTint,
      setState
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createCartesianDiverPhysics, GEOM, PHYS_DEFAULTS };
  }

  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  // =========================================================================
  // Browser App Runtime: UI, 18-Language i18n, WebGL 2 Hydrostatic Raytracer,
  // Canvas 2D Fallback, Variable Squeeze Drag & Diaphragm/Micro-Bubble Audio
  // =========================================================================
  const el = id => document.getElementById(id);
  const storageKey = 'cartesian-diver.language';
  const soundPrefKey = 'cartesian-diver.sound';
  const tintPrefKey = 'cartesian-diver.tint';

  const stage = el('stage');
  const chrome = el('chrome');
  const helpBtn = el('help');
  const dialog = el('helpDialog') || document.querySelector('dialog');
  const closeBtn = el('close');
  const language = el('language');
  const divePulseBtn = el('divePulseBtn');
  const hoverBtn = el('hoverBtn');
  const hoverState = el('hoverState');
  const diverTintBtn = el('diverTintBtn');
  const diverTintState = el('diverTintState');
  const soundBtn = el('soundBtn');
  const soundState = el('soundState');
  const soundWave1 = el('soundWave1');
  const soundWave2 = el('soundWave2');
  const soundSlash = el('soundSlash');
  const fullscreenBtn = el('fullscreenBtn');
  const fullscreenLabel = el('fullscreenLabel');
  const shareBtn = el('share');
  const toast = el('toast');

  let toastTimer = 0;
  function showToast(message, durationMs = 2100) {
    if (!toast || !message) return;
    clearTimeout(toastTimer);
    toast.textContent = String(message);
    if (typeof toast.showPopover === 'function') {
      try { if (toast.matches(':popover-open')) toast.hidePopover(); } catch {}
      try { toast.showPopover(); } catch {}
    }
    toast.classList.add('show');
    toastTimer = setTimeout(() => {
      toast.classList.remove('show');
      if (typeof toast.hidePopover === 'function') {
        try { if (toast.matches(':popover-open')) toast.hidePopover(); } catch {}
      }
    }, durationMs);
  }

  function resolveLangTag(tag) {
    if (!tag || typeof tag !== 'string') return '';
    const clean = tag.trim().replaceAll('_', '-');
    if (Object.prototype.hasOwnProperty.call(messages, clean)) return clean;
    const [base, ...parts] = clean.toLowerCase().split('-');
    if (base === 'zh') {
      if (parts.includes('hant')) return 'zh-TW';
      if (parts.includes('hans')) return 'zh-CN';
      return parts.some(p => p === 'tw' || p === 'hk' || p === 'mo') ? 'zh-TW' : 'zh-CN';
    }
    return Object.prototype.hasOwnProperty.call(messages, base) ? base : '';
  }

  const sim = createCartesianDiverPhysics();

  let soundEnabled = true;
  try {
    if (localStorage.getItem(soundPrefKey) === '0') soundEnabled = false;
  } catch {}

  try {
    const savedTint = Number(localStorage.getItem(tintPrefKey));
    if (savedTint === 0 || savedTint === 1 || savedTint === 2) {
      sim.state.tintIndex = savedTint;
    }
  } catch {}

  let choice = '';
  try { choice = resolveLangTag(new URLSearchParams(location.search).get('lang')); } catch {}
  try { choice = choice || resolveLangTag(localStorage.getItem(storageKey)); } catch {}

  function activeLangCode() {
    return choice || detectLanguage(navigator.languages, navigator.language);
  }

  function currentMessages() {
    const code = activeLangCode();
    return messages[code] || messages.en;
  }

  const verText = typeof RELEASE === 'string' ? RELEASE : 'v001';
  if (el('version')) el('version').textContent = verText;
  if (el('dialogVersion')) el('dialogVersion').textContent = verText;

  if (language) {
    language.add(new Option('', 'auto'));
    for (const [code, text] of Object.entries(messages)) {
      language.add(new Option(text.name, code));
    }
  }

  const TINT_KEYS = ['tintCobalt', 'tintRuby', 'tintEmerald'];
  const TINT_RGB_LINEAR = [
    [0.020, 0.115, 0.680], // Cobalt Murano
    [0.620, 0.016, 0.068], // Ruby Venetian
    [0.012, 0.340, 0.135]  // Emerald Glass
  ];
  const TINT_CSS = ['#1752c8', '#c21e3c', '#0f8a54'];

  function syncToggleLabels() {
    const msg = currentMessages();
    if (hoverBtn && hoverState) {
      hoverBtn.setAttribute('aria-pressed', sim.state.hoverLocked ? 'true' : 'false');
      hoverState.textContent = sim.state.hoverLocked ? msg.hoverOn : msg.hoverOff;
    }
    if (diverTintBtn && diverTintState) {
      diverTintBtn.dataset.tint = String(sim.state.tintIndex);
      const tk = TINT_KEYS[sim.state.tintIndex] || 'tintCobalt';
      diverTintState.textContent = msg[tk] || msg.tintCobalt;
    }
    if (soundBtn && soundState) {
      soundBtn.setAttribute('aria-pressed', soundEnabled ? 'true' : 'false');
      soundState.textContent = soundEnabled ? msg.soundOn : msg.soundOff;
      if (soundWave1) soundWave1.toggleAttribute('hidden', !soundEnabled);
      if (soundWave2) soundWave2.toggleAttribute('hidden', !soundEnabled);
      if (soundSlash) soundSlash.toggleAttribute('hidden', soundEnabled);
    }
    if (fullscreenBtn && fullscreenLabel) {
      const fsActive = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      fullscreenLabel.textContent = fsActive ? msg.fullscreenExit : msg.fullscreenEnter;
    }
  }

  function translate() {
    const code = activeLangCode();
    const msg = messages[code] || messages.en;
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = msg.title;
    if (stage) stage.setAttribute('aria-label', msg.title);
    if (language && language.options[0]) {
      language.options[0].textContent = msg.auto;
      language.value = choice || 'auto';
    }
    for (const id of ['language', 'help', 'close']) {
      const node = el(id);
      if (node && msg[id]) node.setAttribute('aria-label', msg[id]);
    }
    for (const node of document.querySelectorAll('[data-text]')) {
      const key = node.dataset.text;
      if (msg[key]) node.textContent = msg[key];
    }
    syncToggleLabels();
    const moreApps = el('moreApps');
    if (moreApps && msg.moreAppsAria) moreApps.setAttribute('aria-label', msg.moreAppsAria);
    const fb = el('feedback');
    if (fb) {
      const params = new URLSearchParams({ app: 'cartesian-diver', v: verText, lang: code });
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?' + params.toString());
    }
  }

  if (language) {
    language.onchange = () => {
      choice = resolveLangTag(language.value);
      try {
        if (choice) localStorage.setItem(storageKey, choice);
        else localStorage.removeItem(storageKey);
      } catch {}
      if (location.protocol !== 'file:') {
        const url = new URL(location.href);
        url.searchParams.delete('lang');
        history.replaceState(null, '', url);
      }
      translate();
    };
  }
  window.addEventListener('languagechange', () => {
    if (!choice) translate();
  });

  // =========================================================================
  // Web Audio: Tactile Rubber Diaphragm Thrum, Underwater Flow & Bubble Pops
  // =========================================================================
  let audioCtx = null;
  let audioGraph = null;
  let audioSession = 0;
  let userHasInteracted = false;
  let prevPressureAudio = 0;

  function ensureAudio() {
    if (!soundEnabled || !userHasInteracted || document.hidden) return;
    if (sim.state.atRest && !sim.state.pressing && !sim.state.hoverLocked && !sim.state.pulseActive) return;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    if (!audioCtx) {
      try {
        const ctx = new Ctor();
        const len = Math.floor(ctx.sampleRate * 2.0);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const ch = buf.getChannelData(0);
        let b0 = 0, b1 = 0, b2 = 0;
        for (let i = 0; i < len; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.996 * b0 + white * 0.030;
          b1 = 0.982 * b1 + white * 0.035;
          b2 = 0.945 * b2 + white * 0.050;
          ch[i] = (b0 + b1 + b2) * 1.4;
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;

        // Underwater laminar buoyancy flow & tail jet whisper
        const waterFilter = ctx.createBiquadFilter();
        waterFilter.type = 'bandpass';
        waterFilter.frequency.value = 260;
        waterFilter.Q.value = 2.1;

        const waterGain = ctx.createGain();
        waterGain.gain.value = 0.0;

        const master = ctx.createGain();
        master.gain.value = 0.58;

        src.connect(waterFilter);
        waterFilter.connect(waterGain);
        waterGain.connect(master);
        master.connect(ctx.destination);
        src.start();

        audioCtx = ctx;
        audioGraph = { waterFilter, waterGain, master };
      } catch {
        audioCtx = null;
        audioGraph = null;
        return;
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      const mySession = ++audioSession;
      audioCtx.resume().then(() => {
        const idleNow = sim.state.atRest && !sim.state.pressing && !sim.state.hoverLocked && !sim.state.pulseActive;
        if (mySession !== audioSession || !soundEnabled || document.hidden || idleNow) {
          if (audioCtx && audioCtx.state === 'running') {
            audioCtx.suspend().catch(() => {});
          }
        }
      }).catch(() => {});
    }
  }

  function playDiaphragmThrum(intensity, isPress) {
    if (!audioCtx || !audioGraph || audioCtx.state !== 'running' || !soundEnabled) return;
    try {
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'sine';
      const f0 = isPress ? 96 : 124;
      const f1 = isPress ? 142 : 84;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f1, now + 0.085);
      const amp = clamp(intensity, 0.15, 1) * 0.075;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(amp, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      osc.connect(g);
      g.connect(audioGraph.master);
      osc.start(now);
      osc.stop(now + 0.12);
    } catch {}
  }

  function playBubbleBlup(radius) {
    if (!audioCtx || !audioGraph || audioCtx.state !== 'running' || !soundEnabled) return;
    try {
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      // Classic Minnaert underwater air-bubble upward pitch chirp ("blup!")
      const baseF = clamp(540 + (0.020 - (radius || 0.014)) * 34000, 480, 1180);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseF * 0.72, now);
      osc.frequency.exponentialRampToValueAtTime(baseF * 1.38, now + 0.052);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.055, now + 0.007);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.062);
      osc.connect(g);
      g.connect(audioGraph.master);
      osc.start(now);
      osc.stop(now + 0.068);
    } catch {}
  }

  function suspendAudio() {
    audioSession++;
    if (audioCtx && audioGraph) {
      try {
        audioGraph.waterGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.02);
      } catch {}
    }
    if (audioCtx && audioCtx.state === 'running') {
      audioCtx.suspend().catch(() => {});
    }
  }

  function closeAudio() {
    audioSession++;
    const ctx = audioCtx;
    audioCtx = null;
    audioGraph = null;
    if (ctx) {
      try { ctx.close().catch(() => {}); } catch {}
    }
  }

  function updateAudioFrame() {
    if (!audioCtx || !audioGraph || audioCtx.state !== 'running') return;
    const now = audioCtx.currentTime;
    if (!soundEnabled || document.hidden || sim.state.atRest) {
      audioGraph.waterGain.gain.setTargetAtTime(0, now, 0.03);
      return;
    }
    const speed = Math.abs(sim.state.vy) + Math.abs(sim.state.lastJetRate) * 1.4;
    const flowNorm = clamp(speed / 0.85, 0, 1);
    audioGraph.waterFilter.frequency.setTargetAtTime(210 + flowNorm * 390, now, 0.045);
    audioGraph.waterGain.gain.setTargetAtTime(Math.pow(flowNorm, 1.5) * 0.048, now, 0.045);

    const dpAudio = Math.abs(sim.state.pExt - prevPressureAudio);
    if (dpAudio > 0.24) {
      playDiaphragmThrum(dpAudio * 1.6, sim.state.pExt > prevPressureAudio);
      prevPressureAudio = sim.state.pExt;
    }
    if (sim.state.lastBubblePop > 0) {
      playBubbleBlup(sim.state.lastBubblePop);
      sim.state.lastBubblePop = 0;
    }
  }

  // =========================================================================
  // Shared 3D Perspective Camera (WebGL 2, Hit-Testing & Canvas 2D Fallback)
  // =========================================================================
  function getCamera(w, h) {
    const aspect = (w || 1) / (h || 1);
    const camDist = 4.85;
    const ro = [0.0, 0.24, camDist];
    const ta = [0.0, -0.02, 0.0];
    // Guarantees zero clipping of full jar [-1.18, +1.18] and base shadow [-0.66, +0.66] across portrait & landscape
    const focal = Math.min((0.5 * camDist) / 1.32, (0.5 * aspect * camDist) / 0.68);

    const fzX = ta[0] - ro[0];
    const fzY = ta[1] - ro[1];
    const fzZ = ta[2] - ro[2];
    const fLen = Math.hypot(fzX, fzY, fzZ) || 1;
    const fw = [fzX / fLen, fzY / fLen, fzZ / fLen];
    const rLen = Math.hypot(fw[2], fw[0]) || 1;
    const rt = [-fw[2] / rLen, 0, fw[0] / rLen];
    const up = [
      rt[1] * fw[2] - rt[2] * fw[1],
      rt[2] * fw[0] - rt[0] * fw[2],
      rt[0] * fw[1] - rt[1] * fw[0]
    ];

    function project(wx, wy, wz) {
      const dx = wx - ro[0];
      const dy = wy - ro[1];
      const dz = wz - ro[2];
      const cz = dx * fw[0] + dy * fw[1] + dz * fw[2];
      if (cz <= 0.05) return { x: w * 0.5, y: h * 0.5, scale: 1 };
      const cx = dx * rt[0] + dy * rt[1] + dz * rt[2];
      const cy = dx * up[0] + dy * up[1] + dz * up[2];
      const ux = (cx / cz) * focal;
      const uy = (cy / cz) * focal;
      return {
        x: w * 0.5 + ux * h,
        y: h * 0.5 - uy * h,
        scale: (focal * h) / cz
      };
    }

    function screenToWorldXY(clientX, clientY, rect) {
      const ux = (clientX - rect.left - rect.width * 0.5) / (rect.height || 1);
      const uy = -(clientY - rect.top - rect.height * 0.5) / (rect.height || 1);
      const rdx = ux * rt[0] + uy * up[0] + focal * fw[0];
      const rdy = ux * rt[1] + uy * up[1] + focal * fw[1];
      const rdz = ux * rt[2] + uy * up[2] + focal * fw[2];
      const t = (0.0 - ro[2]) / (rdz || -1e-6);
      return {
        x: ro[0] + t * rdx,
        y: ro[1] + t * rdy
      };
    }

    return { aspect, ro, ta, focal, fw, rt, up, project, screenToWorldXY };
  }

  // =========================================================================
  // WebGL 2 Photorealistic Florentine Hydrostatic Jar & Murano Diver Shader
  // =========================================================================
  const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() {
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}`;

  const FRAG_SRC = `#version 300 es
precision highp float;

uniform vec2 uRes;
uniform vec3 uCamPos;
uniform vec3 uCamFwd;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uFocal;
uniform vec4 uDiverPose;  // (x, y, z, psi)
uniform vec4 uHydro;      // (pExt, airFrac, waterY, hoverGlow)
uniform vec3 uTrimColor;  // Linear RGB of Lampwork glass trim
uniform vec4 uBubbles[6]; // (x, y, z, radius) — radius <= 0 means inactive
uniform float uAA;
uniform int uHasBg;
uniform sampler2D uBgSharp;
uniform sampler2D uBgBlur;
uniform float uBgBlurAmt;
uniform vec4 uBgUv;
uniform vec4 uObjTrans;
uniform vec3 uEnvAvg;
uniform vec3 uEnvTop;
uniform vec3 uEnvBot;

out vec4 fragColor;

const float DESK_Y = -1.14;
const float BASE_TOP_Y = -0.96;
const float FLOOR_Y = -0.935;
const float RIM_Y = 0.96;
const float R_OUT = 0.380;
const float R_IN = 0.342;
const float R_BASE = 0.465;

const int MAT_NONE = 0;
const int MAT_DESK = 1;
const int MAT_JAR = 2;
const int MAT_PEDESTAL = 3;
const int MAT_BRASS = 4;
const int MAT_RUBBER = 5;

struct Hit {
  float t;
  vec3 n;
  int mat;
};

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

vec3 sampleRealBg(vec2 suv, float extraBlur) {
  vec2 iuv = clamp(suv * uBgUv.xy + uBgUv.zw, 0.001, 0.999);
  vec3 s = texture(uBgSharp, iuv).rgb;
  vec3 b = texture(uBgBlur, iuv).rgb;
  return mix(s, b, clamp(uBgBlurAmt + extraBlur, 0.0, 1.0));
}

vec3 galleryBackdrop(vec3 rd) {
  float upT = clamp(rd.y * 1.45 + 0.42, 0.0, 1.0);
  vec3 low = vec3(0.922, 0.904, 0.870);
  vec3 high = vec3(0.962, 0.950, 0.926);
  vec3 col = mix(low, high, smoothstep(0.10, 0.92, upT));
  float vig = length(vec2(rd.x * 0.78, rd.y - 0.03));
  col *= 1.0 - smoothstep(0.22, 0.98, vig) * 0.085;
  return col;
}

vec3 studioEnv(vec3 r) {
  float keyL = smoothstep(0.52, 0.95, dot(r, normalize(vec3(-0.56, 0.62, 0.55))));
  float stripR = smoothstep(0.58, 0.96, dot(r, normalize(vec3(0.68, 0.36, 0.63))));
  float topBox = smoothstep(0.42, 0.90, dot(r, normalize(vec3(0.06, 0.94, 0.33))));
  vec3 lights =
    vec3(1.00, 0.99, 0.97) * keyL * 1.05 +
    vec3(0.94, 0.97, 1.00) * stripR * 0.58 +
    vec3(0.98, 0.99, 1.00) * topBox * 0.52;

  if (uHasBg == 1) {
    float rx = dot(r, uCamRight);
    float ry = dot(r, uCamUp);
    vec2 ruv = clamp(vec2(0.5 + 0.44 * rx, 0.5 + 0.44 * ry), 0.02, 0.98);
    vec2 envUv = clamp(ruv * uBgUv.xy + uBgUv.zw, 0.002, 0.998);
    vec3 pSrgb = mix(texture(uBgSharp, envUv).rgb, texture(uBgBlur, envUv).rgb, 0.72);
    vec3 pLin = pow(max(pSrgb, vec3(0.0)), vec3(2.2)) * 1.25;
    return pLin + lights * 0.55;
  }

  float sky = mix(0.26, 0.76, clamp(r.y * 0.5 + 0.5, 0.0, 1.0));
  return vec3(sky) * vec3(0.98, 0.97, 0.95) + lights;
}

vec3 toneMap(vec3 c) {
  c = max(c, vec3(0.0));
  vec3 x = c * 1.02;
  vec3 mapped = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2));
}

// Analytical vertical cylinder [y0, y1] of radius R (capped or uncapped)
bool intersectVCyl(vec3 ro, vec3 rd, float R, float y0, float y1, out float tNear, out float tFar, out vec3 nNear) {
  float a = dot(rd.xz, rd.xz);
  float b = dot(ro.xz, rd.xz);
  float c = dot(ro.xz, ro.xz) - R * R;
  float t0 = -1e6, t1 = 1e6;
  nNear = vec3(0.0, 0.0, 1.0);
  if (a < 1e-8) {
    if (c > 0.0) return false;
  } else {
    float disc = b * b - a * c;
    if (disc < 0.0) return false;
    float sq = sqrt(disc);
    t0 = (-b - sq) / a;
    t1 = (-b + sq) / a;
    vec2 hp = ro.xz + t0 * rd.xz;
    nNear = normalize(vec3(hp.x, 0.0, hp.y));
  }
  if (abs(rd.y) < 1e-8) {
    if (ro.y < y0 || ro.y > y1) return false;
  } else {
    float ty0 = (y0 - ro.y) / rd.y;
    float ty1 = (y1 - ro.y) / rd.y;
    float tym = min(ty0, ty1);
    float tyM = max(ty0, ty1);
    if (tym > t0) {
      t0 = tym;
      nNear = vec3(0.0, rd.y > 0.0 ? -1.0 : 1.0, 0.0);
    }
    t1 = min(t1, tyM);
  }
  tNear = t0;
  tFar = t1;
  return t0 <= t1 && t1 > 1e-4;
}

// Heavy flared borosilicate pedestal base SDF: Y in [DESK_Y, -0.94]
float mapPedestal(vec3 p) {
  float r = length(p.xz);
  float t = clamp(( -0.95 - p.y ) / 0.19, 0.0, 1.0);
  float prof = R_OUT + 0.085 * smoothstep(0.0, 0.88, t);
  float dSide = r - prof;
  float dVert = max(p.y - (-0.95), DESK_Y - p.y);
  vec2 w = vec2(dSide, dVert);
  return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - 0.008;
}

vec3 calcPedestalNormal(vec3 p) {
  const float e = 0.0008;
  return normalize(vec3(
    mapPedestal(p + vec3(e, 0.0, 0.0)) - mapPedestal(p - vec3(e, 0.0, 0.0)),
    mapPedestal(p + vec3(0.0, e, 0.0)) - mapPedestal(p - vec3(0.0, e, 0.0)),
    mapPedestal(p + vec3(0.0, 0.0, e)) - mapPedestal(p - vec3(0.0, 0.0, e))
  ));
}

// Elastic dark crimson natural-rubber diaphragm crown SDF (dimples concave downward under uHydro.x!)
float mapRubberCap(vec3 p) {
  float r = length(p.xz);
  float rNorm2 = clamp((r * r) / (0.372 * 0.372), 0.0, 1.3);
  float crown = 1.092 + 0.016 * max(0.0, 1.0 - rNorm2)
                - 0.148 * uHydro.x * pow(max(0.0, 1.0 - min(rNorm2, 1.0)), 1.22);
  float dTop = p.y - crown;
  float dBot = 0.992 - p.y;
  float dOut = r - 0.388;
  // Rim bead torus at y = 1.068, r = 0.384
  float dBead = length(vec2(r - 0.384, p.y - 1.068)) - 0.020;
  float body = max(max(dTop, dBot), dOut);
  return min(body, dBead);
}

vec3 calcRubberNormal(vec3 p) {
  const float e = 0.0008;
  return normalize(vec3(
    mapRubberCap(p + vec3(e, 0.0, 0.0)) - mapRubberCap(p - vec3(e, 0.0, 0.0)),
    mapRubberCap(p + vec3(0.0, e, 0.0)) - mapRubberCap(p - vec3(0.0, e, 0.0)),
    mapRubberCap(p + vec3(0.0, 0.0, e)) - mapRubberCap(p - vec3(0.0, 0.0, e))
  ));
}

// Turned satin-brass cinch collar SDF: Y in [0.928, 1.004]
float mapBrassCollar(vec3 p) {
  float r = length(p.xz);
  vec2 q = vec2(r - 0.391, p.y - 0.966);
  vec2 d = abs(q) - vec2(0.014, 0.035);
  float ring = min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - 0.004;
  float cordTop = length(vec2(r - 0.404, p.y - 0.986)) - 0.0075;
  float cordBot = length(vec2(r - 0.404, p.y - 0.946)) - 0.0075;
  return min(ring, min(cordTop, cordBot));
}

vec3 calcBrassNormal(vec3 p) {
  const float e = 0.0006;
  return normalize(vec3(
    mapBrassCollar(p + vec3(e, 0.0, 0.0)) - mapBrassCollar(p - vec3(e, 0.0, 0.0)),
    mapBrassCollar(p + vec3(0.0, e, 0.0)) - mapBrassCollar(p - vec3(0.0, e, 0.0)),
    mapBrassCollar(p + vec3(0.0, 0.0, e)) - mapBrassCollar(p - vec3(0.0, 0.0, e))
  ));
}

// =========================================================================
// Hand-Blown Murano / Florentine Glass Diver in Diver-Local Space q
// =========================================================================
float diverBulbRadius(float y) {
  // Smooth blown teardrop ampoule from y = -0.114 (stem 0.021) to y = +0.114 (neck 0.022), max belly 0.094 at y = +0.020
  float u = clamp((y + 0.114) / 0.228, 0.0, 1.0);
  float belly = sin(pow(u, 0.66) * 3.14159265);
  return 0.018 + 0.077 * pow(max(0.0, belly), 0.88);
}

float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

void evalDiverSDF(vec3 q, out float dTotal, out int partId) {
  // 1) Clear blown teardrop glass bulb: y in [-0.114, +0.114]
  float r = length(q.xz);
  float rb = diverBulbRadius(q.y);
  float dBulbSide = r - rb;
  float dBulbY = abs(q.y) - 0.114;
  float dBulb = max(dBulbSide, dBulbY);
  // Smooth spherical dome cap at top & bottom of bulb
  dBulb = min(dBulb, length(q - vec3(0.0, 0.024, 0.0)) - 0.0925);
  // Precise teardrop revolution SDF
  float dyClamped = clamp(q.y, -0.112, 0.110);
  float dRev = length(vec2(r - diverBulbRadius(dyClamped), q.y - dyClamped)) - 0.003;
  if (q.y >= -0.112 && q.y <= 0.110 && r < diverBulbRadius(dyClamped)) {
    dRev = r - diverBulbRadius(dyClamped);
  }

  // 2) Coloured Lampwork top finial bead + neck collar + lower stem ring (keeps central bulb 100% unobstructed from all 360 deg!)
  float dCrown = length(q - vec3(0.0, 0.148, 0.0)) - 0.030;
  float dCollar = length(vec2(r - 0.026, q.y - 0.115)) - 0.009;
  float dStemRing = length(vec2(r - 0.023, q.y + 0.106)) - 0.0075;
  float dTrim = min(smin(dCrown, dCollar, 0.008), dStemRing);

  // 3) 3D Curved Helical Hollow Glass Tail Nozzle + asymmetric blown tail fin (unmistakable 3D pirouette!)
  vec3 h0 = vec3(0.000, -0.108, 0.000);
  vec3 h1 = vec3(0.026, -0.138, 0.020);
  vec3 h2 = vec3(0.048, -0.170, 0.010);
  vec3 h3 = vec3(0.040, -0.198, -0.026);
  vec3 h4 = vec3(0.010, -0.214, -0.046);
  float dTail = sdCapsule(q, h0, h1, 0.0175);
  dTail = smin(dTail, sdCapsule(q, h1, h2, 0.0155), 0.006);
  dTail = smin(dTail, sdCapsule(q, h2, h3, 0.014), 0.006);
  dTail = smin(dTail, sdCapsule(q, h3, h4, 0.0125), 0.006);

  dTrim = min(dTrim, dTail);

  if (dTrim < dRev - 0.001) {
    dTotal = smin(dRev, dTrim, 0.007);
    partId = 2; // Coloured Lampwork trim / helical tail
  } else {
    dTotal = smin(dRev, dTrim, 0.007);
    partId = 1; // Clear teardrop bulb showing Boyle's-law air bubble!
  }
}

vec3 calcDiverNormal(vec3 q) {
  const float e = 0.0008;
  float d1, d2, d3, d4, d5, d6;
  int p;
  evalDiverSDF(q + vec3(e, 0.0, 0.0), d1, p);
  evalDiverSDF(q - vec3(e, 0.0, 0.0), d2, p);
  evalDiverSDF(q + vec3(0.0, e, 0.0), d3, p);
  evalDiverSDF(q - vec3(0.0, e, 0.0), d4, p);
  evalDiverSDF(q + vec3(0.0, 0.0, e), d5, p);
  evalDiverSDF(q - vec3(0.0, 0.0, e), d6, p);
  return normalize(vec3(d1 - d2, d3 - d4, d5 - d6));
}

// Analytical ray-sphere intersection for glistening micro-bubbles
bool hitSphere(vec3 ro, vec3 rd, vec3 c, float r, out float tHit, out vec3 nHit) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float c2 = dot(oc, oc) - r * r;
  float disc = b * b - c2;
  if (disc < 0.0) return false;
  float t = -b - sqrt(disc);
  if (t < 1e-4) return false;
  tHit = t;
  nHit = normalize(oc + t * rd);
  return true;
}

vec3 sampleBehindWaterLin(vec3 roIn, vec3 rdIn, vec2 screenUV, vec2 refrShift) {
  if (uHasBg == 1) {
    vec2 ruv = clamp(screenUV + refrShift, 0.002, 0.998);
    return pow(max(sampleRealBg(ruv, 0.07), vec3(0.0)), vec3(2.2));
  }
  return galleryBackdrop(rdIn);
}

// Trace inside the water-filled inner cylinder (roIn, rdIn): bubbles + Murano glass diver + internal Boyle's-law meniscus!
vec3 traceWaterInterior(vec3 roIn, vec3 rdIn, vec2 screenUV, vec2 cylShift) {
  float waterY = uHydro.z;
  vec3 bgLin = sampleBehindWaterLin(roIn, rdIn, screenUV, cylShift);

  // Subtle pure optical water transmission tint
  vec3 waterTrans = vec3(0.948, 0.980, 0.994);
  vec3 col = bgLin * waterTrans;

  // Check back-wall water free-surface meniscus ring at y = waterY
  float tInNear, tInFar;
  vec3 nInDummy;
  if (intersectVCyl(roIn, rdIn, R_IN, FLOOR_Y, RIM_Y, tInNear, tInFar, nInDummy) && tInFar > 0.0) {
    vec3 pBack = roIn + tInFar * rdIn;
    float rBack = length(pBack.xz);
    float menBackY = waterY + 0.022 * pow(clamp(rBack / R_IN, 0.0, 1.0), 3.6);
    float menBand = exp(-pow((pBack.y - menBackY) / 0.011, 2.0));
    col = mix(col, studioEnv(vec3(0.0, 0.65, 0.76)) * 0.95 + vec3(0.18, 0.24, 0.28), menBand * 0.45);
    if (pBack.y > menBackY) {
      // Clear air headspace above water level (less horizontal magnification!)
      vec3 airBg = sampleBehindWaterLin(roIn, rdIn, screenUV, cylShift * 0.28);
      col = mix(col, airBg * vec3(0.985, 0.988, 0.992), smoothstep(menBackY, menBackY + 0.012, pBack.y));
    }
  }

  // Check top/underside intersection with the 3D free-surface water meniscus disc at y = waterY
  if (abs(rdIn.y) > 1e-4) {
    float tSurf = (waterY - roIn.y) / rdIn.y;
    if (tSurf > 0.001) {
      vec3 pSurf = roIn + tSurf * rdIn;
      float rSurf = length(pSurf.xz);
      if (rSurf < R_IN) {
        float rimW = smoothstep(0.55, 1.0, rSurf / R_IN);
        vec3 surfSheen = studioEnv(normalize(vec3(pSurf.x * 0.4, 0.85, 0.5))) * (0.20 + 0.36 * rimW);
        col = mix(col, col * 0.82 + surfSheen, 0.52);
      }
    }
  }

  // Closest internal object (Diver vs 6 Micro-Bubbles)
  float bestInternalT = 1e9;

  // 1) Check 3D Murano Glass Diver in diver-local frame
  vec3 diverC = uDiverPose.xyz;
  float psi = uDiverPose.w;
  float cs = cos(-psi), sn = sin(-psi);

  // Fast bounding-sphere cull around diver
  vec3 ocD = roIn - (diverC - vec3(0.0, 0.03, 0.0));
  float bD = dot(ocD, rdIn);
  float discD = bD * bD - (dot(ocD, ocD) - 0.26 * 0.26);
  bool hitDiver = false;
  vec3 qHit = vec3(0.0);
  vec3 nLocal = vec3(0.0, 0.0, 1.0);
  int diverPart = 1;

  if (discD >= 0.0) {
    float sqD = sqrt(discD);
    float tStart = max(0.001, -bD - sqD);
    float tEnd = -bD + sqD;
    vec3 roLoc = roIn - diverC;
    roLoc = vec3(cs * roLoc.x - sn * roLoc.z, roLoc.y, sn * roLoc.x + cs * roLoc.z);
    vec3 rdLoc = vec3(cs * rdIn.x - sn * rdIn.z, rdIn.y, sn * rdIn.x + cs * rdIn.z);

    float t = tStart;
    for (int i = 0; i < 38; i++) {
      vec3 q = roLoc + t * rdLoc;
      float d;
      int part;
      evalDiverSDF(q, d, part);
      if (d < 0.0007) {
        hitDiver = true;
        bestInternalT = t;
        qHit = q;
        nLocal = calcDiverNormal(q);
        diverPart = part;
        break;
      }
      t += max(d * 0.88, 0.0015);
      if (t > tEnd) break;
    }

    if (hitDiver) {
      // Transform normal back to world space
      float csW = cos(psi), snW = sin(psi);
      vec3 nWorld = normalize(vec3(csW * nLocal.x - snW * nLocal.z, nLocal.y, snW * nLocal.x + csW * nLocal.z));
      float ndv = clamp(dot(nWorld, -rdIn), 0.0, 1.0);
      vec3 reflEnv = studioEnv(reflect(rdIn, nWorld));
      vec3 L1 = normalize(vec3(-0.52, 0.68, 0.52));
      float spec1 = pow(max(dot(nWorld, normalize(L1 - rdIn)), 0.0), 64.0);

      if (diverPart == 2) {
        // Rich translucent coloured Murano Lampwork glass (deep jewel saturation even against bright studio!)
        vec3 jewelTrans = sampleBehindWaterLin(roIn, rdIn, screenUV, cylShift - nWorld.xy * 0.045);
        vec3 beer = exp(-(vec3(1.0) - clamp(uTrimColor, 0.008, 0.98)) * mix(4.2, 2.2, ndv));
        vec3 trimBody = jewelTrans * beer * 0.88 + uTrimColor * (0.16 + 0.34 * pow(ndv, 0.75));
        float darkRim = smoothstep(0.45, 0.05, ndv);
        trimBody *= mix(1.0, 0.42, darkRim);
        float fres = 0.05 + 0.48 * pow(1.0 - ndv, 3.8);
        col = mix(trimBody, reflEnv, fres * 0.48) + vec3(1.0, 0.99, 0.97) * spec1 * 1.05;
      } else {
        // CLEAR BLOWN AMPOULE BULB — Reveal the Boyle's-Law Internal Air Pocket & Rising Water Meniscus!
        float airFrac = uHydro.y; // 0.72 at P=0 -> 0.30 at P=1
        // Map airFrac to exact internal meniscus height inside bulb [-0.064, +0.056]
        float normComp = clamp((0.72 - airFrac) / 0.42, 0.0, 1.0);
        float yMenBase = mix(-0.058, 0.058, normComp);

        // Sample interior point along refracted ray inside the hollow glass cavity
        vec3 qMid = qHit + rdLoc * 0.058;
        float rCav = max(0.012, diverBulbRadius(qMid.y) - 0.013);
        float rRatio = clamp(length(qMid.xz) / rCav, 0.0, 1.0);
        float yMen = yMenBase + 0.010 * rRatio * rRatio;

        // Glass wall outer thickness rim (crisp studio dark-flag glass contour + inner bright bevel!)
        float rOuterHere = max(0.016, diverBulbRadius(qHit.y));
        float xEdge = clamp(length(qHit.xz) / rOuterHere, 0.0, 1.0);
        float wallShell = smoothstep(0.78, 0.96, xEdge);
        float outerDarkFlag = smoothstep(0.86, 0.99, xEdge);

        vec3 bulbBehind = sampleBehindWaterLin(roIn, rdIn, screenUV, cylShift + nWorld.xy * 0.055);
        vec3 innerCol;

        if (qMid.y >= yMen) {
          // TRAPPED BOYLE'S-LAW AIR POCKET (Water -> Glass -> Air => brilliant silvery TIR halo + subtle dark refractive boundary!)
          float tir = smoothstep(0.32, 0.88, 1.0 - ndv);
          float tirDarkEdge = exp(-pow(((1.0 - ndv) - 0.66) / 0.11, 2.0));
          vec3 airCore = bulbBehind * vec3(1.03, 1.04, 1.05) + vec3(0.06, 0.08, 0.10);
          vec3 silverRim = reflEnv * 1.22 + vec3(0.30, 0.35, 0.40);
          innerCol = mix(airCore, silverRim, clamp(tir * 0.80, 0.0, 0.90));
          innerCol *= 1.0 - 0.28 * tirDarkEdge;
        } else {
          // WATER FLOODED INSIDE LOWER DIVER BULB (rich cool aqua-cobalt density contrast!)
          vec3 waterPocket = bulbBehind * vec3(0.54, 0.72, 0.86);
          waterPocket = mix(waterPocket, uTrimColor * 0.42 + vec3(0.05, 0.18, 0.32), 0.38);
          innerCol = waterPocket;
        }

        // Exact 3D intersection with the horizontal internal air-water meniscus disc inside the bulb!
        if (abs(rdLoc.y) > 1e-4) {
          float tMen = (yMenBase - roLoc.y) / rdLoc.y;
          if (tMen > bestInternalT && tMen < bestInternalT + 0.17) {
            vec3 qDisc = roLoc + tMen * rdLoc;
            float rDiscMax = max(0.008, diverBulbRadius(yMenBase) - 0.013);
            float rDisc = length(qDisc.xz);
            if (rDisc < rDiscMax) {
              float discEdge = smoothstep(0.45, 1.0, rDisc / rDiscMax);
              vec3 discCol = mix(vec3(0.42, 0.62, 0.78), vec3(1.08, 1.16, 1.24), discEdge);
              innerCol = mix(innerCol, discCol, 0.80);
            }
          }
        }

        // Crisp dark-over-bright optical meniscus contact line on the front inner cavity wall
        float menRing = exp(-pow((qMid.y - yMen) / 0.0055, 2.0)) * (1.0 - wallShell * 0.65);
        float menDark = exp(-pow((qMid.y - (yMen - 0.005)) / 0.005, 2.0)) * (1.0 - wallShell * 0.65);
        innerCol *= 1.0 - 0.36 * menDark;
        innerCol = mix(innerCol, vec3(1.15, 1.20, 1.26), menRing * 0.82);

        // Outer blown-glass wall specular & studio dark-card rim definition
        vec3 wallCol = mix(innerCol, reflEnv * 0.88 + uTrimColor * 0.14, wallShell * 0.50);
        wallCol *= mix(1.0, 0.46, outerDarkFlag);
        float fresB = 0.04 + 0.46 * pow(1.0 - ndv, 3.8);
        col = mix(wallCol, reflEnv, fresB * 0.46) + vec3(1.0) * spec1 * 1.15;
      }
    }
  }

  // 2) Glistening Micro-Bubbles trailing from the curved tail nozzle (crisp dark-rimmed underwater pearls!)
  for (int i = 0; i < 6; i++) {
    vec4 b = uBubbles[i];
    if (b.w <= 0.0005) continue;
    float tb;
    vec3 nb;
    if (hitSphere(roIn, rdIn, b.xyz, b.w, tb, nb) && tb < bestInternalT) {
      bestInternalT = tb;
      float ndvB = clamp(dot(nb, -rdIn), 0.0, 1.0);
      float darkRimB = smoothstep(0.55, 0.12, ndvB);
      float tirB = smoothstep(0.32, 0.82, 1.0 - ndvB);
      float spB = pow(max(dot(nb, normalize(vec3(-0.55, 0.70, 0.46) - rdIn)), 0.0), 42.0);
      vec3 bCore = sampleBehindWaterLin(roIn, rdIn, screenUV, cylShift + nb.xy * 0.04) * 1.06;
      vec3 bCol = mix(bCore, studioEnv(reflect(rdIn, nb)) * 1.22 + vec3(0.25), tirB * 0.75);
      bCol *= mix(1.0, 0.42, darkRimB);
      col = bCol + vec3(1.35) * spB;
    }
  }

  return col;
}

vec3 renderRaySrgb(vec3 ro, vec3 rd, vec2 screenUV) {
  Hit best;
  best.t = 1e9;
  best.n = vec3(0.0, 1.0, 0.0);
  best.mat = MAT_NONE;

  // 1) Desk plane at Y = DESK_Y (-1.14)
  if (rd.y < -1e-5) {
    float tDesk = (DESK_Y - ro.y) / rd.y;
    if (tDesk > 0.0 && tDesk < 26.0) {
      best.t = tDesk;
      best.n = vec3(0.0, 1.0, 0.0);
      best.mat = MAT_DESK;
    }
  }

  // 2) Analytical clear borosilicate cylinder body: Y in [BASE_TOP_Y, RIM_Y]
  float tCyl0, tCyl1;
  vec3 nCyl0;
  if (intersectVCyl(ro, rd, R_OUT, BASE_TOP_Y, RIM_Y, tCyl0, tCyl1, nCyl0)) {
    if (tCyl0 > 1e-4 && tCyl0 < best.t) {
      best.t = tCyl0;
      best.n = nCyl0;
      best.mat = MAT_JAR;
    }
  }

  // 3) Heavy flared borosilicate pedestal foot: tight cylinder bound Y in [DESK_Y - 0.01, -0.945], R <= 0.48
  float tPed0, tPed1;
  vec3 nPedB;
  if (intersectVCyl(ro, rd, 0.48, DESK_Y - 0.005, -0.945, tPed0, tPed1, nPedB)) {
    float t = max(0.001, tPed0);
    float tMax = min(tPed1, best.t);
    for (int i = 0; i < 24; i++) {
      if (t > tMax) break;
      float d = mapPedestal(ro + t * rd);
      if (d < 0.0006) {
        best.t = t;
        best.n = calcPedestalNormal(ro + t * rd);
        best.mat = MAT_PEDESTAL;
        break;
      }
      t += max(d * 0.9, 0.0015);
    }
  }

  // 4) Turned satin-brass cinch collar: tight bound Y in [0.92, 1.015], R <= 0.42
  float tBr0, tBr1;
  vec3 nBrB;
  if (intersectVCyl(ro, rd, 0.42, 0.92, 1.015, tBr0, tBr1, nBrB)) {
    float t = max(0.001, tBr0);
    float tMax = min(tBr1, best.t);
    for (int i = 0; i < 22; i++) {
      if (t > tMax) break;
      float d = mapBrassCollar(ro + t * rd);
      if (d < 0.0005) {
        best.t = t;
        best.n = calcBrassNormal(ro + t * rd);
        best.mat = MAT_BRASS;
        break;
      }
      t += max(d * 0.9, 0.0012);
    }
  }

  // 5) Elastic crimson natural-rubber diaphragm cap: tight bound Y in [0.92, 1.125], R <= 0.408
  float tRb0, tRb1;
  vec3 nRbB;
  if (intersectVCyl(ro, rd, 0.408, 0.92, 1.125, tRb0, tRb1, nRbB)) {
    float t = max(0.001, tRb0);
    float tMax = min(tRb1, best.t);
    for (int i = 0; i < 28; i++) {
      if (t > tMax) break;
      float d = mapRubberCap(ro + t * rd);
      if (d < 0.0006) {
        best.t = t;
        best.n = calcRubberNormal(ro + t * rd);
        best.mat = MAT_RUBBER;
        break;
      }
      t += max(d * 0.85, 0.0012);
    }
  }

  if (best.mat == MAT_NONE) {
    if (uHasBg == 1) return sampleRealBg(screenUV, 0.0);
    return toneMap(galleryBackdrop(rd));
  }

  vec3 p = ro + best.t * rd;

  if (best.mat == MAT_DESK) {
    float distFade = smoothstep(2.0, 7.2, length(p.xz - vec2(0.0, 0.1)));
    float rFoot = length(p.xz - vec2(0.035, -0.03));
    float shTight = (1.0 - smoothstep(0.39, 0.50, length(p.xz))) * 0.52;
    float shSoft = (1.0 - smoothstep(0.34, 0.86, length(p.xz - vec2(0.10, -0.08)))) * 0.28;
    float shadow = clamp(shTight + shSoft, 0.0, 0.72);
    float rawOcc = 1.0 - shadow;

    // Focused cylindrical water-lens caustic crescent projected onto the desk!
    vec2 cOff = p.xz - vec2(0.24, -0.14);
    float cDist = length(cOff * vec2(1.0, 1.35));
    float caustic = exp(-pow((cDist - 0.19) / 0.11, 2.0)) * smoothstep(-0.05, 0.28, cOff.x);
    vec3 causticTint = mix(vec3(0.22, 0.25, 0.26), uTrimColor * 0.35 + vec3(0.20, 0.23, 0.25), 0.35) * caustic * 0.58;

    if (uHasBg == 1) {
      float occ = mix(rawOcc, 1.0, distFade);
      return clamp(sampleRealBg(screenUV, 0.0) * mix(1.0, occ, 0.92) + causticTint * (1.0 - distFade), 0.0, 1.0);
    }

    vec3 bg = galleryBackdrop(rd);
    vec3 desk = vec3(0.908, 0.892, 0.862);
    float spot = 1.0 - smoothstep(0.35, 3.2, length(p.xz)) * 0.07;
    desk = desk * spot * rawOcc + causticTint;
    return toneMap(mix(desk, bg, distFade));
  }

  vec3 V = -rd;
  vec3 n = best.n;
  float ndv = clamp(dot(n, V), 0.0, 1.0);
  vec3 L1 = normalize(vec3(-0.52, 0.72, 0.46));
  vec3 L2 = normalize(vec3(0.62, 0.34, 0.70));

  if (best.mat == MAT_BRASS) {
    // Turned satin-brass cinch collar & cord
    float turnGrain = sin(p.y * 420.0) * 0.025;
    vec3 brassAlbedo = vec3(0.84, 0.63, 0.26) + turnGrain;
    vec3 refl = studioEnv(reflect(rd, n));
    float diff1 = max(dot(n, L1), 0.0);
    float diff2 = max(dot(n, L2), 0.0);
    vec3 H1 = normalize(L1 + V);
    float spec = pow(max(dot(n, H1), 0.0), 34.0) * 0.85;
    vec3 col = brassAlbedo * (0.22 + 0.52 * diff1 + 0.20 * diff2) * 0.55 + refl * brassAlbedo * 0.68;
    col *= mix(0.32, 1.05, pow(ndv, 0.65));
    col += vec3(1.0, 0.94, 0.80) * spec;
    return toneMap(col);
  }

  if (best.mat == MAT_RUBBER) {
    // Taut natural crimson-burgundy latex diaphragm membrane (stretches lighter & glossier under pressure!)
    float stretch = uHydro.x * smoothstep(0.36, 0.0, length(p.xz));
    vec3 rubBase = mix(vec3(0.24, 0.032, 0.048), vec3(0.38, 0.068, 0.086), stretch * 0.75);
    float diff1 = max(dot(n, L1), 0.0);
    float diff2 = max(dot(n, L2), 0.0);
    float sss = pow(clamp(dot(n, normalize(vec3(0.0, 1.0, -0.4))), 0.0, 1.0), 2.0) * 0.14;
    vec3 H1 = normalize(L1 + V);
    float sheen = pow(max(dot(n, H1), 0.0), 18.0) * (0.22 + 0.16 * stretch);
    float fres = 0.03 + 0.18 * pow(1.0 - ndv, 3.5);
    vec3 refl = studioEnv(reflect(rd, n));
    vec3 col = rubBase * (0.28 + 0.68 * diff1 + 0.24 * diff2 + sss) + refl * fres * 0.45 + vec3(1.0, 0.92, 0.92) * sheen;
    // Contact AO near brass collar
    col *= mix(0.55, 1.0, smoothstep(1.00, 1.03, p.y));
    return toneMap(col);
  }

  if (best.mat == MAT_PEDESTAL) {
    // Thick solid optical borosilicate glass pedestal foot (museum dark-flag edge contrast + bright caustic core!)
    vec2 refrShift = -n.xy * 0.065;
    vec3 behind = sampleBehindWaterLin(p, rd, screenUV, refrShift);
    vec3 glassBody = behind * vec3(0.76, 0.84, 0.88);
    float darkEdge = smoothstep(0.55, 0.05, ndv);
    glassBody *= mix(1.0, uHasBg == 1 ? 0.48 : 0.34, darkEdge);
    float baseGlow = smoothstep(-1.12, -0.97, p.y) * exp(-pow((ndv - 0.52) / 0.22, 2.0));
    glassBody += vec3(0.16, 0.19, 0.21) * baseGlow;
    float fres = 0.04 + 0.52 * pow(1.0 - ndv, 4.2);
    float spec = pow(max(dot(n, normalize(L1 + V)), 0.0), 72.0);
    vec3 col = mix(glassBody, studioEnv(reflect(rd, n)), fres * 0.58) + vec3(1.1) * spec;
    return toneMap(col);
  }

  // MAT_JAR: Thick-walled clear borosilicate water cylinder (R_OUT = 0.380, R_IN = 0.342)
  // Compute cylindrical Snell refraction into the water column (gives natural ~1.31x horizontal magnification!)
  vec3 rdWater = normalize(refract(rd, n, 1.0 / 1.31));
  vec2 cylShift = -n.xy * (0.045 + 0.055 * pow(1.0 - ndv, 2.0));

  // Distinguish outer thick borosilicate glass wall rim (|x_hit| between R_IN and R_OUT) vs water core!
  float sinTheta = sqrt(max(0.0, 1.0 - ndv * ndv));
  float rClosest = R_OUT * sinTheta;
  float wallBand = smoothstep(R_IN - 0.008, R_IN + 0.018, rClosest);
  float outerFlag = smoothstep(R_OUT - 0.022, R_OUT - 0.002, rClosest);

  vec3 interiorLin = traceWaterInterior(p, rdWater, screenUV, cylShift);

  // Thick borosilicate glass wall optical dark-flag refraction rim & inner wall bright caustic line
  vec3 wallGlass = sampleBehindWaterLin(p, rd, screenUV, n.xy * 0.05) * vec3(0.66, 0.75, 0.80);
  float innerBevelLine = exp(-pow((rClosest - R_IN) / 0.0065, 2.0));
  vec3 transmitted = mix(interiorLin, wallGlass, wallBand * 0.85);
  transmitted *= 1.0 - 0.38 * innerBevelLine;
  transmitted *= mix(1.0, uHasBg == 1 ? 0.50 : 0.34, outerFlag);
  transmitted += vec3(0.18, 0.21, 0.23) * exp(-pow((rClosest - (R_IN - 0.006)) / 0.0055, 2.0));

  // Subtle top shadow under brass collar
  transmitted *= mix(0.66, 1.0, smoothstep(0.94, 0.88, p.y));
  // Subtle thick glass floor refraction curve near bottom of water column
  float floorMen = exp(-pow((p.y - (FLOOR_Y + 0.014 * (1.0 - ndv))) / 0.014, 2.0));
  transmitted = mix(transmitted, studioEnv(vec3(0.0, 0.5, 0.86)) * 0.85, floorMen * 0.35);

  // Crisp museum softbox vertical specular streaks & Fresnel glass reflection
  float fresJar = 0.042 + 0.68 * pow(1.0 - ndv, 4.2);
  vec3 reflJar = studioEnv(reflect(rd, n));
  float streakL = pow(max(dot(n, normalize(vec3(-0.60, 0.15, 0.78) + V)), 0.0), 96.0);
  float streakR = pow(max(dot(n, normalize(vec3(0.72, 0.10, 0.68) + V)), 0.0), 110.0) * 0.55;

  vec3 finalLin = mix(transmitted, reflJar, fresJar * 0.76) + vec3(1.0, 0.995, 0.985) * (streakL * 0.95 + streakR);
  return toneMap(finalLin);
}

void main() {
  float objScale = max(0.25, uObjTrans.z);
  vec2 screenUV = gl_FragCoord.xy / uRes;
  vec3 sum = vec3(0.0);
  if (uAA > 1.5) {
    const vec2 OFFS[4] = vec2[4](
      vec2(-0.375, -0.125),
      vec2( 0.125, -0.375),
      vec2( 0.375,  0.125),
      vec2(-0.125,  0.375)
    );
    for (int i = 0; i < 4; i++) {
      vec2 fragPt = gl_FragCoord.xy + OFFS[i];
      vec2 objFrag = (fragPt - (vec2(0.5) + uObjTrans.xy) * uRes) / objScale + 0.5 * uRes;
      vec2 uv = (objFrag - 0.5 * uRes) / uRes.y;
      vec3 rd = normalize(uv.x * uCamRight + uv.y * uCamUp + uFocal * uCamFwd);
      sum += renderRaySrgb(uCamPos, rd, fragPt / uRes);
    }
    sum *= 0.25;
  } else {
    vec2 objFrag = (gl_FragCoord.xy - (vec2(0.5) + uObjTrans.xy) * uRes) / objScale + 0.5 * uRes;
    vec2 uv = (objFrag - 0.5 * uRes) / uRes.y;
    vec3 rd = normalize(uv.x * uCamRight + uv.y * uCamUp + uFocal * uCamFwd);
    sum = renderRaySrgb(uCamPos, rd, screenUV);
  }
  float dither = (hash12(gl_FragCoord.xy) - hash12(gl_FragCoord.xy + vec2(17.3, 29.7))) / 255.0;
  fragColor = vec4(clamp(sum + dither, 0.0, 1.0), 1.0);
}`;

  let gl = null;
  let glProg = null;
  let glVao = null;
  let glUniforms = null;
  let isSoftwareGL = false;
  let ctx2d = null;
  let cssWidth = 1;
  let cssHeight = 1;
  let pixelDpr = 1;

  function compileShader(context, type, src) {
    const sh = context.createShader(type);
    context.shaderSource(sh, src);
    context.compileShader(sh);
    if (!context.getShaderParameter(sh, context.COMPILE_STATUS)) {
      context.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function initWebGL() {
    if (!stage) return false;
    let probe = null;
    try {
      const testCanvas = document.createElement('canvas');
      probe = testCanvas.getContext('webgl2');
      if (!probe) return false;
      const tvs = compileShader(probe, probe.VERTEX_SHADER, VERT_SRC);
      const tfs = compileShader(probe, probe.FRAGMENT_SHADER, FRAG_SRC);
      if (!tvs || !tfs) return false;
      const tprog = probe.createProgram();
      probe.attachShader(tprog, tvs);
      probe.attachShader(tprog, tfs);
      probe.linkProgram(tprog);
      const ok = Boolean(probe.getProgramParameter(tprog, probe.LINK_STATUS));
      probe.deleteProgram(tprog);
      probe.deleteShader(tvs);
      probe.deleteShader(tfs);
      const loseExt = probe.getExtension('WEBGL_lose_context');
      if (loseExt) loseExt.loseContext();
      if (!ok) return false;
    } catch {
      return false;
    }

    let context = null;
    try {
      context = stage.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true
      });
    } catch {
      context = null;
    }
    if (!context) return false;

    const vs = compileShader(context, context.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(context, context.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return false;

    const prog = context.createProgram();
    context.attachShader(prog, vs);
    context.attachShader(prog, fs);
    context.linkProgram(prog);
    context.deleteShader(vs);
    context.deleteShader(fs);
    if (!context.getProgramParameter(prog, context.LINK_STATUS)) {
      context.deleteProgram(prog);
      return false;
    }

    const vao = context.createVertexArray();
    try {
      const dbg = context.getExtension('WEBGL_debug_renderer_info');
      const rendererStr = String(
        (dbg && context.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) ||
        context.getParameter(context.RENDERER) || ''
      );
      isSoftwareGL = /swiftshader|llvmpipe|software|basic render/i.test(rendererStr);
    } catch {
      isSoftwareGL = false;
    }

    gl = context;
    glProg = prog;
    glVao = vao;
    glUniforms = {
      uRes: context.getUniformLocation(prog, 'uRes'),
      uCamPos: context.getUniformLocation(prog, 'uCamPos'),
      uCamFwd: context.getUniformLocation(prog, 'uCamFwd'),
      uCamRight: context.getUniformLocation(prog, 'uCamRight'),
      uCamUp: context.getUniformLocation(prog, 'uCamUp'),
      uFocal: context.getUniformLocation(prog, 'uFocal'),
      uDiverPose: context.getUniformLocation(prog, 'uDiverPose'),
      uHydro: context.getUniformLocation(prog, 'uHydro'),
      uTrimColor: context.getUniformLocation(prog, 'uTrimColor'),
      uBubbles0: context.getUniformLocation(prog, 'uBubbles[0]'),
      uAA: context.getUniformLocation(prog, 'uAA'),
      uHasBg: context.getUniformLocation(prog, 'uHasBg'),
      uBgSharp: context.getUniformLocation(prog, 'uBgSharp'),
      uBgBlur: context.getUniformLocation(prog, 'uBgBlur'),
      uBgBlurAmt: context.getUniformLocation(prog, 'uBgBlurAmt'),
      uBgUv: context.getUniformLocation(prog, 'uBgUv'),
      uObjTrans: context.getUniformLocation(prog, 'uObjTrans'),
      uEnvAvg: context.getUniformLocation(prog, 'uEnvAvg'),
      uEnvTop: context.getUniformLocation(prog, 'uEnvTop'),
      uEnvBot: context.getUniformLocation(prog, 'uEnvBot')
    };
    return true;
  }

  function initRenderer() {
    if (initWebGL()) {
      ctx2d = null;
      return;
    }
    gl = null;
    try {
      ctx2d = stage.getContext('2d');
    } catch {
      ctx2d = null;
    }
  }

  function resizeStage() {
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    cssWidth = Math.max(1, Math.round(rect.width || window.innerWidth || 1));
    cssHeight = Math.max(1, Math.round(rect.height || window.innerHeight || 1));
    const rawDpr = isSoftwareGL ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const maxEdge = Math.max(cssWidth, cssHeight) * rawDpr;
    pixelDpr = maxEdge > 3840 ? (3840 / Math.max(cssWidth, cssHeight)) : rawDpr;
    const pw = Math.max(1, Math.round(cssWidth * pixelDpr));
    const ph = Math.max(1, Math.round(cssHeight * pixelDpr));
    if (stage.width !== pw || stage.height !== ph) {
      stage.width = pw;
      stage.height = ph;
    }
  }

  function render2DFallback(cam) {
    if (!ctx2d) return;
    const c = ctx2d;
    const w = stage.width;
    const h = stage.height;
    const st = sim.state;
    c.save();
    const hasRealBg = Boolean(backdrop && backdrop.draw2DBackground(c, w, h, false));
    if (!hasRealBg) {
      const bgGrad = c.createRadialGradient(w * 0.5, h * 0.44, h * 0.06, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
      bgGrad.addColorStop(0, '#f3efe7');
      bgGrad.addColorStop(1, '#dfd9cd');
      c.fillStyle = bgGrad;
      c.fillRect(0, 0, w, h);
    } else {
      const pose = backdrop.getPose();
      c.translate(w * (0.5 + pose.objX), h * (0.5 + pose.objY));
      c.scale(pose.objScale, pose.objScale);
      c.translate(-w * 0.5, -h * 0.5);
    }

    const pTop = cam.project(0, GEOM.rimY, 0);
    const pBot = cam.project(0, GEOM.deskY, 0);
    const pWater = cam.project(0, st.waterY, 0);
    const jarHalfW = GEOM.rOut * pTop.scale;
    const cx = pTop.x;

    // Desk shadow + water caustic
    const shG = c.createRadialGradient(cx + jarHalfW * 0.15, pBot.y + 4, jarHalfW * 0.1, cx, pBot.y + 4, jarHalfW * 1.45);
    shG.addColorStop(0, 'rgba(32, 36, 42, 0.34)');
    shG.addColorStop(1, 'rgba(32, 36, 42, 0)');
    c.fillStyle = shG;
    c.beginPath();
    c.ellipse(cx, pBot.y + 4, jarHalfW * 1.45, jarHalfW * 0.28, 0, 0, TAU);
    c.fill();

    // Borosilicate glass water cylinder
    const cylG = c.createLinearGradient(cx - jarHalfW, 0, cx + jarHalfW, 0);
    cylG.addColorStop(0, 'rgba(155, 184, 204, 0.72)');
    cylG.addColorStop(0.18, 'rgba(232, 245, 252, 0.85)');
    cylG.addColorStop(0.55, 'rgba(242, 250, 255, 0.65)');
    cylG.addColorStop(0.86, 'rgba(215, 236, 248, 0.82)');
    cylG.addColorStop(1, 'rgba(138, 168, 188, 0.76)');
    c.fillStyle = cylG;
    c.fillRect(cx - jarHalfW, pTop.y, jarHalfW * 2, pBot.y - pTop.y);

    // Water meniscus
    c.strokeStyle = 'rgba(120, 170, 200, 0.75)';
    c.lineWidth = Math.max(1.5, 2.2 * pixelDpr);
    c.beginPath();
    c.ellipse(cx, pWater.y, jarHalfW * 0.9, jarHalfW * 0.1, 0, 0, TAU);
    c.stroke();

    // Murano Diver + internal air bubble
    const pDiv = cam.project(st.x, st.y, st.z);
    const rBulbPx = GEOM.rDiver * 1.24 * pDiv.scale;
    const trimHex = TINT_CSS[st.tintIndex] || '#1752c8';

    // Bulb water lower & air upper
    c.save();
    c.beginPath();
    c.ellipse(pDiv.x, pDiv.y, rBulbPx * 0.86, rBulbPx * 1.18, 0, 0, TAU);
    c.clip();
    const normComp = clamp((0.72 - st.airFrac) / 0.42, 0, 1);
    const menPxY = pDiv.y + rBulbPx * (0.55 - 1.15 * normComp);
    c.fillStyle = 'rgba(245, 251, 255, 0.92)';
    c.fillRect(pDiv.x - rBulbPx, pDiv.y - rBulbPx * 1.3, rBulbPx * 2, menPxY - (pDiv.y - rBulbPx * 1.3));
    c.fillStyle = 'rgba(85, 160, 215, 0.65)';
    c.fillRect(pDiv.x - rBulbPx, menPxY, rBulbPx * 2, rBulbPx * 2);
    c.restore();

    c.strokeStyle = trimHex;
    c.lineWidth = Math.max(2, 2.6 * pixelDpr);
    c.beginPath();
    c.ellipse(pDiv.x, pDiv.y, rBulbPx * 0.86, rBulbPx * 1.18, 0, 0, TAU);
    c.stroke();

    // Top crown bead
    c.fillStyle = trimHex;
    c.beginPath();
    c.arc(pDiv.x, pDiv.y - rBulbPx * 1.38, rBulbPx * 0.30, 0, TAU);
    c.fill();

    // Brass collar & dimpling rubber diaphragm cap
    const pCap = cam.project(0, GEOM.capTopY, 0);
    c.fillStyle = '#c99c46';
    c.fillRect(cx - jarHalfW * 1.05, pTop.y - jarHalfW * 0.14, jarHalfW * 2.1, jarHalfW * 0.22);

    c.fillStyle = '#7c1d2b';
    c.beginPath();
    c.moveTo(cx - jarHalfW * 1.02, pTop.y - jarHalfW * 0.12);
    c.quadraticCurveTo(cx, pCap.y + st.pExt * jarHalfW * 0.52, cx + jarHalfW * 1.02, pTop.y - jarHalfW * 0.12);
    c.closePath();
    c.fill();

    c.restore();
  }

  const bubbleUniformBuf = new Float32Array(24);

  function renderFrame() {
    if (!stage) return;
    const pw = stage.width;
    const ph = stage.height;
    const cam = getCamera(pw, ph);
    const st = sim.state;

    if (gl && glProg && !gl.isContextLost()) {
      gl.viewport(0, 0, pw, ph);
      gl.useProgram(glProg);
      gl.bindVertexArray(glVao);
      gl.uniform2f(glUniforms.uRes, pw, ph);
      gl.uniform3f(glUniforms.uCamPos, cam.ro[0], cam.ro[1], cam.ro[2]);
      gl.uniform3f(glUniforms.uCamFwd, cam.fw[0], cam.fw[1], cam.fw[2]);
      gl.uniform3f(glUniforms.uCamRight, cam.rt[0], cam.rt[1], cam.rt[2]);
      gl.uniform3f(glUniforms.uCamUp, cam.up[0], cam.up[1], cam.up[2]);
      gl.uniform1f(glUniforms.uFocal, cam.focal);
      gl.uniform4f(glUniforms.uDiverPose, st.x, st.y, st.z, st.psi);
      gl.uniform4f(glUniforms.uHydro, st.pExt, st.airFrac, st.waterY, st.hoverLocked ? 1.0 : 0.0);
      const tc = TINT_RGB_LINEAR[st.tintIndex] || TINT_RGB_LINEAR[0];
      gl.uniform3f(glUniforms.uTrimColor, tc[0], tc[1], tc[2]);

      for (let i = 0; i < 6; i++) {
        const b = st.bubbles[i];
        const base = i * 4;
        if (b && b.active) {
          bubbleUniformBuf[base] = b.x;
          bubbleUniformBuf[base + 1] = b.y;
          bubbleUniformBuf[base + 2] = b.z;
          bubbleUniformBuf[base + 3] = b.r;
        } else {
          bubbleUniformBuf[base] = 0;
          bubbleUniformBuf[base + 1] = -2;
          bubbleUniformBuf[base + 2] = 0;
          bubbleUniformBuf[base + 3] = 0;
        }
      }
      gl.uniform4fv(glUniforms.uBubbles0, bubbleUniformBuf);
      gl.uniform1f(glUniforms.uAA, (!isSoftwareGL && pixelDpr <= 1.35) ? 2.0 : 1.0);

      if (backdrop) {
        backdrop.bindWebGLTextures(gl, 0, 1);
        const bu = backdrop.getWebGLUniforms(cssWidth, cssHeight);
        gl.uniform1i(glUniforms.uHasBg, bu.active);
        gl.uniform1i(glUniforms.uBgSharp, 0);
        gl.uniform1i(glUniforms.uBgBlur, 1);
        gl.uniform1f(glUniforms.uBgBlurAmt, bu.blur);
        gl.uniform4fv(glUniforms.uBgUv, bu.uvTrans);
        gl.uniform4fv(glUniforms.uObjTrans, bu.objTrans);
        gl.uniform3fv(glUniforms.uEnvAvg, bu.envAvg);
        gl.uniform3fv(glUniforms.uEnvTop, bu.envTop);
        gl.uniform3fv(glUniforms.uEnvBot, bu.envBot);
      } else {
        gl.uniform1i(glUniforms.uHasBg, 0);
        gl.uniform4f(glUniforms.uObjTrans, 0, 0, 1, 0);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return;
    }
    render2DFallback(cam);
  }

  if (stage) {
    stage.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      stopLoop();
    });
    stage.addEventListener('webglcontextrestored', () => {
      initRenderer();
      resizeStage();
      renderFrame();
      if (!sim.state.atRest) ensureLoop();
    });
  }

  // =========================================================================
  // Animation Loop Lifecycle (Zero Idle/Background Battery Drain — R020/R194)
  // =========================================================================
  let rafId = 0;
  let lastFrameTs = 0;

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrameTs = 0;
  }

  function tick(ts) {
    rafId = 0;
    if (document.hidden) {
      lastFrameTs = 0;
      return;
    }
    const dt = lastFrameTs > 0 ? Math.min((ts - lastFrameTs) / 1000, 0.05) : (1 / 60);
    lastFrameTs = ts;

    sim.step(dt);
    renderFrame();
    updateAudioFrame();

    if (sim.state.atRest && !sim.state.pressing && !sim.state.pulseActive) {
      suspendAudio();
      lastFrameTs = 0;
      return;
    }
    rafId = requestAnimationFrame(tick);
  }

  function ensureLoop() {
    if (document.hidden) return;
    if (!rafId) {
      lastFrameTs = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  function requestFrame() {
    if (document.hidden) return;
    renderFrame();
    if (!sim.state.atRest || sim.state.pressing || sim.state.pulseActive) {
      ensureLoop();
    }
  }

  // =========================================================================
  // Immersive Top Bar (#chrome) & Variable Squeeze Pressure Interaction
  // =========================================================================
  let immersiveTimer = 0;
  let isImmersive = false;

  function setImmersive(hide) {
    isImmersive = Boolean(hide);
    if (chrome) chrome.classList.toggle('is-immersive', isImmersive);
  }

  function hideChrome() {
    clearTimeout(immersiveTimer);
    setImmersive(true);
  }

  function scheduleImmersive(delayMs = 3400) {
    clearTimeout(immersiveTimer);
    if (dialog && dialog.open) return;
    immersiveTimer = setTimeout(() => {
      if (dialog && dialog.open) return;
      if (document.activeElement === helpBtn) return;
      setImmersive(true);
    }, delayMs);
  }

  function wakeChrome() {
    setImmersive(false);
    scheduleImmersive(4200);
  }

  const backdrop = typeof createRealBackdrop === 'function' ? createRealBackdrop({
    slug: 'cartesian-diver',
    mode: 'webgl',
    anchor: 'desk',
    dialog,
    stageEl: stage,
    showToast,
    onChange: () => requestFrame(),
    onEnterFraming: () => hideChrome(),
    onExitFraming: () => scheduleImmersive(2600)
  }) : null;

  let activePointerId = null;
  let pointerStartX = 0;
  let pointerStartY = 0;
  let pointerMoved = false;
  let squeezeBasePressure = 0.88;

  function registerFirstGesture() {
    userHasInteracted = true;
  }

  function hitTestJarOrCap(clientX, clientY, pointerType) {
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    const [ox, oy] = backdrop ? backdrop.toObjectClient(clientX, clientY, rect) : [clientX, clientY];
    const cam = getCamera(rect.width, rect.height);
    const wp = cam.screenToWorldXY(ox, oy, rect);
    const pad = pointerType === 'touch' ? 0.16 : 0.09;
    if (Math.abs(wp.x) <= GEOM.rBase + pad && wp.y >= GEOM.deskY - pad && wp.y <= GEOM.capTopY + pad) {
      // Pressing directly on the rubber diaphragm cap starts at firm dive pressure (0.94);
      // pressing lower on the cylinder starts around 0.82, and vertical dragging modulates smoothly!
      const isCap = wp.y >= GEOM.collarBotY - 0.08;
      const initialP = isCap ? 0.95 : clamp(0.68 + (wp.y + 1.0) * 0.14, 0.58, 0.94);
      return { initialP, worldY: wp.y };
    }
    return null;
  }

  if (stage) {
    stage.addEventListener('pointerdown', e => {
      if (backdrop && backdrop.isFraming()) return;
      if (e.button !== undefined && e.button !== 0) return;
      if (activePointerId !== null) return;
      registerFirstGesture();

      activePointerId = e.pointerId;
      pointerStartX = e.clientX;
      pointerStartY = e.clientY;
      pointerMoved = false;

      const hit = hitTestJarOrCap(e.clientX, e.clientY, e.pointerType);
      if (hit) {
        squeezeBasePressure = hit.initialP;
        sim.beginSqueeze(squeezeBasePressure);
        syncToggleLabels();
        stage.classList.add('is-dragging');
        try { stage.setPointerCapture(e.pointerId); } catch {}
        hideChrome();
        ensureAudio();
        playDiaphragmThrum(0.75, true);
        ensureLoop();
      } else {
        try { stage.setPointerCapture(e.pointerId); } catch {}
      }
    });

    stage.addEventListener('pointermove', e => {
      if (backdrop && backdrop.isFraming()) return;
      if (e.pointerType === 'mouse' && activePointerId === null && e.clientY < 68) {
        wakeChrome();
      }
      if (e.pointerId !== activePointerId) return;
      const dist = Math.hypot(e.clientX - pointerStartX, e.clientY - pointerStartY);
      if (dist > 6) pointerMoved = true;

      if (sim.state.pressing && stage) {
        const rect = stage.getBoundingClientRect();
        const objScale = backdrop && backdrop.isActive() ? Math.max(0.35, backdrop.getPose().objScale) : 1;
        // Dragging downward increases squeeze pressure toward 1.0; dragging upward eases pressure toward 0.08 (allowing manual mid-water hover!)
        const dyNorm = (e.clientY - pointerStartY) / (Math.max(220, rect.height * 0.42) * objScale);
        const modP = clamp(squeezeBasePressure + dyNorm * 0.85, 0.06, 1.0);
        sim.updateSqueeze(modP);
        ensureLoop();
      }
    });

    const finishPointer = e => {
      if (e.pointerId !== activePointerId) return;
      try {
        if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
      } catch {}
      activePointerId = null;
      stage.classList.remove('is-dragging');

      if (sim.state.pressing) {
        sim.endSqueeze();
        playDiaphragmThrum(0.55, false);
        ensureLoop();
        scheduleImmersive(2800);
      } else if (!pointerMoved) {
        if (isImmersive) wakeChrome();
        else hideChrome();
      }
    };

    stage.addEventListener('pointerup', finishPointer);
    stage.addEventListener('pointercancel', finishPointer);
  }

  // =========================================================================
  // Dialog Controls, Blur Guard, Fullscreen, Share & Keyboard Shortcuts
  // =========================================================================
  if (helpBtn && dialog) {
    helpBtn.addEventListener('pointerdown', () => {
      helpBtn.dataset.pointerOpen = '1';
    });
    helpBtn.onclick = () => {
      clearTimeout(immersiveTimer);
      setImmersive(false);
      dialog.showModal();
      if (helpBtn.dataset.pointerOpen === '1') {
        delete helpBtn.dataset.pointerOpen;
        helpBtn.blur();
      }
    };
    dialog.addEventListener('close', () => {
      if (document.activeElement === helpBtn) helpBtn.blur();
      scheduleImmersive(3800);
      requestFrame();
    });
    dialog.addEventListener('click', e => {
      if (e.target === dialog) dialog.close();
    });
  }
  if (closeBtn && dialog) {
    closeBtn.onclick = e => {
      e.preventDefault();
      dialog.close();
    };
  }

  if (divePulseBtn) {
    divePulseBtn.onclick = () => {
      registerFirstGesture();
      sim.triggerDivePulse();
      syncToggleLabels();
      if (dialog && dialog.open) dialog.close();
      hideChrome();
      ensureAudio();
      playDiaphragmThrum(0.8, true);
      ensureLoop();
      showToast(currentMessages().pulseToast);
    };
  }

  if (hoverBtn) {
    hoverBtn.onclick = () => {
      registerFirstGesture();
      const next = !sim.state.hoverLocked;
      sim.setHoverLock(next);
      syncToggleLabels();
      if (dialog && dialog.open) dialog.close();
      hideChrome();
      ensureAudio();
      playDiaphragmThrum(0.55, next);
      ensureLoop();
      const msg = currentMessages();
      showToast(next ? msg.hoverOnToast : msg.hoverOffToast);
    };
  }

  if (diverTintBtn) {
    diverTintBtn.onclick = () => {
      registerFirstGesture();
      const idx = sim.cycleTint();
      try { localStorage.setItem(tintPrefKey, String(idx)); } catch {}
      syncToggleLabels();
      renderFrame();
    };
  }

  if (soundBtn) {
    soundBtn.onclick = () => {
      soundEnabled = !soundEnabled;
      try { localStorage.setItem(soundPrefKey, soundEnabled ? '1' : '0'); } catch {}
      syncToggleLabels();
      if (soundEnabled) {
        registerFirstGesture();
        ensureAudio();
      } else {
        suspendAudio();
      }
    };
  }

  const docEl = document.documentElement;
  const canFullscreen = Boolean(
    (docEl && typeof docEl.requestFullscreen === 'function' && document.fullscreenEnabled !== false) ||
    (docEl && typeof docEl.webkitRequestFullscreen === 'function')
  );
  if (fullscreenBtn) {
    fullscreenBtn.toggleAttribute('hidden', !canFullscreen);
    if (canFullscreen) {
      fullscreenBtn.onclick = async () => {
        try {
          const active = document.fullscreenElement || document.webkitFullscreenElement;
          if (active) {
            if (typeof document.exitFullscreen === 'function') await document.exitFullscreen();
            else if (typeof document.webkitExitFullscreen === 'function') document.webkitExitFullscreen();
          } else if (typeof docEl.requestFullscreen === 'function') {
            await docEl.requestFullscreen();
          } else if (typeof docEl.webkitRequestFullscreen === 'function') {
            docEl.webkitRequestFullscreen();
          }
        } catch {}
        syncToggleLabels();
      };
      document.addEventListener('fullscreenchange', syncToggleLabels);
      document.addEventListener('webkitfullscreenchange', syncToggleLabels);
    }
  }

  if (shareBtn) {
    shareBtn.onclick = async () => {
      const msg = currentMessages();
      const url = /^https?:$/.test(location.protocol) ? location.origin + location.pathname : '';
      const title = document.title;
      const summary = url ? `${title} — ${url}` : title;
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share(url ? { title, text: title, url } : { title, text: title });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(summary);
          showToast(msg.shareCopied);
          return;
        } catch {}
      }
      try {
        const area = document.createElement('textarea');
        area.value = summary;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        const host = (dialog && dialog.open) ? dialog : document.body;
        host.append(area);
        area.focus({ preventScroll: true });
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        if (dialog && dialog.open) shareBtn.focus({ preventScroll: true });
        showToast(ok ? msg.shareCopied : msg.shareFailed);
      } catch {
        showToast(msg.shareFailed);
      }
    };
  }

  let spaceHeld = false;

  window.addEventListener('keydown', e => {
    if (backdrop && backdrop.isFraming()) return;
    if (e.key === 'Tab') {
      setImmersive(false);
      clearTimeout(immersiveTimer);
    }
  }, true);

  window.addEventListener('keydown', e => {
    if (backdrop && backdrop.isFraming()) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    const inDialog = Boolean(dialog && dialog.open);
    if (e.key === 'Escape') {
      wakeChrome();
      return;
    }
    if (e.key === '?' && tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
      e.preventDefault();
      if (inDialog) dialog.close();
      else if (dialog) {
        wakeChrome();
        dialog.showModal();
      }
      return;
    }
    if (inDialog || tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a' || tag === 'summary') {
      return;
    }
    if (e.key === ' ') {
      e.preventDefault();
      if (!spaceHeld) {
        spaceHeld = true;
        registerFirstGesture();
        sim.beginSqueeze(0.94);
        syncToggleLabels();
        ensureAudio();
        playDiaphragmThrum(0.8, true);
        ensureLoop();
      }
    } else if (e.key === 'h' || e.key === 'H') {
      e.preventDefault();
      registerFirstGesture();
      const next = !sim.state.hoverLocked;
      sim.setHoverLock(next);
      syncToggleLabels();
      ensureAudio();
      ensureLoop();
      const msg = currentMessages();
      showToast(next ? msg.hoverOnToast : msg.hoverOffToast);
    } else if (e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      registerFirstGesture();
      sim.triggerDivePulse();
      syncToggleLabels();
      ensureAudio();
      playDiaphragmThrum(0.8, true);
      ensureLoop();
      showToast(currentMessages().pulseToast);
    } else if (e.key === 'c' || e.key === 'C') {
      e.preventDefault();
      if (diverTintBtn) diverTintBtn.click();
    } else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      if (soundBtn) soundBtn.click();
    }
  });

  window.addEventListener('keyup', e => {
    if (e.key === ' ' && spaceHeld) {
      spaceHeld = false;
      sim.endSqueeze();
      playDiaphragmThrum(0.55, false);
      ensureLoop();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      spaceHeld = false;
      if (sim.state.pressing) sim.endSqueeze();
      stopLoop();
      suspendAudio();
    } else {
      resizeStage();
      renderFrame();
      if (!sim.state.atRest) {
        ensureLoop();
        ensureAudio();
      }
    }
  });

  window.addEventListener('pagehide', () => {
    stopLoop();
    closeAudio();
  });

  window.addEventListener('resize', () => {
    resizeStage();
    renderFrame();
  });

  globalThis.webAppCanReload = () => !sim.state.pressing && !(backdrop && backdrop.isFraming());

  // Boot
  translate();
  initRenderer();
  resizeStage();
  renderFrame();
  if (!sim.state.atRest) {
    ensureLoop();
    scheduleImmersive(3800);
  }
})();
