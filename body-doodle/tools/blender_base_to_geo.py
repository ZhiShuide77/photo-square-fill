"""把 Castcut/Blender Studio Human Base Meshes 的 GLB 转成本项目 .geo。

GLB 本身没有 UV（Castcut 导出时被去掉），这里用 xatlas 自动展开；
身体 + 眼睛两个 primitive 合并成一个网格，保证完整头脸。

用法: python tools/blender_base_to_geo.py tools/targets/body-female.glb assets/bodies/blender-f.geo 1.568
"""
import io
import json
import math
import os
import struct
import sys

import numpy as np
import xatlas

COMP = {5120: ('b', 1), 5121: ('B', 1), 5122: ('h', 2), 5123: ('H', 2), 5125: ('I', 4), 5126: ('f', 4)}
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def read_glb(path):
    d = io.open(path, 'rb').read()
    magic, ver, length = struct.unpack('<III', d[:12])
    off = 12
    js = None
    chunk = None
    while off < length:
        clen, ctype = struct.unpack('<II', d[off:off + 8])
        off += 8
        if ctype == 0x4E4F534A:
            js = json.loads(d[off:off + clen])
        elif ctype == 0x004E4942:
            chunk = d[off:off + clen]
        off += clen
    return js, chunk


def accessor(js, chunk, idx):
    acc = js['accessors'][idx]
    bv = js['bufferViews'][acc['bufferView']]
    fmt, sz = COMP[acc['componentType']]
    n = NCOMP[acc['type']]
    base = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    stride = bv.get('byteStride') or (sz * n)
    arr = np.zeros((acc['count'], n), dtype=np.float32)
    for i in range(acc['count']):
        arr[i] = struct.unpack_from('<' + fmt * n, chunk, base + i * stride)
    return arr


def mat_mul(a, b):
    r = [0.0] * 16
    for i in range(4):
        for j in range(4):
            r[i * 4 + j] = sum(a[i * 4 + k] * b[k * 4 + j] for k in range(4))
    return r


def node_matrix(node):
    if 'matrix' in node:
        return list(node['matrix'])
    t = node.get('translation', [0, 0, 0])
    x, y, z, w = node.get('rotation', [0, 0, 0, 1])
    s = node.get('scale', [1, 1, 1])
    rm = [
        1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0,
        2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0,
        2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0,
        0, 0, 0, 1,
    ]
    sm = [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1]
    m = mat_mul(rm, sm)
    m[3], m[7], m[11] = t
    return m


def main(src, dst, height=1.568):
    js, chunk = read_glb(src)
    nodes = js.get('nodes', [])
    scene = js['scenes'][js.get('scene', 0)]
    world = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    stack = [(n, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) for n in scene['nodes']]
    while stack:
        ni, parent = stack.pop()
        nd = nodes[ni]
        m = mat_mul(parent, node_matrix(nd))
        if 'mesh' in nd:
            world = m
            break
        for c in nd.get('children', []):
            stack.append((c, m))

    verts = []
    tris = []
    vertex_count = 0
    for mi, mesh in enumerate(js['meshes']):
        for p in mesh['primitives']:
            pos = accessor(js, chunk, p['attributes']['POSITION'])
            idx = accessor(js, chunk, p['indices'])[:, 0].astype(np.uint32).reshape(-1, 3)
            off = vertex_count
            vertex_count += len(pos)
            w = np.array([
                [world[0] * x + world[4] * y + world[8] * z + world[12],
                 world[1] * x + world[5] * y + world[9] * z + world[13],
                 world[2] * x + world[6] * y + world[10] * z + world[14]]
                for x, y, z in pos
            ], dtype=np.float32)
            verts.append(w)
            tris.append(idx + off)
    verts = np.concatenate(verts, axis=0)
    tris = np.concatenate(tris, axis=0)

    y0, y1 = verts[:, 1].min(), verts[:, 1].max()
    sc = height / (y1 - y0)
    cx = (verts[:, 0].min() + verts[:, 0].max()) / 2
    cz = (verts[:, 2].min() + verts[:, 2].max()) / 2
    verts[:, 0] = (verts[:, 0] - cx) * sc
    verts[:, 1] = (verts[:, 1] - y0) * sc
    verts[:, 2] = (verts[:, 2] - cz) * sc

    print('unwrapping %d verts / %d tris ...' % (len(verts), len(tris)))
    atlas = xatlas.Atlas()
    atlas.add_mesh(verts, tris)
    co = xatlas.ChartOptions()
    # 放宽 chart 成本上限，让 UV 岛尽量少而大；岛太多会让涂鸦频繁跨缝断笔
    co.max_cost = 12.0
    co.max_iterations = 4
    po = xatlas.PackOptions()
    po.resolution = 1024
    po.padding = 2
    atlas.generate(co, po)
    vmapping, atlas_idx, atlas_uv = atlas.get_mesh(0)
    print('charts %d utilization %.1f%%' % (atlas.chart_count, atlas.utilization * 100))

    # 必须用 xatlas 的「分裂顶点」输出：UV 岛边界处同一个 3D 点会拆成多个顶点，
    # 各自带自己岛的 UV。旧做法只给每个原始顶点存一个 UV，导致跨岛三角形
    # 三个顶点的 UV 落在图集不同角落，UV 边长最大 1.34（整个图集宽），
    # 涂鸦时笔迹被拉成跨身体区域的地图状斑块 + 浅色锯齿缝。
    # xatlas 返回的 atlas_idx 索引的是新顶点数组，必须与 verts[vmapping] / atlas_uv 配套使用。
    out_pos = verts[vmapping].astype(np.float32)
    out_uv = atlas_uv.astype(np.float32)
    out_uv[~np.isfinite(out_uv)] = 0.0
    out_idx = atlas_idx.astype(np.uint32)

    with open(dst, 'wb') as fh:
        fh.write(b'BDY2')
        fh.write(struct.pack('<II', len(out_pos), out_idx.size))
        fh.write(out_pos.tobytes())
        fh.write(out_uv.tobytes())
        fh.write(out_idx.tobytes())

    print('%s -> %s  verts=%d tris=%d 高 %.2f 宽 %.2f 深 %.2f  %dKB' % (
        os.path.basename(src), dst, len(out_pos), out_idx.size // 3, height,
        verts[:, 0].max() - verts[:, 0].min(),
        verts[:, 2].max() - verts[:, 2].min(),
        round(os.path.getsize(dst) / 1024)))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], float(sys.argv[3]) if len(sys.argv) > 3 else 1.568)
