/**
 * Procedural Web Audio soundscape for Road Trip 3D.
 * Lazily unlocks on first user gesture and requires no external audio files.
 */
export interface RoadTripAudio {
  unlock: () => void;
  setMuted: (muted: boolean) => void;
  isMuted: () => boolean;
  update: (state: {
    active: boolean;
    speedMph: number;
    gas: boolean;
    braking: boolean;
    turning: boolean;
    outOfGas: boolean;
    isRain: boolean;
    policeChasing: boolean;
    policeDist: number;
    onFoot?: boolean;
  }) => void;
  setHorn: (pressed: boolean) => void;
  playCollision: (intensity: number) => void;
  playTrafficHonk: (distance: number) => void;
  playRefuelComplete: () => void;
  playDogBark: (distance: number) => void;
  playSpeedBumpThump: (intensity: number) => void;
  playIceCreamChime: (distance: number) => void;
  playDoorToggle: () => void;
  playRewardChime: () => void;
  playScanBeep: () => void;
  dispose: () => void;
}

export function createRoadTripAudio(): RoadTripAudio {
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let engineOsc1: OscillatorNode | null = null;
  let engineOsc2: OscillatorNode | null = null;
  let engineFilter: BiquadFilterNode | null = null;
  let engineGain: GainNode | null = null;
  let rainGain: GainNode | null = null;
  let screechGain: GainNode | null = null;
  let screechFilter: BiquadFilterNode | null = null;
  let sirenOsc: OscillatorNode | null = null;
  let sirenGain: GainNode | null = null;
  let hornGain: GainNode | null = null;
  let hornOsc1: OscillatorNode | null = null;
  let hornOsc2: OscillatorNode | null = null;
  let noiseBuffer: AudioBuffer | null = null;

  let muted = false;
  let initialized = false;
  let sirenPhase = 0;
  let hornPressed = false;
  let lastUpdateMs = 0;

  function ensureNoiseBuffer(ac: AudioContext): AudioBuffer {
    if (noiseBuffer) return noiseBuffer;
    const len = ac.sampleRate * 2;
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // Soft pink-ish tilt so rain and screech feel natural instead of harsh
      data[i] = (lastOut + 0.08 * white) / 1.08;
      lastOut = data[i];
      data[i] *= 2.4;
    }
    noiseBuffer = buf;
    return buf;
  }

  function initGraph() {
    if (initialized) return;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ac = new AudioCtx();
    ctx = ac;
    const master = ac.createGain();
    master.gain.value = muted ? 0 : 0.45;
    master.connect(ac.destination);
    masterGain = master;

    // Engine hum (two slightly detuned warm oscillators through a lowpass filter)
    const eFilter = ac.createBiquadFilter();
    eFilter.type = 'lowpass';
    eFilter.frequency.value = 180;
    eFilter.Q.value = 1.6;
    const eGain = ac.createGain();
    eGain.gain.value = 0;
    eFilter.connect(eGain);
    eGain.connect(master);

    const o1 = ac.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.value = 54;
    const o1Gain = ac.createGain();
    o1Gain.gain.value = 0.28;
    o1.connect(o1Gain);
    o1Gain.connect(eFilter);

    const o2 = ac.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = 27;
    const o2Gain = ac.createGain();
    o2Gain.gain.value = 0.42;
    o2.connect(o2Gain);
    o2Gain.connect(eFilter);

    o1.start();
    o2.start();
    engineOsc1 = o1;
    engineOsc2 = o2;
    engineFilter = eFilter;
    engineGain = eGain;

    // Continuous noise source for rain bed
    const nBuf = ensureNoiseBuffer(ac);
    const rainSrc = ac.createBufferSource();
    rainSrc.buffer = nBuf;
    rainSrc.loop = true;
    const rainFilter = ac.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 950;
    rainFilter.Q.value = 0.5;
    const rGain = ac.createGain();
    rGain.gain.value = 0;
    rainSrc.connect(rainFilter);
    rainFilter.connect(rGain);
    rGain.connect(master);
    rainSrc.start();
    rainGain = rGain;

    // Continuous filtered noise for tire/brake screech
    const screechSrc = ac.createBufferSource();
    screechSrc.buffer = nBuf;
    screechSrc.loop = true;
    const sFilter = ac.createBiquadFilter();
    sFilter.type = 'bandpass';
    sFilter.frequency.value = 1650;
    sFilter.Q.value = 4.2;
    const sGain = ac.createGain();
    sGain.gain.value = 0;
    screechSrc.connect(sFilter);
    sFilter.connect(sGain);
    sGain.connect(master);
    screechSrc.start();
    screechFilter = sFilter;
    screechGain = sGain;

    // Police siren oscillator
    const pOsc = ac.createOscillator();
    pOsc.type = 'triangle';
    pOsc.frequency.value = 660;
    const pFilter = ac.createBiquadFilter();
    pFilter.type = 'lowpass';
    pFilter.frequency.value = 1800;
    const pGain = ac.createGain();
    pGain.gain.value = 0;
    pOsc.connect(pFilter);
    pFilter.connect(pGain);
    pGain.connect(master);
    pOsc.start();
    sirenOsc = pOsc;
    sirenGain = pGain;

    // Player horn (warm dual-tone car horn chord)
    const hFilter = ac.createBiquadFilter();
    hFilter.type = 'lowpass';
    hFilter.frequency.value = 1900;
    const hGain = ac.createGain();
    hGain.gain.value = 0;
    hFilter.connect(hGain);
    hGain.connect(master);

    const h1 = ac.createOscillator();
    h1.type = 'sawtooth';
    h1.frequency.value = 392; // G4
    const h2 = ac.createOscillator();
    h2.type = 'sawtooth';
    h2.frequency.value = 493.88; // B4
    const hMix = ac.createGain();
    hMix.gain.value = 0.22;
    h1.connect(hMix);
    h2.connect(hMix);
    hMix.connect(hFilter);
    h1.start();
    h2.start();
    hornOsc1 = h1;
    hornOsc2 = h2;
    hornGain = hGain;

    initialized = true;
  }

  function unlock() {
    if (!initialized) {
      initGraph();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  function setMuted(nextMuted: boolean) {
    muted = nextMuted;
    if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(muted ? 0 : 0.45, ctx.currentTime, 0.04);
    }
  }

  function update(state: Parameters<RoadTripAudio['update']>[0]) {
    if (!initialized || !ctx || ctx.state !== 'running') return;
    const nowMs = performance.now();
    const dt = lastUpdateMs > 0 ? Math.min(0.1, (nowMs - lastUpdateMs) / 1000) : 0.016;
    lastUpdateMs = nowMs;
    const t = ctx.currentTime;

    if (engineGain && engineOsc1 && engineOsc2 && engineFilter) {
      if (!state.active || state.outOfGas || state.onFoot) {
        engineGain.gain.setTargetAtTime(0, t, 0.09);
      } else {
        const normSpeed = Math.min(1, state.speedMph / 65);
        // Subtle simulated gear step feel so pitch rises organically
        const gearCycle = ((state.speedMph % 18) / 18) * 0.45;
        const baseFreq = 52 + normSpeed * 78 + gearCycle * 28 + (state.gas ? 12 : 0);
        engineOsc1.frequency.setTargetAtTime(baseFreq, t, 0.06);
        engineOsc2.frequency.setTargetAtTime(baseFreq * 0.5, t, 0.06);
        engineFilter.frequency.setTargetAtTime(
          170 + normSpeed * 420 + (state.gas ? 140 : 0),
          t,
          0.07,
        );
        const targetEngGain = 0.08 + normSpeed * 0.09 + (state.gas ? 0.04 : 0);
        engineGain.gain.setTargetAtTime(targetEngGain, t, 0.08);
      }
    }

    if (rainGain) {
      const targetRain = state.active && state.isRain ? 0.14 : 0;
      rainGain.gain.setTargetAtTime(targetRain, t, 0.25);
    }

    if (screechGain && screechFilter) {
      const brakingHard = !state.onFoot && state.braking && state.speedMph > 7;
      const corneringHard = !state.onFoot && state.turning && state.speedMph > 26;
      const targetScreech =
        state.active && (brakingHard || corneringHard)
          ? Math.min(0.14, (brakingHard ? 0.095 : 0.045) * Math.min(1.4, state.speedMph / 24))
          : 0;
      screechFilter.frequency.setTargetAtTime(state.isRain ? 1150 : 1720, t, 0.08);
      screechGain.gain.setTargetAtTime(targetScreech, t, 0.05);
    }

    if (sirenGain && sirenOsc) {
      if (state.active && state.policeChasing && state.policeDist < 120) {
        sirenPhase += dt * 1.45;
        const wail = 0.5 - 0.5 * Math.cos(sirenPhase * Math.PI * 2);
        sirenOsc.frequency.setTargetAtTime(620 + wail * 340, t, 0.03);
        const atten = Math.max(0.05, 1 - state.policeDist / 120);
        sirenGain.gain.setTargetAtTime(0.075 * atten, t, 0.08);
      } else {
        sirenGain.gain.setTargetAtTime(0, t, 0.12);
      }
    }

    if (hornGain) {
      hornGain.gain.setTargetAtTime(hornPressed && state.active && !state.onFoot ? 0.2 : 0, t, 0.02);
    }
  }

  function setHorn(pressed: boolean) {
    if (pressed) unlock();
    hornPressed = pressed;
    if (ctx && hornGain) {
      hornGain.gain.setTargetAtTime(pressed ? 0.2 : 0, ctx.currentTime, 0.02);
    }
  }

  function playCollision(intensity: number) {
    if (!initialized || !ctx || !masterGain || ctx.state !== 'running' || muted) return;
    const t = ctx.currentTime;
    const strength = Math.max(0.25, Math.min(1, intensity));

    // Low bass thud
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 0.16);
    g.gain.setValueAtTime(0.4 * strength, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(t);
    osc.stop(t + 0.2);

    // Metallic crunch noise burst
    const src = ctx.createBufferSource();
    src.buffer = ensureNoiseBuffer(ctx);
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.value = 650;
    flt.Q.value = 1.2;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.22 * strength, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    src.connect(flt);
    flt.connect(ng);
    ng.connect(masterGain);
    src.start(t);
    src.stop(t + 0.15);
  }

  function playTrafficHonk(distance: number) {
    if (!initialized || !ctx || !masterGain || ctx.state !== 'running' || muted) return;
    if (distance > 45) return;
    const t = ctx.currentTime;
    const atten = Math.max(0.12, 1 - distance / 45);

    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o2.type = 'sawtooth';
    o1.frequency.value = 349.23; // F4
    o2.frequency.value = 440; // A4
    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = 1400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.12 * atten, t + 0.02);
    g.gain.setValueAtTime(0.12 * atten, t + 0.22);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    o1.connect(flt);
    o2.connect(flt);
    flt.connect(g);
    g.connect(masterGain);
    o1.start(t);
    o2.start(t);
    o1.stop(t + 0.3);
    o2.stop(t + 0.3);
  }

  function playRefuelComplete() {
    if (!initialized || !ctx || !masterGain || ctx.state !== 'running' || muted) return;
    const t = ctx.currentTime;
    const freqs = [523.25, 659.25, 783.99];
    freqs.forEach((f, idx) => {
      if (!ctx || !masterGain) return;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      const start = t + idx * 0.08;
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.12, start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  function playDogBark(distance: number) {
    if (!initialized || !ctx || !masterGain || ctx.state !== 'running' || muted) return;
    if (distance > 30) return;
    const t = ctx.currentTime;
    const atten = Math.max(0.12, 1 - distance / 30);
    // Crisp double-yip bark
    for (let i = 0; i < 2; i++) {
      const start = t + i * 0.19;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const pitch = 390 + (Math.random() - 0.5) * 60;
      osc.frequency.setValueAtTime(pitch * 1.15, start);
      osc.frequency.exponentialRampToValueAtTime(pitch * 0.52, start + 0.095);
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 920;
      flt.Q.value = 2.1;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.16 * atten, start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.11);
      osc.connect(flt);
      flt.connect(g);
      g.connect(masterGain);
      osc.start(start);
      osc.stop(start + 0.12);
    }
  }

  function playSpeedBumpThump(intensity: number) {
    if (!initialized || !ctx || !masterGain || ctx.state !== 'running' || muted) return;
    const t = ctx.currentTime;
    const strength = Math.max(0.2, Math.min(1, intensity));
    // Front + rear tire dull rubbery thump
    for (const delay of [0, 0.14]) {
      const start = t + delay;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(86, start);
      osc.frequency.exponentialRampToValueAtTime(36, start + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.22 * strength, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.1);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(start);
      osc.stop(start + 0.11);
    }
  }

  function playIceCreamChime(distance: number) {
    if (!initialized || !ctx || !masterGain || ctx.state !== 'running' || muted) return;
    if (distance > 55) return;
    const t = ctx.currentTime;
    const atten = Math.max(0.08, 1 - distance / 55);
    // Light nostalgic music-box arpeggio
    const notes = [659.25, 783.99, 1046.5, 987.77, 783.99, 659.25];
    notes.forEach((f, idx) => {
      if (!ctx || !masterGain) return;
      const start = t + idx * 0.22;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.065 * atten, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(start);
      osc.stop(start + 0.25);
    });
  }

  function playDoorToggle() {
    if (!initialized || !ctx || !masterGain || ctx.state !== 'running' || muted) return;
    const t = ctx.currentTime;
    // Crisp latch click + solid door thud
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.26, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(t);
    osc.stop(t + 0.12);
    const latch = ctx.createOscillator();
    latch.type = 'square';
    latch.frequency.setValueAtTime(520, t + 0.01);
    latch.frequency.exponentialRampToValueAtTime(220, t + 0.035);
    const lg = ctx.createGain();
    lg.gain.setValueAtTime(0.06, t + 0.01);
    lg.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    latch.connect(lg);
    lg.connect(masterGain);
    latch.start(t + 0.01);
    latch.stop(t + 0.045);
  }

  function playRewardChime() {
    if (!initialized || !ctx || !masterGain || ctx.state !== 'running' || muted) return;
    const t = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, idx) => {
      if (!ctx || !masterGain) return;
      const start = t + idx * 0.075;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.14, start + 0.018);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.34);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(start);
      osc.stop(start + 0.36);
    });
  }

  function playScanBeep() {
    if (!initialized || !ctx || !masterGain || ctx.state !== 'running' || muted) return;
    const t = ctx.currentTime;
    // Short high barcode-scanner beep
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1760, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.05, t + 0.006);
    g.gain.setValueAtTime(0.05, t + 0.075);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.115);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(t);
    osc.stop(t + 0.12);
  }

  function dispose() {
    try {
      engineOsc1?.stop();
      engineOsc2?.stop();
      sirenOsc?.stop();
      hornOsc1?.stop();
      hornOsc2?.stop();
    } catch {
      // Ignore already-stopped oscillators
    }
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
    initialized = false;
  }

  return {
    unlock,
    setMuted,
    isMuted: () => muted,
    update,
    setHorn,
    playCollision,
    playTrafficHonk,
    playRefuelComplete,
    playDogBark,
    playSpeedBumpThump,
    playIceCreamChime,
    playDoorToggle,
    playRewardChime,
    playScanBeep,
    dispose,
  };
}
