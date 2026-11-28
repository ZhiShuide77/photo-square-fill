"""Bake six skin presets onto Anny's UV atlas.

Reads assets/bodies/anny-full.geo (Three.js coordinates: X right, Y up, Z front),
builds a UV -> 3D lookup, then generates albedo/normal/roughness exactly like the
previous MakeHuman bake but with anatomy thresholds retuned for Anny.
"""
import io
import os
import struct

import numpy as np
from scipy import ndimage
from PIL import Image, ImageFilter, ImageDraw

GEO = 'assets/bodies/anny-full.geo'
OUT = 'assets/tex'
SIZE = 1024
SAMPLE = 384
GRID = 48
ENC_MIN = -1.0
ENC_SPAN = 3.0

d = io.open(GEO, 'rb').read()
nv, ni = struct.unpack('<II', d[4:12])
o = 12
pos = np.frombuffer(d, dtype='<f4', count=nv * 3, offset=o).reshape(nv, 3)
o += nv * 12
uv = np.frombuffer(d, dtype='<f4', count=nv * 2, offset=o).reshape(nv, 2)
o += nv * 8
idx = np.frombuffer(d, dtype='<u4', count=ni, offset=o).reshape(-1, 3)

buckets = [[] for _ in range(GRID * GRID)]
for t in idx:
    a, b, c = t
    u0, v0 = uv[a]
    u1, v1 = uv[b]
    u2, v2 = uv[c]
    gx0 = max(0, int(min(u0, u1, u2) * GRID))
    gx1 = min(GRID - 1, int(max(u0, u1, u2) * GRID))
    gy0 = max(0, int(min(v0, v1, v2) * GRID))
    gy1 = min(GRID - 1, int(max(v0, v1, v2) * GRID))
    for gy in range(gy0, gy1 + 1):
        for gx in range(gx0, gx1 + 1):
            buckets[gy * GRID + gx].append(t)

print('tris', len(idx), 'buckets avg', round(sum(len(x) for x in buckets) / len(buckets), 1))


def locate(u, v):
    gx = min(GRID - 1, max(0, int(u * GRID)))
    gy = min(GRID - 1, max(0, int(v * GRID)))
    for t in buckets[gy * GRID + gx]:
        a, b, c = t
        u0, v0 = uv[a]
        u1, v1 = uv[b]
        u2, v2 = uv[c]
        den = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2)
        if abs(den) < 1e-12:
            continue
        l0 = ((v1 - v2) * (u - u2) + (u2 - u1) * (v - v2)) / den
        l1 = ((v2 - v0) * (u - u2) + (u0 - u2) * (v - v2)) / den
        l2 = 1 - l0 - l1
        if l0 >= -1e-5 and l1 >= -1e-5 and l2 >= -1e-5:
            return pos[a] * l0 + pos[b] * l1 + pos[c] * l2
    return None


print('sampling UV -> 3D ...')
P = np.full((SAMPLE, SAMPLE, 3), np.nan, dtype=np.float32)
for y in range(SAMPLE):
    v = 1.0 - (y + 0.5) / SAMPLE
    for x in range(SAMPLE):
        u = (x + 0.5) / SAMPLE
        p = locate(u, v)
        if p is not None:
            P[y, x] = p
validpix = ~np.isnan(P[:, :, 0])
print('sampled coverage %.1f%%' % (100 * validpix.mean()))

# UV 岛边界像素可能因浮点误差落到三角形之外，locate() 返回 NaN。
# 若直接编码，NaN 会被 clip 成 ENC_MIN(-1)，该处 3D 坐标突变为 (-1,-1,-1)，
# 血色/褶皱随之跳变，在手腕、背部正中形成一条可见的亮色合模线。
# 用最近有效像素的 3D 坐标填满空洞，让整张图的 3D 坐标连续。
_, inds = ndimage.distance_transform_edt(~validpix, return_indices=True)
P[~validpix] = P[inds[0][~validpix], inds[1][~validpix]]

enc = np.uint8(np.clip((P - ENC_MIN) / ENC_SPAN * 255, 0, 255))
enc_img = Image.fromarray(enc, 'RGB').resize((SIZE, SIZE), Image.NEAREST)
Pf = np.asarray(enc_img, dtype=np.float32) / 255 * ENC_SPAN + ENC_MIN
cov = np.asarray(Image.fromarray((validpix * 255).astype('uint8')).resize((SIZE, SIZE), Image.NEAREST)) > 0

