"""把 GLB 转成本项目的 .geo 格式（只取第一个带 uv 的图元）

用法: python tools/glb_to_geo.py assets/src/mannequin.glb assets/bodies/mannequin.geo 1.80
"""
import io
import json
import struct
import sys
import os

COMP = {5120: ('b', 1), 5121: ('B', 1), 5122: ('h', 2), 5123: ('H', 2), 5125: ('I', 4), 5126: ('f', 4)}
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def read_glb(path):
    d = io.open(path, 'rb').read()
    magic, ver, length = struct.unpack('<III', d[:12])
    off = 12
    js = None
    bin_chunk = None
    while off < length:
        clen, ctype = struct.unpack('<II', d[off:off + 8])
        off += 8
        if ctype == 0x4E4F534A:
            js = json.loads(d[off:off + clen])
        elif ctype == 0x004E4942:
            bin_chunk = d[off:off + clen]
        off += clen
    return js, bin_chunk


def accessor(js, bin_chunk, idx):
    acc = js['accessors'][idx]
    bv = js['bufferViews'][acc['bufferView']]
    fmt, sz = COMP[acc['componentType']]
    n = NCOMP[acc['type']]
    base = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
    stride = bv.get('byteStride') or (sz * n)
    out = []
    for i in range(acc['count']):
        o = base + i * stride
        out.append(struct.unpack_from('<' + fmt * n, bin_chunk, o))
    return out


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
    r = node.get('rotation', [0, 0, 0, 1])
    s = node.get('scale', [1, 1, 1])
    x, y, z, w = r
    rm = [
        1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0,
        2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0,
        2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0,
        0, 0, 0, 1,
    ]
    sm = [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1]
    m = mat_mul(rm, sm)
    m[3], m[7], m[11] = t[0], t[1], t[2]
    return m


def main(src, dst, height=1.72, rot_y=0.0):
    js, bin_chunk = read_glb(src)
    # 找带 uv 的图元
    prim = None
    for m in js['meshes']:
        for p in m['primitives']:
            if 'TEXCOORD_0' in p['attributes']:
                prim = p
                break
        if prim:
            break
    pos = accessor(js, bin_chunk, prim['attributes']['POSITION'])
    uv = accessor(js, bin_chunk, prim['attributes']['TEXCOORD_0'])
    if 'indices' in prim:
        idx = [v[0] for v in accessor(js, bin_chunk, prim['indices'])]
    else:
        idx = list(range(len(pos)))

    # 节点世界矩阵
    world = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    nodes = js.get('nodes', [])
    scene = js['scenes'][js.get('scene', 0)]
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

    cos_r, sin_r = (1.0, 0.0)
    import math
    cos_r, sin_r = math.cos(rot_y), math.sin(rot_y)

    pts = []
    for p in pos:
        x, y, z = p
        wx = world[0] * x + world[4] * y + world[8] * z + world[12]
        wy = world[1] * x + world[5] * y + world[9] * z + world[13]
        wz = world[2] * x + world[6] * y + world[10] * z + world[14]
        pts.append([wx * cos_r + wz * sin_r, wy, -wx * sin_r + wz * cos_r])

    ys = [p[1] for p in pts]
    xs = [p[0] for p in pts]
    zs = [p[2] for p in pts]
    y0, y1 = min(ys), max(ys)
    sc = height / (y1 - y0)
    cx = (min(xs) + max(xs)) / 2
    cz = (min(zs) + max(zs)) / 2

    out_pos = []
    out_uv = []
    for p, t in zip(pts, uv):
        out_pos.extend(((p[0] - cx) * sc, (p[1] - y0) * sc, (p[2] - cz) * sc))
        out_uv.extend((t[0], 1.0 - t[1]))   # glTF 的 uv 原点在左上，翻过来

    with open(dst, 'wb') as fh:
        fh.write(b'BDY2')
        fh.write(struct.pack('<II', len(pts), len(idx)))
        fh.write(struct.pack('<%df' % len(out_pos), *out_pos))
        fh.write(struct.pack('<%df' % len(out_uv), *out_uv))
        fh.write(struct.pack('<%dI' % len(idx), *idx))

    print('%s -> %s  verts=%d tris=%d 高 %.2f 宽 %.2f 深 %.2f  %dKB' % (
        os.path.basename(src), dst, len(pts), len(idx) // 3, height,
        (max(xs) - min(xs)) * sc, (max(zs) - min(zs)) * sc,
        round(os.path.getsize(dst) / 1024)))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2],
         float(sys.argv[3]) if len(sys.argv) > 3 else 1.72,
         float(sys.argv[4]) if len(sys.argv) > 4 else 0.0)
