/**
 * 运行时体型调节：在现成素体网格上做参数化形变
 * 全部在「身高归一化到 1.72」的坐标系里做，所以同一套参数对任何一具素体都成立
 */

import { computeSmoothNormals } from './normals.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

function band(y, y0, y1, soft) {
  if (y < y0 - soft || y > y1 + soft) return 0;
  if (y < y0) return smoothstep(y0 - soft, y0, y);
  if (y > y1) return 1 - smoothstep(y1, y1 + soft, y);
  return 1;
}

function gauss(d, s) {
  return Math.exp(-(d * d) / (2 * s * s));
}

export function makeMorpher(geometry) {
  const posAttr = geometry.attributes.position;
  const count = posAttr.count;
  const base = new Float32Array(posAttr.array);
  const normals = new Float32Array(count * 3);

  computeSmoothNormals(geometry);
  normals.set(geometry.attributes.normal.array);

  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    const y = base[i * 3 + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = Math.max(maxY - minY, 1e-4);
  const S = 1.72 / span;

  function apply(shape) {
    const height = 1 + 0.11 * shape.height;
    const b = shape.build;
    const m = shape.muscle;
    const s = shape.shoulder;
    const arr = posAttr.array;

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const x = base[i3];
      const y = base[i3 + 1];
      const z = base[i3 + 2];
      const yn = (y - minY) * S;

      let nx = x;
      let ny = y;
      let nz = z;

      // 体格：腰腹与胯部的粗细
      const wb = band(yn, 0.88, 1.16, 0.13);
      if (wb > 0 && b !== 0) {
        nx *= 1 + 0.09 * b * wb;
        nz *= 1 + 0.115 * b * wb;
      }
      const wh = band(yn, 0.62, 0.94, 0.14);
      if (wh > 0 && b !== 0) {
        nx *= 1 + 0.045 * b * wh;
        nz *= 1 + 0.055 * b * wh;
      }

      // 肌肉：肩背与大腿的厚度
      if (m !== 0) {
        const wmu = Math.exp(-(((yn - 1.33) / 0.16) ** 2));
        nx *= 1 + 0.065 * m * wmu;
        nz *= 1 + 0.04 * m * wmu;
        const wleg = band(yn, 0.42, 0.74, 0.14);
        nx *= 1 + 0.035 * m * wleg;
        nz *= 1 + 0.04 * m * wleg;
      }

      // 肩宽
      if (s !== 0) {
        const ws = Math.exp(-(((yn - 1.37) / 0.12) ** 2));
        nx *= 1 + 0.085 * s * ws;
      }

      // 身高：绕脚底缩放
      ny = minY + (ny - minY) * height;

      arr[i3] = nx;
      arr[i3 + 1] = ny;
      arr[i3 + 2] = nz;
    }

    posAttr.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }

  return { apply, base, normals, minY, span };
}
