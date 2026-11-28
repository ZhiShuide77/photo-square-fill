"""把身体 UV 图集逐像素反查回 3D 表面，烘焙高细节皮肤贴图。

输出 assets/tex/skin-<id>-{albedo,normal,rough}.png
每套皮肤 = 一组参数（肤色、血色、毛孔强度、褶皱强度、油光、晒痕…）
所有细节都在 UV 图集空间按部位生成：
  - 毛孔：按部位不同密度，多尺度噪声 + 局部法线
  - 关节褶皱：肘/膝/指关节/腕，沿关节轴方向的正弦细纹
  - 指甲：手指末端画真实指甲形状（半月 + 甲面高光）
  - 肤色不均：大面积柔和斑驳 + 关节/边缘暗沉 + 皮下血管
  - 粗糙度：T 区/背部偏油，关节/脚跟偏干
"""
import struct
import io
import math
import os
import sys

import numpy as np
from PIL import Image, ImageFilter, ImageDraw

GEO = 'assets/bodies/nude.geo'
OUT = 'assets/tex'
SIZE = 1024

# ---------- 读几何 ----------
d = io.open(GEO, 'rb').read()
nv, ni = struct.unpack('<II', d[4:12])
o = 12
pos = np.frombuffer(d, dtype='<f4', count=nv * 3, offset=o).reshape(nv, 3)
o += nv * 12
uv = np.frombuffer(d, dtype='<f4', count=nv * 2, offset=o).reshape(nv, 2)
o += nv * 8
idx = np.frombuffer(d, dtype='<u4', count=ni, offset=o).reshape(-1, 3)

# 身体 UV 被压缩到左下 0..0.74；封盖在右上 0.84..0.94
BODY_K = 0.74

# ---------- UV -> 3D 反查表 ----------
# 把每个三角形栅格化到 UV 网格，存重心坐标插值所需的三个顶点下标。
# 只处理身体面（uv<0.74），封盖单独填肤色。
W = SIZE
tri_u = uv[idx, 0]
tri_v = uv[idx, 1]
valid = (tri_u.max(axis=1) < BODY_K + 1e-4) & (tri_v.max(axis=1) < BODY_K + 1e-4)
tris = idx[valid]

# 用重心坐标反查：建立"每个 texel 落在哪个三角形"的查找表，用扫描线填充
# 为速度，把三角形按外接框分桶到 32x32 的 UV 网格
GRID = 32
buckets = [[] for _ in range(GRID * GRID)]
for t in tris:
    a, b, c = t
    u0, v0 = uv[a]
    u1, v1 = uv[b]
    u2, v2 = uv[c]
    ua0, ua1 = min(u0, u1, u2), max(u0, u1, u2)
    va0, va1 = min(v0, v1, v2), max(v0, v1, v2)
    gx0 = max(0, int(ua0 * W / GRID))
    gx1 = min(GRID - 1, int(ua1 * W / GRID))
    gy0 = max(0, int(va0 * W / GRID))
    gy1 = min(GRID - 1, int(va1 * W / GRID))
    for gy in range(gy0, gy1 + 1):
        for gx in range(gx0, gx1 + 1):
            buckets[gy * GRID + gx].append(t)

print('tris', len(tris), 'buckets avg', round(sum(len(x) for x in buckets) / len(buckets), 1))


def locate(u, v):
    """返回 (3D坐标, 法线y近似, 部位)"""
    gx = min(GRID - 1, max(0, int(u * GRID)))
    gy = min(GRID - 1, max(0, int(v * GRID)))
    cand = buckets[gy * GRID + gx]
    for t in cand:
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
            p = pos[a] * l0 + pos[b] * l1 + pos[c] * l2
            return p
    return None


# ---------- 采样到网格 ----------
print('sampling UV -> 3D ...')
S = 256  # 低分辨率求 3D 场，再放大到 1024 做细节
P = np.full((S, S, 3), np.nan, dtype=np.float32)
for y in range(S):
    v = 1.0 - (y + 0.5) / S   # UV 的 v 轴向上，图像 y 轴向下
    for x in range(S):
        u = (x + 0.5) / S
        p = locate(u, v)
        if p is not None:
            P[y, x] = p
validpix = ~np.isnan(P[:, :, 0])
print('sampled coverage %.1f%%' % (100 * validpix.mean()))

# 放大到工作分辨率，缝隙用最近邻填充
PI = Image.fromarray(np.uint8(np.clip(P / 1.9 * 255 + 128, 0, 255)), 'RGB')
PI = PI.resize((W, W), Image.NEAREST)
Pf = (np.asarray(PI, dtype=np.float32) - 128) / 255 * 1.9
cov = np.asarray(Image.fromarray((validpix * 255).astype('uint8')).resize((W, W), Image.NEAREST)) > 0

X, Y, Z = Pf[:, :, 0], Pf[:, :, 1], Pf[:, :, 2]
AX = np.abs(X)

