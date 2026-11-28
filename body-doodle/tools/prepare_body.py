"""把 MakeHuman base.obj 预处理成高模 + 多体型

流程
1. 解析 OBJ（按 group 分组）
2. 每个体型：在原始网格上做参数化形变（横截面缩放 / 局部膨胀 / 局部推移），
   本质和 MakeHuman 的滑块一样，都是顶点偏移
3. 一层 Loop 细分（三角形 1 分 4）
4. 归一到各自的目标身高、脚底 y=0
5. 基础网格输出完整几何；每个体型只输出相对基础网格的顶点位移（int16 量化）

body.geo : 'BDY2' | u32 nVerts | u32 nIdx | f32[n*3] pos | f32[n*2] uv | u32[nIdx] idx
eyes.geo : 同 body.geo
variants/<id>.bin : 'VAR1' | u32 nBody | u32 nEyes | f32 scale | int16[nBody*3] | int16[nEyes*3]
"""
import io
import math
import struct
import os

SRC = 'assets/base.obj'
GROUPS = ('body', 'helper-l-eye', 'helper-r-eye')
BASE_HEIGHT = 1.72
QSCALE = 1.0 / 20000.0

V = []
VT = []
by_group = {}
cur = None

for line in io.open(SRC, encoding='utf-8', errors='ignore'):
    if line.startswith('v '):
        p = line.split()
        V.append([float(p[1]), float(p[2]), float(p[3])])
    elif line.startswith('vt '):
        p = line.split()
        VT.append((float(p[1]), float(p[2])))
    elif line.startswith('g '):
        cur = line.split(None, 1)[1].strip()
    elif line.startswith('f ') and cur in GROUPS:
        poly = []
        for tok in line.split()[1:]:
            parts = tok.split('/')
            vi = int(parts[0])
            ti = int(parts[1]) if len(parts) > 1 and parts[1] else 0
            poly.append((vi - 1 if vi > 0 else len(V) + vi,
                         ti - 1 if ti > 0 else len(VT) + ti))
        bucket = by_group.setdefault(cur, [])
        for i in range(1, len(poly) - 1):
            bucket.append((poly[0], poly[i], poly[i + 1]))

BODY_FACES = by_group['body']
EYE_FACES = by_group.get('helper-l-eye', []) + by_group.get('helper-r-eye', [])