X, Y, Z = Pf[:, :, 0], Pf[:, :, 1], Pf[:, :, 2]
AX = np.abs(X)
UU, VV = np.meshgrid(np.arange(SIZE) / SIZE, 1 - np.arange(SIZE) / SIZE)

W = SIZE


def fbm(h, w, octaves=5, seed=0, base_div=1):
    rng = np.random.default_rng(seed)
    out = np.zeros((h, w), dtype=np.float32)
    amp, total = 1.0, 0.0
    for k in range(octaves):
        div = base_div * (2 ** k)
        n = rng.random((max(2, h // div), max(2, w // div))).astype(np.float32)
        im = Image.fromarray(np.uint8(n * 255)).resize((w, h), Image.BICUBIC)
        out += np.asarray(im, dtype=np.float32) / 255 * amp
        total += amp
        amp *= 0.5
    return out / total


n_coarse = fbm(W, W, 3, 11, base_div=8)
n_mid = fbm(W, W, 4, 23, base_div=16)
n_fine = fbm(W, W, 4, 37, base_div=32)
n_pore = fbm(W, W, 3, 53, base_div=64)


def band(a, lo, hi, soft):
    return np.clip((a - lo) / soft, 0, 1) * np.clip((hi - a) / soft, 0, 1)


def gauss(a, c, s):
    return np.exp(-((a - c) / s) ** 2)


w_hand = band(Y, 0.78, 1.10, 0.06) * np.clip((AX - 0.32) / 0.07, 0, 1)
w_arm = band(Y, 0.98, 1.32, 0.06) * np.clip((AX - 0.13) / 0.07, 0, 1) * (1 - np.clip((AX - 0.34) / 0.05, 0, 1))
w_torso = band(Y, 0.72, 1.42, 0.08) * (1 - np.clip((AX - 0.11) / 0.06, 0, 1))
w_leg = band(Y, 0.02, 0.85, 0.07) * (1 - np.clip((AX - 0.20) / 0.06, 0, 1))
w_foot = np.clip((0.10 - Y) / 0.06, 0, 1)
w_head = np.clip((Y - 1.32) / 0.08, 0, 1)

w_elbow = gauss(Y, 1.12, 0.035) * np.clip((AX - 0.24) / 0.05, 0, 1)
w_wrist = gauss(Y, 0.94, 0.028) * np.clip((AX - 0.31) / 0.05, 0, 1)
w_knee = gauss(Y, 0.45, 0.045) * (1 - np.clip((AX - 0.17) / 0.06, 0, 1))
w_ankle = gauss(Y, 0.10, 0.035) * (1 - np.clip((AX - 0.17) / 0.06, 0, 1))
w_shoulder = gauss(Y, 1.28, 0.05) * np.clip((AX - 0.08) / 0.05, 0, 1)
w_neck = gauss(Y, 1.33, 0.035)

crease = np.clip(w_elbow + w_wrist + w_knee + w_ankle, 0, 1) * 0.12

# 这些权重全部由 UV->3D 反查得到的 X/Y/Z 算出。UV 岛边界处最近邻填充会让
# 相邻像素的 3D 坐标来自不同三角，权重场出现孤立跳变，烘焙到皮肤上就是
# 手腕/背部正中的亮色合模线。对权重场做轻度模糊，让接缝连续；
# 皮肤细节仍由与 3D 无关的 n_pore 噪声承担，不受影响。
def _smooth(field, radius=2.2):
    im = Image.fromarray(np.uint8(np.clip(field, 0, 1) * 255), 'L')
    return np.asarray(im.filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255

for _name in ['w_hand', 'w_arm', 'w_torso', 'w_leg', 'w_foot', 'w_head',
              'w_elbow', 'w_wrist', 'w_knee', 'w_ankle', 'w_shoulder', 'w_neck',
              'crease']:
    globals()[_name] = _smooth(globals()[_name])

# Nails: fingertip islands have low V and the largest +Z in Anny's hand UV atlas.
nail_raw = w_hand * np.clip((Z - 0.235) / 0.035, 0, 1) * np.clip((0.23 - VV) / 0.05, 0, 1)
nail_img = Image.fromarray(np.uint8(np.clip(nail_raw * 255, 0, 255)), 'L').filter(ImageFilter.GaussianBlur(1.6))
nail = np.asarray(nail_img, dtype=np.float32) / 255

# 底色整体提亮但收敛红/绿/蓝差，避免整片皮肤呈均匀粉色；
# 红润由 blush 在关节/手/肩等局部血色区域体现，更接近真实肤色。
# 日晒黄化(sun)同步压低，避免把提亮后的皮肤重新染回黄褐。
PRESETS = {
    'ivory': dict(base=(240, 222, 214), blush=(206, 142, 128), pore=0.7, crease=0.65, oil=0.35, sun=0.04),
    'warm': dict(base=(237, 215, 205), blush=(202, 130, 114), pore=1.0, crease=0.85, oil=0.5, sun=0.08),
    'peach': dict(base=(235, 201, 189), blush=(198, 112, 100), pore=0.9, crease=0.8, oil=0.55, sun=0.12),
    'tan': dict(base=(199, 163, 142), blush=(160, 96, 78), pore=1.15, crease=0.95, oil=0.6, sun=0.25),
    'olive': dict(base=(191, 174, 150), blush=(150, 112, 88), pore=1.0, crease=0.9, oil=0.65, sun=0.22),
    'deep': dict(base=(135, 99, 85), blush=(104, 66, 54), pore=1.25, crease=1.0, oil=0.7, sun=0.16),
}


def save_png(arr, path):
    Image.fromarray(arr.astype('uint8'), 'RGB').save(path, optimize=True)


os.makedirs(OUT, exist_ok=True)
for pid, cfg in PRESETS.items():
    base = np.array(cfg['base'], dtype=np.float32)
    blush = np.array(cfg['blush'], dtype=np.float32)
    tone = np.zeros((W, W), dtype=np.float32)
    albedo = base[None, None, :] + tone[:, :, None]

    blood = np.clip(w_elbow + w_knee + w_wrist + w_hand * 0.6 + w_shoulder * 0.5, 0, 1) * 0.85
    albedo = albedo * (1 - blood[:, :, None] * 0.14) + blush[None, None, :] * (blood[:, :, None] * 0.14)

    dark = np.clip(blood * 0.1, 0, 0.12)
    albedo *= (1 - dark[:, :, None] * 0.4)

    pore = np.clip((n_pore - 0.42) * 3.2, 0, 1) * cfg['pore']
    pore *= (0.5 + 0.5 * (w_torso + w_arm + w_leg + w_hand + w_head))
    albedo *= (1 - pore[:, :, None] * 0.008)

    sun = np.clip(w_shoulder + w_arm * 0.7 + w_hand * 0.5, 0, 1) * cfg['sun']
    albedo = albedo * (1 - sun[:, :, None] * 0.07) + np.array([12, 8, 2])[None, None, :] * sun[:, :, None]

    nail_col = np.array([242, 192, 186], dtype=np.float32)
    lunula = np.clip((nail - 0.7) * 3.0, 0, 1)
    albedo = albedo * (1 - nail[:, :, None] * 0.95) + nail_col[None, None, :] * (nail[:, :, None] * 0.95)
    albedo += np.array([12, 10, 8])[None, None, :] * lunula[:, :, None]

    # 不再把未命中像素强行设回 base：上方已用最近有效像素填满 P，
    # 若这里再覆盖会让 UV 岛边界出现 base/血色的锯齿接缝（手腕/背部的亮线）。
    albedo = np.clip(albedo, 0, 255)
    save_png(albedo, os.path.join(OUT, 'skin-%s-albedo.png' % pid))

    height = (n_fine - 0.5) * 0.18 + (n_pore - 0.5) * 0.85 * cfg['pore']
    height -= crease * cfg['crease'] * 0.08
    height += nail * 0.5
    gy, gx = np.gradient(height)
    strength = 2.8
    nx, ny = -gx * strength, -gy * strength
    nz = np.ones_like(nx)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    normal = np.stack([(nx / ln * 0.5 + 0.5) * 255,
                       (ny / ln * 0.5 + 0.5) * 255,
                       (nz / ln * 0.5 + 0.5) * 255], axis=-1)
    save_png(np.clip(normal, 0, 255), os.path.join(OUT, 'skin-%s-normal.png' % pid))

    rough = 168 + pore * 6 + crease * 3
    oil = np.clip(w_torso * 0.5 + w_shoulder * 0.7, 0, 1) * cfg['oil']
    rough -= oil * 42
    rough -= nail * 70
    rough = np.clip(rough, 42, 244)
    save_png(np.stack([rough, rough, rough], axis=-1), os.path.join(OUT, 'skin-%s-rough.png' % pid))

    print('skin-%s: albedo/normal/rough OK' % pid)

print('done')
