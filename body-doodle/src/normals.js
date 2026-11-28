/**
 * 接缝法线焊接。
 *
 * Anny / MakeHuman 的网格按 UV 岛拆点：同一个空间位置在 UV 岛边界会有多个顶点，
 * computeVertexNormals() 只按索引聚合三角面法线，于是接缝两侧法线方向不一致，
 * 光照后皮肤上出现一条可见的「合模线」（背部正中、手腕、肩胛骨等）。
 *
 * 做法：computeVertexNormals() 之后，把所有空间位置重合的顶点法线取平均再写回，
 * 让接缝两侧共用同一个平滑法线。只在几何重算时调用，开销可忽略。
 */
export function computeSmoothNormals(geometry) {
  geometry.computeVertexNormals();
  const pos = geometry.getAttribute('position');
  const nrm = geometry.getAttribute('normal');
  if (!pos || !nrm) return;

  const count = pos.count;
  const groups = new Map();
  for (let i = 0; i < count; i++) {
    const key = Math.round(pos.getX(i) * 1e5) + ',' +
                Math.round(pos.getY(i) * 1e5) + ',' +
                Math.round(pos.getZ(i) * 1e5);
    let g = groups.get(key);
    if (!g) { g = []; groups.set(key, g); }
    g.push(i);
  }

  for (const g of groups.values()) {
    if (g.length < 2) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const i of g) {
      const x = nrm.getX(i), y = nrm.getY(i), z = nrm.getZ(i);
      // 跳过退化三角留下的 NaN，避免污染整个分组
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      sx += x; sy += y; sz += z; n++;
    }
    if (!n) continue;
    const len = Math.hypot(sx, sy, sz) || 1;
    sx /= len; sy /= len; sz /= len;
    for (const i of g) nrm.setXYZ(i, sx, sy, sz);
  }
  nrm.needsUpdate = true;
}
