import * as THREE from 'three';

function boxBlur(src, size, r, passes) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  out.set(src);
  const w = 2 * r + 1;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < size; y++) {
      const row = y * size;
      for (let x = 0; x < size; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += out[row + ((x + k + size) % size)];
        tmp[row + x] = s / w;
      }
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += tmp[((y + k + size) % size) * size + x];
        out[y * size + x] = s / w;
      }
    }
  }
  return out;
}

/**
 * 程序生成陶土皮肤的法线/粗糙度贴图：细颗粒 + 大起伏，可平铺
 */
export function makeSkinMaps(size = 384) {
  const n = size * size;
  const seed = new Float32Array(n);
  for (let i = 0; i < n; i++) seed[i] = Math.random();

  const fine = boxBlur(seed, size, 2, 2);
  const coarse = boxBlur(seed, size, 7, 2);
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) h[i] = fine[i] * 0.62 + coarse[i] * 0.38;

  const normal = new Uint8Array(n * 4);
  const rough = new Uint8Array(n * 4);
  const strength = 3.4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const xl = (x - 1 + size) % size;
      const xr = (x + 1) % size;
      const yu = (y - 1 + size) % size;
      const yd = (y + 1) % size;
      const dx = (h[y * size + xr] - h[y * size + xl]) * strength;
      const dy = (h[yd * size + x] - h[yu * size + x]) * strength;
      const len = Math.hypot(dx, dy, 1);
      normal[i * 4] = ((-dx / len) * 0.5 + 0.5) * 255;
      normal[i * 4 + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
      normal[i * 4 + 2] = (1 / len) * 0.5 * 255 + 127;
      normal[i * 4 + 3] = 255;

      const rv = 178 + (h[i] - 0.5) * 70;
      rough[i * 4] = rv;
      rough[i * 4 + 1] = rv;
      rough[i * 4 + 2] = rv;
      rough[i * 4 + 3] = 255;
    }
  }

  const mk = (data, repeat) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const img = new ImageData(new Uint8ClampedArray(data.buffer.slice(0)), size, size);
    ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.anisotropy = 4;
    return t;
  };

  return {
    normalMap: mk(normal, 5),
    roughnessMap: mk(rough, 5),
  };
}

/**
 * 程序生成的人体肌肤底色：暖调基底 + 淡淡的血色/明暗斑驳 + 细噪点
 * 比纯色平涂更接近真实皮肤
 */
export function makeSkinAlbedo(size = 1024) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e6c4ae';
  ctx.fillRect(0, 0, size, size);

  // 柔和的血色/冷暖斑驳
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = size * (0.09 + Math.random() * 0.2);
    const warm = Math.random() > 0.45;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const col = warm ? '198,124,104' : '255,235,218';
    g.addColorStop(0, `rgba(${col},${0.006 + Math.random() * 0.013})`);
    g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // 细颗粒
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 2.4;
    d[i] += n;
    d[i + 1] += n * 0.85;
    d[i + 2] += n * 0.7;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
