import * as THREE from 'three';

export function createSignTexture(
  drawFn: (ctx: CanvasRenderingContext2D, size: number) => void,
  maxAnisotropy = 4,
): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    drawFn(ctx, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createRectSignTexture(
  aspectW: number,
  aspectH: number,
  drawFn: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  maxAnisotropy = 4,
): THREE.CanvasTexture {
  const safeW = Math.max(0.1, Math.abs(aspectW));
  const safeH = Math.max(0.1, Math.abs(aspectH));
  const maxDim = 512;
  const minDim = 96;
  let w: number;
  let h: number;
  if (safeW >= safeH) {
    w = maxDim;
    h = Math.max(minDim, Math.round((maxDim * safeH) / safeW));
  } else {
    h = maxDim;
    w = Math.max(minDim, Math.round((maxDim * safeW) / safeH));
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx) {
    drawFn(ctx, w, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export interface SignTextureSet {
  stopSignTex: THREE.CanvasTexture;
  speedLimitTex: THREE.CanvasTexture;
  pedCrossTex: THREE.CanvasTexture;
  pedWalkTex: THREE.CanvasTexture;
  pedDontWalkTex: THREE.CanvasTexture;
  pedOffTex: THREE.CanvasTexture;
  dispose: () => void;
}

export function createSignTextures(maxAnisotropy: number): SignTextureSet {
  const stopSignTex = createSignTexture((ctx, s) => {
    const cx = s / 2;
    const cy = s / 2;
    ctx.clearRect(0, 0, s, s);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 0, s, s);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-Math.PI / 8);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 14;
    ctx.beginPath();
    const r = s * 0.44;
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4 + Math.PI / 8;
      const px = Math.cos(ang) * r;
      const py = Math.sin(ang) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 74px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STOP', 0, 4);
    ctx.restore();
  }, maxAnisotropy);

  const speedLimitTex = createSignTexture((ctx, s) => {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 14;
    ctx.strokeRect(14, 14, s - 28, s - 28);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 36px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SPEED', s / 2, 58);
    ctx.fillText('LIMIT', s / 2, 100);
    ctx.font = 'bold 96px sans-serif';
    ctx.fillText('25', s / 2, 182);
  }, maxAnisotropy);

  const pedCrossTex = createSignTexture((ctx, s) => {
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 12;
    ctx.strokeRect(16, 16, s - 32, s - 32);
    ctx.save();
    ctx.translate(s / 2, s / 2);
    ctx.rotate(-Math.PI / 4);
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(0, -44, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-7, -28, 14, 34);
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(-2, 4);
    ctx.lineTo(-22, 42);
    ctx.moveTo(2, 4);
    ctx.lineTo(22, 42);
    ctx.moveTo(-4, -22);
    ctx.lineTo(20, -4);
    ctx.moveTo(4, -22);
    ctx.lineTo(-20, -4);
    ctx.stroke();
    ctx.restore();
  }, maxAnisotropy);

  const pedWalkTex = createSignTexture((ctx, s) => {
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, s - 16, s - 16);
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#f8fafc';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Head
    ctx.beginPath();
    ctx.arc(s * 0.54, s * 0.24, 22, 0, Math.PI * 2);
    ctx.fill();
    // Torso (slight forward stride lean)
    ctx.lineWidth = 28;
    ctx.beginPath();
    ctx.moveTo(s * 0.52, s * 0.36);
    ctx.lineTo(s * 0.46, s * 0.6);
    ctx.stroke();
    // Arms swinging
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(s * 0.5, s * 0.41);
    ctx.lineTo(s * 0.32, s * 0.54);
    ctx.moveTo(s * 0.5, s * 0.41);
    ctx.lineTo(s * 0.72, s * 0.49);
    ctx.stroke();
    // Striding legs
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(s * 0.46, s * 0.6);
    ctx.lineTo(s * 0.29, s * 0.85);
    ctx.moveTo(s * 0.46, s * 0.6);
    ctx.lineTo(s * 0.67, s * 0.85);
    ctx.stroke();
  }, maxAnisotropy);

  const pedDontWalkTex = createSignTexture((ctx, s) => {
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, s - 16, s - 16);
    ctx.fillStyle = '#ff4d1a';
    ctx.strokeStyle = '#ff4d1a';
    ctx.lineCap = 'round';
    // Palm
    ctx.beginPath();
    ctx.roundRect(s * 0.32, s * 0.44, s * 0.36, s * 0.34, 24);
    ctx.fill();
    // Fingers + thumb
    ctx.lineWidth = 20;
    const fingerXs = [0.35, 0.45, 0.55, 0.65];
    const fingerTops = [0.22, 0.16, 0.18, 0.26];
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(s * fingerXs[i], s * 0.48);
      ctx.lineTo(s * fingerXs[i], s * fingerTops[i]);
      ctx.stroke();
    }
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(s * 0.34, s * 0.64);
    ctx.lineTo(s * 0.2, s * 0.48);
    ctx.stroke();
  }, maxAnisotropy);

  const pedOffTex = createSignTexture((ctx, s) => {
    ctx.fillStyle = '#0b101b';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, s - 16, s - 16);
  }, maxAnisotropy);

  return {
    stopSignTex,
    speedLimitTex,
    pedCrossTex,
    pedWalkTex,
    pedDontWalkTex,
    pedOffTex,
    dispose: () => {
      stopSignTex.dispose();
      speedLimitTex.dispose();
      pedCrossTex.dispose();
      pedWalkTex.dispose();
      pedDontWalkTex.dispose();
      pedOffTex.dispose();
    },
  };
}
