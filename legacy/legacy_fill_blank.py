# -*- coding: utf-8 -*-
"""竖版原图 -> 1:1 画布，四种背景延展方案。v2"""
import os, colorsys
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

SRC = r"C:\Users\Administrator\.wb-acct2\.workbuddy\clipboard-images\clipboard-2026-11-24T21-59-22-641Z-87b2cc34.jpg"
OUT = r"C:\Users\Administrator\.wb-acct2\WorkBuddy\spaces\2026_11_21_23-25-16\output\blank_fill"
os.makedirs(OUT, exist_ok=True)

CANVAS = 1400
im0 = Image.open(SRC).convert("RGB")
W, H = im0.size
img_w = round(W * CANVAS / H)
img = im0.resize((img_w, CANVAS), Image.LANCZOS)
x0 = (CANVAS - img_w) // 2


def to_np(im): return np.asarray(im.convert("RGB")).astype(np.float32)
def to_im(a):  return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGB")


def feather_mask(size, radius=22, feather=30):
    w, h = size
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, h - 1], radius=radius, fill=255)
    return m.filter(ImageFilter.GaussianBlur(feather))


def add_noise(im, amount=0.03):
    a = to_np(im)
    n = np.random.normal(0, 255 * amount / 2.0, a.shape[:2])[..., None]
    return to_im(a + n)


def vignette(im, strength=0.12, power=2.2):
    a = to_np(im); h, w = a.shape[:2]
    y, x = np.mgrid[0:h, 0:w]
    r = np.sqrt(((x - w / 2) / (w / 2)) ** 2 + ((y - h / 2) / (h / 2)) ** 2) / np.sqrt(2)
    return to_im(a * (1 - strength * np.clip(r, 0, 1) ** power)[..., None])


def row_smear(im, canvas=CANVAS, pad=90):
    """逐行取图左右边缘内侧条带的中位色向外延展, 形成环境色(中位数抗高光噪点)。"""
    a = to_np(im)
    left = np.median(a[:, :pad], axis=1)
    right = np.median(a[:, -pad:], axis=1)
    t = np.linspace(0, 1, canvas)[None, :, None]
    g = (left[:, None, :] * (1 - t) + right[:, None, :] * t)
    return to_im(g)


def edge_color(im, pad=8):
    a = to_np(im)
    ring = np.concatenate([a[:pad].reshape(-1, 3), a[-pad:].reshape(-1, 3),
                           a[:, :pad].reshape(-1, 3), a[:, -pad:].reshape(-1, 3)])
    return ring.mean(axis=0)


def low_sat(rgb, s_mul=0.30, v_set=None):
    h, s, v = colorsys.rgb_to_hsv(*[c / 255 for c in rgb])
    s *= s_mul
    if v_set is not None: v = v_set
    return np.array(colorsys.hsv_to_rgb(h, s, v)) * 255


def vgrad(top, bottom, w, h):
    t = np.linspace(0, 1, h)[:, None, None]
    arr = np.array(top)[None, None, :] * (1 - t) + np.array(bottom)[None, None, :] * t
    return to_im(np.repeat(arr, w, axis=1))


def finish(im, noise=0.03, vig=0.0):
    if vig: im = vignette(im, vig, 2.3)
    return add_noise(im, noise)


# ---------------- 背景素材 ----------------
soft = im0.resize((CANVAS, CANVAS), Image.LANCZOS).filter(ImageFilter.GaussianBlur(85))  # 整图铺满+大模糊
smear = row_smear(img).filter(ImageFilter.GaussianBlur(22))                              # 逐行边缘延展(亮度基准)
dominant = low_sat(edge_color(img), s_mul=0.34, v_set=0.94)


def ambient(soft_w=0.24, tint_w=0.0, dim=0.995):
    """以边缘延展色为亮度基准, 少量叠整图模糊提供微妙变化。"""
    bg = Image.blend(smear, soft, soft_w)
    if tint_w:
        bg = Image.blend(bg, Image.new("RGB", bg.size, tuple(int(c) for c in dominant)), tint_w)
    return to_im(to_np(bg) * dim)

# 采样核对
_a = to_np(img)
print("left edge @y=200/700/1100:", _a[200, :6].mean(0).round(1), _a[700, :6].mean(0).round(1), _a[1100, :6].mean(0).round(1))
_b = to_np(smear)
print("smear    @y=200/700/1100:", _b[200, :6].mean(0).round(1), _b[700, :6].mean(0).round(1), _b[1100, :6].mean(0).round(1))
print("dominant:", dominant.round(1))