# ---------- 噪声工具 ----------
def fbm(h, w, octaves=5, seed=0, base_div=1):
    """base_div 越大，起始频率越高（颗粒越小）。原来 base_div=1 导致
    低频噪声在 1024 贴图上有十几像素的斑块，映射到身上就是肉眼可见的粗颗粒。
    """
    rng = np.random.default_rng(seed)
    out = np.zeros((h, w), dtype=np.float32)
    amp = 1.0
    total = 0.0
    for k in range(octaves):
        div = base_div * (2 ** k)
        n = rng.random((max(2, h // div), max(2, w // div))).astype(np.float32)
        im = Image.fromarray(np.uint8(n * 255))
        im = im.resize((w, h), Image.BICUBIC)
        out += np.asarray(im, dtype=np.float32) / 255 * amp
        total += amp
        amp *= 0.5
    return out / total


# 真实皮肤：毛孔是微米级。贴图 1024 上，颗粒尺寸控制在 1~2 px。
# 去掉大面积斑驳（base_div=1 的低频层），全部改成高频细颗粒。
n_coarse = fbm(W, W, 3, 11, base_div=8)   # 原来是 1 → 频率提高 8 倍
n_mid = fbm(W, W, 4, 23, base_div=16)
n_fine = fbm(W, W, 4, 37, base_div=32)
n_pore = fbm(W, W, 3, 53, base_div=64)    # 极细毛孔


# ---------- 部位权重 ----------
def band(a, lo, hi, soft):
    return np.clip((a - lo) / soft, 0, 1) * np.clip((hi - a) / soft, 0, 1)

w_hand = band(Y, 0.85, 1.20, 0.05) * np.clip((AX - 0.38) / 0.06, 0, 1)
w_arm = band(Y, 1.05, 1.42, 0.06) * np.clip((AX - 0.16) / 0.08, 0, 1) * (1 - np.clip((AX - 0.40) / 0.06, 0, 1))
w_torso = band(Y, 0.85, 1.45, 0.1) * (1 - np.clip((AX - 0.13) / 0.06, 0, 1))
w_leg = band(Y, 0.05, 0.92, 0.08) * (1 - np.clip((AX - 0.22) / 0.06, 0, 1))
w_foot = np.clip((0.13 - Y) / 0.08, 0, 1)

# 关节：按 3D 高度的钟形权重
def gauss(a, c, s):
    return np.exp(-((a - c) / s) ** 2)

w_elbow = gauss(Y, 1.22, 0.035) * np.clip((AX - 0.28) / 0.05, 0, 1)
w_wrist = gauss(Y, 1.06, 0.025) * np.clip((AX - 0.40) / 0.04, 0, 1)
w_knee = gauss(Y, 0.48, 0.045) * (1 - np.clip((AX - 0.2) / 0.06, 0, 1))
w_ankle = gauss(Y, 0.13, 0.035) * (1 - np.clip((AX - 0.2) / 0.06, 0, 1))
w_shoulder = gauss(Y, 1.40, 0.05) * np.clip((AX - 0.12) / 0.05, 0, 1)

# 关节褶皱：不要高频正弦条纹（会被 uv 反查切成方块，看起来像藤条抽打）。
# 改成低频、柔和、极淡的暗沉，只在法线上留一点点起伏。
crease = np.clip(w_elbow + w_wrist + w_knee + w_ankle, 0, 1) * 0.12

# ---------- 指甲 ----------
# 手指末端：AX 最大且 Y 较低的区域。指甲画在指尖朝外的那一面。
# 指甲：直接在 UV 空间画。指尖 UV 实测：
#   右手 u 0.495..0.565 / 左手 u 0.267..0.337，v 0.008..0.094，五指沿 v 分布
# 五根指尖的 UV 中心由几何数据实测（side=±1 对称）：
#   右 z .234/.243/.259/.273/.281 -> u .5248/.5299/.5208/.5268/.5340  v .0630/.0605/.0464/.0411/.0439
#   左 z 同 -> u .3073/.3022/.3113/.3052/.2981  v 略同
nail_img = Image.new('L', (W, W), 0)
nd = ImageDraw.Draw(nail_img)
FINGERS = [
    (0.5248, 0.0630, 0.0034), (0.5299, 0.0605, 0.0036),
    (0.5208, 0.0464, 0.0060), (0.5268, 0.0411, 0.0060), (0.5340, 0.0439, 0.0055),
]
MIRROR_U = 0.4161   # (0.5248+0.3073)/2 左右对称轴
for u, v, r in FINGERS:
    for cu in (u, MIRROR_U * 2 - u):
        cx, cy = cu * W, (1 - v) * W
        nd.ellipse([cx - r * W, cy - r * W * 1.25, cx + r * W, cy + r * W * 1.25], fill=255)
nail_img = nail_img.filter(ImageFilter.GaussianBlur(2.0))
nail = np.asarray(nail_img, dtype=np.float32) / 255

# ---------- 皮肤预设 ----------
PRESETS = {
    'ivory': dict(name='瓷白', base=(232, 205, 188), blush=(196, 130, 116), pore=0.7, crease=0.65, oil=0.35, sun=0.05),
    'warm': dict(name='暖米', base=(224, 187, 160), blush=(190, 118, 98), pore=1.0, crease=0.85, oil=0.5, sun=0.12),
    'peach': dict(name='蜜桃', base=(226, 172, 148), blush=(188, 104, 92), pore=0.9, crease=0.8, oil=0.55, sun=0.18),
    'tan': dict(name='小麦', base=(186, 138, 106), blush=(150, 88, 70), pore=1.15, crease=0.95, oil=0.6, sun=0.35),
    'olive': dict(name='橄榄', base=(178, 154, 120), blush=(140, 104, 80), pore=1.0, crease=0.9, oil=0.65, sun=0.3),
    'deep': dict(name='深棕', base=(122, 82, 62), blush=(96, 58, 46), pore=1.25, crease=1.0, oil=0.7, sun=0.2),
}


def save_png(arr, path):
    Image.fromarray(arr.astype('uint8'), 'RGB').save(path, optimize=True)


os.makedirs(OUT, exist_ok=True)
for pid, cfg in PRESETS.items():
    base = np.array(cfg['base'], dtype=np.float32)
    blush = np.array(cfg['blush'], dtype=np.float32)

    # 底色 + 大面积柔和斑驳
    tone = np.zeros((W, W), dtype=np.float32)  # 完全去掉大尺度色斑
    albedo = base[None, None, :] + tone[:, :, None]

    # 皮下血色：关节、手、脚、肩更明显
    blood = np.clip(w_elbow + w_knee + w_wrist + w_hand * 0.6 + w_shoulder * 0.5, 0, 1)
    blood = blood * 0.85
    albedo = albedo * (1 - blood[:, :, None] * 0.12) + blush[None, None, :] * (blood[:, :, None] * 0.12)

    # 关节暗沉 + 褶皱线
    dark = np.clip(blood * 0.1, 0, 0.12)
    albedo *= (1 - dark[:, :, None] * 0.4)

    # 毛孔：细密暗点
    pore = np.clip((n_pore - 0.42) * 3.2, 0, 1) * cfg['pore']
    pore *= (0.5 + 0.5 * (w_torso + w_arm + w_leg + w_hand))
    albedo *= (1 - pore[:, :, None] * 0.008)

    # 晒痕：肩、上臂、手背偏暖
    sun = np.clip(w_shoulder + w_arm * 0.7 + w_hand * 0.5, 0, 1) * cfg['sun']
    albedo = albedo * (1 - sun[:, :, None] * 0.1) + np.array([18, 8, -6])[None, None, :] * sun[:, :, None]

    # 指甲：淡粉色甲面 + 白色半月
    nail_col = np.array([242, 192, 186], dtype=np.float32)
    lunula = np.clip((nail - 0.7) * 3.0, 0, 1)
    albedo = albedo * (1 - nail[:, :, None] * 0.95) + nail_col[None, None, :] * (nail[:, :, None] * 0.95)
    albedo += np.array([12, 10, 8])[None, None, :] * lunula[:, :, None]

    # 封盖区域填成肤色（UV 右上）
    # 封盖区（UV>0.8）用身体色 + 斑驳；图集空白区填纯色
    uu_img, vv_img = np.meshgrid(np.arange(W) / W, 1 - np.arange(W) / W)
    cap_area = (uu_img > 0.80) & (vv_img > 0.80)
    albedo[~cov] = base
    albedo[cap_area] = base[None, None, :] + ((n_coarse - 0.5) * 1)[cap_area, None]

    albedo = np.clip(albedo, 0, 255)
    save_png(albedo, os.path.join(OUT, 'skin-%s-albedo.png' % pid))

    # ---- 法线：由高度场求梯度 ----
    height = (n_fine - 0.5) * 0.18 + (n_pore - 0.5) * 0.85 * cfg['pore']
    # 绝不加入 n_coarse/n_mid 的大尺度起伏——它们在聚光灯下会变成云状脏斑
    height -= crease * cfg['crease'] * 0.08
    height += nail * 0.5
    gy, gx = np.gradient(height)
    strength = 2.8
    nx = -gx * strength
    ny = -gy * strength
    nz = np.ones_like(nx)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    normal = np.stack([(nx / ln * 0.5 + 0.5) * 255,
                       (ny / ln * 0.5 + 0.5) * 255,
                       (nz / ln * 0.5 + 0.5) * 255], axis=-1)
    save_png(np.clip(normal, 0, 255), os.path.join(OUT, 'skin-%s-normal.png' % pid))

    # ---- 粗糙度：油区光滑、关节/指甲偏亮 ----
    rough = 168 + pore * 6 + crease * 3
    oil = np.clip(w_torso * 0.5 + w_shoulder * 0.7, 0, 1) * cfg['oil']
    rough -= oil * 42
    rough -= nail * 70
    rough = np.clip(rough, 42, 244)
    rgb = np.stack([rough, rough, rough], axis=-1)
    save_png(rgb, os.path.join(OUT, 'skin-%s-rough.png' % pid))

    print('skin-%s: albedo/normal/rough OK' % pid)

print('done')