# ---------------- 工具 ----------------
def subdivide(Vs, fs):
    edge = {}
    for fi, f in enumerate(fs):
        for k in range(3):
            a, b, o = f[k][0], f[(k + 1) % 3][0], f[(k + 2) % 3][0]
            edge.setdefault((a, b) if a < b else (b, a), []).append((fi, o))

    neigh = {}
    boundary = set()
    for key, lst in edge.items():
        a, b = key
        neigh.setdefault(a, set()).add(b)
        neigh.setdefault(b, set()).add(a)
        if len(lst) == 1:
            boundary.add(key)

    pos = [list(p) for p in Vs]
    for vtx, ns in neigh.items():
        if len(ns) < 2:
            continue
        bn = [u for u in ns if ((vtx, u) if vtx < u else (u, vtx)) in boundary]
        if len(bn) == 2:
            pos[vtx] = [0.75 * Vs[vtx][i] + 0.125 * (Vs[bn[0]][i] + Vs[bn[1]][i]) for i in range(3)]
        else:
            n = len(ns)
            beta = (5.0 / 8.0 - (3.0 / 8.0 + 0.25 * math.cos(2 * math.pi / n)) ** 2) / n
            s = [sum(Vs[u][i] for u in ns) for i in range(3)]
            pos[vtx] = [(1 - n * beta) * Vs[vtx][i] + beta * s[i] for i in range(3)]

    edge_idx = {}
    for key, lst in edge.items():
        a, b = key
        if len(lst) >= 2:
            o1, o2 = Vs[lst[0][1]], Vs[lst[1][1]]
            p = [(3 * (Vs[a][i] + Vs[b][i]) + o1[i] + o2[i]) / 8.0 for i in range(3)]
        else:
            p = [(Vs[a][i] + Vs[b][i]) / 2.0 for i in range(3)]
        edge_idx[key] = len(pos)
        pos.append(p)

    def mid(p, q):
        return ((p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0)

    out = []
    for f in fs:
        a, b, c = f[0][0], f[1][0], f[2][0]
        ua, ub, uc = f[0][1], f[1][1], f[2][1]
        tA = VT[ua] if ua >= 0 else (0.0, 0.0)
        tB = VT[ub] if ub >= 0 else (0.0, 0.0)
        tC = VT[uc] if uc >= 0 else (0.0, 0.0)
        mab = edge_idx[(a, b) if a < b else (b, a)]
        mbc = edge_idx[(b, c) if b < c else (c, b)]
        mca = edge_idx[(c, a) if c < a else (a, c)]
        ab, bc, ca = mid(tA, tB), mid(tB, tC), mid(tC, tA)
        out.append(((a, tA), (mab, ab), (mca, ca)))
        out.append(((mab, ab), (b, tB), (mbc, bc)))
        out.append(((mca, ca), (mbc, bc), (c, tC)))
        out.append(((mab, ab), (mbc, bc), (mca, ca)))
    return pos, out


def write_geo(path, pos, fs, y0, scale):
    key2idx = {}
    pos_out = []
    uv_out = []
    idx_out = []
    vmap = []
    for f in fs:
        for vi, uv in f:
            u, v = round(uv[0], 5), round(uv[1], 5)
            k = (vi, u, v)
            j = key2idx.get(k)
            if j is None:
                j = len(pos_out) // 3
                key2idx[k] = j
                x, y, z = pos[vi]
                pos_out.extend((x * scale, (y - y0) * scale, z * scale))
                uv_out.extend((u, v))
                vmap.append(vi)
            idx_out.append(j)
    nv = len(pos_out) // 3
    with open(path, 'wb') as fh:
        fh.write(b'BDY2')
        fh.write(struct.pack('<II', nv, len(idx_out)))
        fh.write(struct.pack('<%df' % len(pos_out), *pos_out))
        fh.write(struct.pack('<%df' % len(uv_out), *uv_out))
        fh.write(struct.pack('<%dI' % len(idx_out), *idx_out))
    print('%s: verts=%d tris=%d %dKB' % (path, nv, len(idx_out) // 3,
                                         round(os.path.getsize(path) / 1024)))
    return vmap


# ---------------- 形变工具 ----------------
def vertex_normals(Vs, fs):
    N = [[0.0, 0.0, 0.0] for _ in Vs]
    for f in fs:
        a, b, c = Vs[f[0][0]], Vs[f[1][0]], Vs[f[2][0]]
        ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
        nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
        for x in f:
            N[x[0]][0] += nx
            N[x[0]][1] += ny
            N[x[0]][2] += nz
    for n in N:
        l = math.sqrt(n[0] ** 2 + n[1] ** 2 + n[2] ** 2) or 1.0
        n[0] /= l
        n[1] /= l
        n[2] /= l
    return N


BASE_NORMALS = vertex_normals(V, BODY_FACES)


def smoothstep(e0, e1, x):
    if e0 == e1:
        return 0.0 if x < e0 else 1.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def band(y, y0, y1, soft):
    """在 [y0,y1] 内权重 1，两侧 soft 范围内平滑降到 0"""
    if y < y0 - soft or y > y1 + soft:
        return 0.0
    if y < y0:
        return smoothstep(y0 - soft, y0, y)
    if y > y1:
        return 1.0 - smoothstep(y1, y1 + soft, y)
    return 1.0


_ys = [V[c[0]][1] for f in BODY_FACES for c in f]
Y_MIN, Y_MAX = min(_ys), max(_ys)
K = 1.72 / (Y_MAX - Y_MIN)   # 归一化：1 米 = 1/K 个原始单位
k = 1.0 / K


def _ny(y):
    return (y - Y_MIN) * K


def morph(ops):
    """ops 里的坐标用「归一化世界坐标」(身高 1.72, 脚底 0)，内部先换算回原始尺度"""
    out = [list(p) for p in V]
    for op in ops:
        kind = op[0]
        if kind == 'section':
            _, y0, y1, soft, sx, sz = op
            for i, p in enumerate(out):
                w = band(_ny(p[1]), y0, y1, soft)
                if w <= 0:
                    continue
                out[i][0] = p[0] * (1 + (sx - 1) * w)
                out[i][2] = p[2] * (1 + (sz - 1) * w)
        elif kind == 'bell':
            _, yc, sigma, sx, sz = op
            for i, p in enumerate(out):
                y = _ny(p[1])
                w = math.exp(-((y - yc) / sigma) ** 2)
                if w < 0.02:
                    continue
                out[i][0] = p[0] * (1 + (sx - 1) * w)
                out[i][2] = p[2] * (1 + (sz - 1) * w)
        elif kind == 'grad':
            _, y0, y1, y2, soft, sx, sz = op
            for i, p in enumerate(out):
                y = _ny(p[1])
                w = smoothstep(y0, y1, y) * (1.0 - smoothstep(y2, y2 + soft, y))
                if w <= 0:
                    continue
                out[i][0] = p[0] * (1 + (sx - 1) * w)
                out[i][2] = p[2] * (1 + (sz - 1) * w)
        elif kind == 'inflate':
            _, c, rx, ry, rz, amount = op
            cx, cy, cz = c[0] * k, (c[1] / K + Y_MIN), c[2] * k
            for i, p in enumerate(out):
                dx = (p[0] - cx) / (rx * k)
                dy = (p[1] - cy) / (ry * k)
                dz = (p[2] - cz) / (rz * k)
                d2 = dx * dx + dy * dy + dz * dz
                if d2 >= 1:
                    continue
                w = math.exp(-4.2 * d2)
                n = BASE_NORMALS[i]
                out[i][0] += n[0] * amount * w * k
                out[i][1] += n[1] * amount * w * k
                out[i][2] += n[2] * amount * w * k
        elif kind == 'push':
            _, c, rx, ry, rz, d = op
            cx, cy, cz = c[0] * k, (c[1] / K + Y_MIN), c[2] * k
            for i, p in enumerate(out):
                dx = (p[0] - cx) / (rx * k)
                dy = (p[1] - cy) / (ry * k)
                dz = (p[2] - cz) / (rz * k)
                d2 = dx * dx + dy * dy + dz * dz
                if d2 >= 1:
                    continue
                w = math.exp(-4.2 * d2)
                out[i][0] += d[0] * w * k
                out[i][1] += d[1] * w * k
                out[i][2] += d[2] * w * k
    return out


# ---------------- 体型预设 ----------------
# 坐标：x 右、y 上（脚底 0、头顶 1.72）、z 前
PRESETS = [
    ('female', '标准女体', 1.68, [
        ('section', 0.86, 1.00, 0.05, 1.04, 1.03),
        ('section', 1.02, 1.16, 0.05, 0.98, 0.98),
    ]),
    ('female-curvy', '丰腴女体', 1.66, [
        ('section', 0.80, 1.00, 0.06, 1.11, 1.06),
        ('section', 1.00, 1.14, 0.05, 0.99, 0.99),
        ('inflate', (0.060, 1.275, 0.095), 0.10, 0.10, 0.09, 0.012),
        ('inflate', (-0.060, 1.275, 0.095), 0.10, 0.10, 0.09, 0.012),
        ('inflate', (0.085, 0.72, 0.03), 0.13, 0.24, 0.13, 0.010),
        ('inflate', (-0.085, 0.72, 0.03), 0.13, 0.24, 0.13, 0.010),
        ('inflate', (0.0, 1.02, 0.085), 0.15, 0.13, 0.11, 0.007),
    ]),
    ('female-athletic', '健美女体', 1.70, [
        ('section', 0.90, 1.16, 0.05, 0.95, 0.95),
        ('grad', 1.00, 1.34, 1.44, 0.05, 1.10, 1.02),
        ('inflate', (0.155, 1.35, 0.005), 0.11, 0.11, 0.11, 0.007),
        ('inflate', (-0.155, 1.35, 0.005), 0.11, 0.11, 0.11, 0.007),
        ('inflate', (0.0, 1.11, 0.115), 0.09, 0.10, 0.07, 0.005),
        ('inflate', (0.082, 0.66, 0.02), 0.10, 0.20, 0.10, 0.006),
        ('inflate', (-0.082, 0.66, 0.02), 0.10, 0.20, 0.10, 0.006),
    ]),
    ('male', '标准男体', 1.78, [
        ('section', 0.0, 1.80, 0.001, 1.055, 1.02),
        ('section', 0.78, 0.98, 0.06, 0.88, 0.94),
        ('section', 0.98, 1.14, 0.05, 0.95, 0.97),
        ('section', 1.42, 1.54, 0.04, 1.12, 1.12),
        ('inflate', (0.052, 1.545, 0.03), 0.06, 0.06, 0.06, 0.006),
        ('inflate', (-0.052, 1.545, 0.03), 0.06, 0.06, 0.06, 0.006),
        ('push', (0.060, 1.285, 0.10), 0.09, 0.09, 0.08, (0, 0, -0.018)),
        ('push', (-0.060, 1.285, 0.10), 0.09, 0.09, 0.08, (0, 0, -0.018)),
        ('push', (0.0, 1.505, 0.075), 0.075, 0.065, 0.075, (0, -0.005, 0.004)),
    ]),
    ('male-muscular', '健硕男体', 1.80, [
        ('section', 0.0, 1.80, 0.001, 1.075, 1.03),
        ('section', 0.78, 0.98, 0.06, 0.87, 0.93),
        ('section', 0.98, 1.14, 0.05, 0.94, 0.96),
        ('section', 1.42, 1.54, 0.04, 1.14, 1.14),
        ('inflate', (0.052, 1.545, 0.03), 0.06, 0.06, 0.06, 0.007),
        ('inflate', (-0.052, 1.545, 0.03), 0.06, 0.06, 0.06, 0.007),
        ('push', (0.060, 1.285, 0.10), 0.09, 0.09, 0.08, (0, 0, -0.020)),
        ('push', (-0.060, 1.285, 0.10), 0.09, 0.09, 0.08, (0, 0, -0.020)),
        ('push', (0.0, 1.505, 0.075), 0.075, 0.065, 0.075, (0, -0.005, 0.004)),
        ('inflate', (0.0, 1.24, 0.06), 0.32, 0.24, 0.22, 0.007),
        ('inflate', (0.0, 0.66, 0.02), 0.32, 0.36, 0.26, 0.006),
    ]),
    ('male-strong', '壮硕男体', 1.76, [
        ('section', 0.0, 1.80, 0.001, 1.09, 1.06),
        ('section', 0.78, 0.98, 0.06, 0.94, 1.0),
        ('section', 0.98, 1.14, 0.05, 1.0, 1.03),
        ('section', 1.42, 1.54, 0.04, 1.15, 1.15),
        ('inflate', (0.052, 1.545, 0.03), 0.06, 0.06, 0.06, 0.007),
        ('inflate', (-0.052, 1.545, 0.03), 0.06, 0.06, 0.06, 0.007),
        ('push', (0.060, 1.285, 0.10), 0.09, 0.09, 0.08, (0, 0, -0.020)),
        ('push', (-0.060, 1.285, 0.10), 0.09, 0.09, 0.08, (0, 0, -0.020)),
        ('push', (0.0, 1.505, 0.075), 0.075, 0.065, 0.075, (0, -0.005, 0.004)),
        ('inflate', (0.0, 1.03, 0.10), 0.20, 0.16, 0.14, 0.014),
        ('inflate', (0.0, 1.26, 0.06), 0.30, 0.20, 0.20, 0.008),
    ]),
    ('lean', '精瘦体型', 1.80, [
        ('section', 0.0, 1.80, 0.001, 0.95, 0.95),
        ('bell', 1.345, 0.10, 1.10, 1.02),
        ('section', 0.98, 1.14, 0.05, 0.95, 0.96),
        ('section', 0.78, 0.98, 0.06, 0.93, 0.95),
        ('inflate', (0.15, 1.34, 0.005), 0.10, 0.10, 0.10, 0.005),
        ('inflate', (-0.15, 1.34, 0.005), 0.10, 0.10, 0.10, 0.005),
        ('inflate', (0.0, 1.10, 0.11), 0.09, 0.11, 0.06, 0.004),
    ]),
]


def normalize(Vs, fs):
    ys = [Vs[c[0]][1] for f in fs for c in f]
    y0, y1 = min(ys), max(ys)
    return y0, y1


# ---------------- 基础网格 ----------------
base_pos, base_faces = subdivide(V, BODY_FACES)
by0, by1 = normalize(base_pos, base_faces)
bscale = BASE_HEIGHT / (by1 - by0)
print('base 细分 %d 面, scale %.5f' % (len(base_faces), bscale))
body_vmap = write_geo('assets/body.geo', base_pos, base_faces, by0, bscale)

eye_pos, eye_faces_raw = subdivide(V, EYE_FACES)


def reproject_eyes(faces, pos):
    sides = {-1: [], 1: []}
    for f in faces:
        cx = sum(pos[c[0]][0] for c in f) / 3.0
        sides[1 if cx > 0 else -1].append(f)
    info = {}
    for k, fs in sides.items():
        vs = [pos[c[0]] for f in fs for c in f]
        cx = sum(v[0] for v in vs) / len(vs)
        cy = sum(v[1] for v in vs) / len(vs)
        cz = sum(v[2] for v in vs) / len(vs)
        r = sum(((v[0] - cx) ** 2 + (v[1] - cy) ** 2 + (v[2] - cz) ** 2) ** 0.5 for v in vs) / len(vs)
        info[k] = (cx, cy, max(r, 1e-4))
    out = []
    for k, fs in sides.items():
        cx, cy, r = info[k]
        span = 2.0 * r * 1.24
        for f in fs:
            out.append(tuple((vi, (0.5 + (pos[vi][0] - cx) / span, 0.5 + (pos[vi][1] - cy) / span))
                             for vi, _ in f))
    return out


eye_faces = reproject_eyes(eye_faces_raw, eye_pos)
eye_vmap = write_geo('assets/eyes.geo', eye_pos, eye_faces, by0, bscale)

# ---------------- 体型位移 ----------------
os.makedirs('assets/variants', exist_ok=True)
for pid, label, target_h, ops in PRESETS:
    M = morph(ops)
    pos_m, faces_m = subdivide(M, BODY_FACES)
    y0, y1 = normalize(pos_m, faces_m)
    sc = target_h / (y1 - y0)
    eye_m, _ = subdivide(M, EYE_FACES)

    dl = []
    for vi in body_vmap:
        bx = base_pos[vi][0] * bscale
        by = (base_pos[vi][1] - by0) * bscale
        bz = base_pos[vi][2] * bscale
        px = pos_m[vi][0] * sc
        py = (pos_m[vi][1] - y0) * sc
        pz = pos_m[vi][2] * sc
        dl.extend((px - bx, py - by, pz - bz))
    de = []
    for vi in eye_vmap:
        bx = eye_pos[vi][0] * bscale
        by = (eye_pos[vi][1] - by0) * bscale
        bz = eye_pos[vi][2] * bscale
        px = eye_m[vi][0] * sc
        py = (eye_m[vi][1] - y0) * sc
        pz = eye_m[vi][2] * sc
        de.extend((px - bx, py - by, pz - bz))

    qb = [max(-32767, min(32767, int(round(v / QSCALE)))) for v in dl]
    qe = [max(-32767, min(32767, int(round(v / QSCALE)))) for v in de]
    path = 'assets/variants/%s.bin' % pid
    with open(path, 'wb') as fh:
        fh.write(b'VAR1')
        fh.write(struct.pack('<IIf', len(body_vmap), len(eye_vmap), QSCALE))
        fh.write(struct.pack('<%dh' % len(qb), *qb))
        fh.write(struct.pack('<%dh' % len(qe), *qe))
    mx = max(abs(v) for v in dl)
    print('%-16s %-6s 身高 %.2f  位移最大 %.3f m  %dKB' % (pid, label, target_h, mx,
                                                          round(os.path.getsize(path) / 1024)))

# ---------- 无头版本（拟真肌肤载体） ----------
# MakeHuman 原始坐标里颈部在 y≈5.9，头部从 y≈6.0 往上
HEAD_CUT = 6.0
headless = [f for f in BODY_FACES if sum(V[c[0]][1] for c in f) / 3.0 < HEAD_CUT]

# 找颈部切口边界，把一圈顶点压平并加盖面
from collections import defaultdict
edge_faces = defaultdict(list)
for f in headless:
    for k in range(3):
        a, b = f[k][0], f[(k + 1) % 3][0]
        edge_faces[(min(a, b), max(a, b))].append(f)
rim = set()
for (a, b), fs in edge_faces.items():
    if len(fs) == 1 and V[a][1] > 5.55 and V[b][1] > 5.55:
        rim.add(a)
        rim.add(b)

VH = [list(p) for p in V]
if rim:
    flat_y = min(VH[v][1] for v in rim)
    cx = sum(VH[v][0] for v in rim) / len(rim)
    cz = sum(VH[v][2] for v in rim) / len(rim)
    for v in rim:
        VH[v][1] = flat_y
    center = len(VH)
    VH.append([cx, flat_y, cz])

    # ---- UV 分区：身体压到左下 [0,0.74]²，封盖单独占右上 [0.79,0.97]² ----
    # 原来封盖投影到 (0.5,0.5)，正好压在身体图集的胯部上，
    # 结果在颈部切口涂鸦会画到胯部（"穿透"）。两块 UV 必须彻底分开。
    BODY_UV_K = 0.74
    VT_ORIG = VT
    VT = [(u * BODY_UV_K, v * BODY_UV_K) for (u, v) in VT]

    rx = max(abs(VH[v][0] - cx) for v in rim) or 1.0
    rz = max(abs(VH[v][2] - cz) for v in rim) or 1.0
    def uv_idx(p):
        u = 0.89 + ((p[0] - cx) / (2 * rx)) * 0.10
        v = 0.89 + ((p[2] - cz) / (2 * rz)) * 0.10
        VT.append((max(0.84, min(0.94, u)), max(0.84, min(0.94, v))))
        return len(VT) - 1

    rim_order = sorted(rim, key=lambda v: math.atan2(VH[v][2] - cz, VH[v][0] - cx))
    for i in range(len(rim_order)):
        a = rim_order[i]
        b = rim_order[(i + 1) % len(rim_order)]
        # 法线朝上：叉积的 y 分量 = (bz-az)*(cx-ax) - (bx-ax)*(cz-az)
        up = ((VH[b][2] - VH[a][2]) * (cx - VH[a][0])
              - (VH[b][0] - VH[a][0]) * (cz - VH[a][2]))
        corners = [(a, uv_idx(VH[a])), (b, uv_idx(VH[b])), (center, uv_idx(VH[center]))]
        if up < 0:
            corners = [corners[1], corners[0], corners[2]]
        headless.append(tuple(corners))

hp, hf = subdivide(VH, headless)
# 细分后把切口附近的所有顶点压到同一水平面，消除边缘毛刺
for _p in hp:
    if _p[1] > flat_y - 0.14:   # 原始单位：切口往下约 1.4cm 都压平
        _p[1] = flat_y
write_geo('assets/bodies/nude.geo', hp, hf, by0, bscale)
print('headless faces=%d rim=%d' % (len(headless), len(rim)))