def pasted(bg, radius=22, feather=30, side_dim=0.97):
    # 两侧向画面外缘平滑压暗(边界处连续, 不能跳变) -> 包裹感
    a = to_np(bg)
    h, w = a.shape[:2]
    x = np.arange(w, dtype=np.float32)
    t_l = np.clip((x0 - x) / max(x0, 1), 0, 1) ** 1.2
    t_r = np.clip((x - (x0 + img_w)) / max(w - x0 - img_w, 1), 0, 1) ** 1.2
    t = np.where(x < x0, t_l, np.where(x > x0 + img_w, t_r, 0.0))
    dim = (1 - (1 - side_dim) * t)[None, :, None]
    bg = to_im(a * dim)
    bg.paste(img, (x0, 0), feather_mask(img.size, radius, feather))
    # 全局轻度统一: 用自身大模糊叠一层, 去掉细小色差
    bg = Image.blend(bg, bg.filter(ImageFilter.GaussianBlur(30)), 0.06)
    return bg


# ================= 方案A: 无缝氛围型 =================
def scheme_a():
    bg = ambient(soft_w=0.26, dim=0.995)
    return finish(pasted(bg, 26, 62, 0.97), 0.032, 0.10)


# ================= 方案B: 高级留白型 =================
def scheme_b():
    base = vgrad(np.clip(dominant * 1.04, 0, 255), np.clip(dominant * 0.93, 0, 255), CANVAS, CANVAS)
    base = add_noise(base, 0.012)
    # 极淡投影
    sh = Image.new("L", (CANVAS, CANVAS), 0)
    ImageDraw.Draw(sh).rounded_rectangle([x0 + 3, 6, x0 + img_w + 2, CANVAS + 5], radius=3, fill=255)
    sh = sh.filter(ImageFilter.GaussianBlur(22))
    base = Image.composite(Image.blend(base, Image.new("RGB", base.size, (70, 78, 88)), 0.10), base, sh)
    base.paste(img, (x0, 0), feather_mask(img.size, 3, 1.4))
    d = ImageDraw.Draw(base)
    d.rectangle([x0, 0, x0 + img_w - 1, CANVAS - 1],
                outline=tuple(int(c) for c in np.clip(dominant * 0.88, 0, 255)))
    return finish(base, 0.018, 0.05)


# ================= 方案C: 左右环境色延展 =================
def scheme_c():
    bg = ambient(soft_w=0.12, dim=0.99)
    a = to_np(bg)
    h, w = a.shape[:2]
    x = np.arange(w)[None, :, None] / w
    fall = 1 - 0.045 * np.abs((x - 0.5) * 2) ** 1.5
    bg = to_im(a * fall)
    return finish(pasted(bg, 22, 80, 0.96), 0.028, 0.13)


# ================= 方案D: 综合折中 =================
def scheme_d():
    bg = ambient(soft_w=0.30, tint_w=0.10, dim=0.99)
    return finish(pasted(bg, 24, 70, 0.96), 0.030, 0.15)


variants = [
    ("A", "无缝氛围型", "同图模糊85 + 边缘取色延展62% + 羽化30px + 噪点3%", scheme_a),
    ("B", "高级留白型", "低饱和主色微渐变 + 1px同色细边 + 淡投影 + 噪点2%", scheme_b),
    ("C", "左右环境色延展", "逐行边缘色向两侧延展 + 长柔边45px + 噪点3%", scheme_c),
    ("D", "综合折中", "主色底 + 模糊40% + 边缘延展52% + 暗角包裹", scheme_d),
]

results = []
for tag, name, desc, fn in variants:
    im = fn()
    p = os.path.join(OUT, f"方案{tag}_{name}.jpg")
    im.save(p, quality=96, subsampling=1)
    results.append((tag, name, desc, p))
    print("saved", p)

# ---------------- 对比图 ----------------
from PIL import ImageFont
FONT = r"C:\Windows\Fonts\msyh.ttc"
f_t = ImageFont.truetype(FONT, 30); f_d = ImageFont.truetype(FONT, 19); f_tag = ImageFont.truetype(FONT, 40)
cell, pad, head = 620, 30, 120
sheet = Image.new("RGB", (cell * 2 + pad * 3, head + (cell + 92 + pad) * 2 + pad), (250, 250, 248))
dr = ImageDraw.Draw(sheet)
dr.text((pad, 30), "1:1 空白填充 · 四方案对比", font=f_tag, fill=(26, 26, 30))
dr.text((pad + 466, 42), "原图 1080×1920 → 画布 1400×1400", font=f_d, fill=(122, 122, 130))
for i, (tag, name, desc, p) in enumerate(results):
    c, r = i % 2, i // 2
    cx, cy = pad + c * (cell + pad), head + r * (cell + 92 + pad)
    sheet.paste(Image.open(p).resize((cell, cell), Image.LANCZOS), (cx, cy))
    dr.rectangle([cx, cy, cx + cell, cy + cell], outline=(222, 220, 214), width=1)
    dr.text((cx, cy + cell + 10), f"方案{tag} · {name}", font=f_t, fill=(24, 24, 28))
    dr.text((cx, cy + cell + 54), desc, font=f_d, fill=(128, 128, 136))
sp = os.path.join(OUT, "对比图_四方案.jpg")
sheet.save(sp, quality=93, subsampling=1)
print("saved", sp)
