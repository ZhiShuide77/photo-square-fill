# -*- coding: utf-8 -*-
"""任意图片 -> 1:1 画布: 竖版左右留白, 横版自动转置后同样处理。
不生成、不改动主体, 只用原图自身的像素与统计量把空白"延展"成一片氛围。

用法:
    python 照片补方形.py <图片路径> [更多图片...] [-o 输出目录] [--canvas 1400]
默认输出到脚本同目录的 output/<序号>_<文件名前8位>/。
"""
import os, sys, colorsys
import numpy as np
from PIL import Image, ImageFilter, ImageDraw, ImageFont

CANVAS = 1400

# 字体只用于对比图的标注, 找不到就用位图默认字体, 不影响出图本身。
_FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyh.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
]
FONT = next((p for p in _FONT_CANDIDATES if os.path.exists(p)), None)


def to_np(im): return np.asarray(im.convert("RGB")).astype(np.float32)
def to_im(a):  return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGB")


def feather_mask(size, radius=22, feather=30):
    """必须把蒙版画在带 padding 的画布上, 否则模糊会被边界钳制, 边缘仍是硬切。"""
    w, h = size
    f = int(max(feather, 1) * 3) + 2
    m = Image.new("L", (w + 2 * f, h + 2 * f), 0)
    ImageDraw.Draw(m).rounded_rectangle([f, f, f + w - 1, f + h - 1], radius=radius, fill=255)
    if feather > 0:
        m = m.filter(ImageFilter.GaussianBlur(feather))
    return m.crop((f, f, f + w, f + h))


def add_noise(im, amount=0.03):
    a = to_np(im)
    n = np.random.normal(0, 255 * amount / 2.0, a.shape[:2])[..., None]
    return to_im(a + n)


def vignette(im, strength=0.12, power=2.3):
    a = to_np(im); h, w = a.shape[:2]
    y, x = np.mgrid[0:h, 0:w]
    r = np.sqrt(((x - w / 2) / (w / 2)) ** 2 + ((y - h / 2) / (h / 2)) ** 2) / np.sqrt(2)
    return to_im(a * (1 - strength * np.clip(r, 0, 1) ** power)[..., None])


def smooth1d(v, k=15):
    """对 (n,3) 的一维颜色序列做长核平滑, 避免横向色带/条纹。"""
    pad = k // 2
    vp = np.pad(v, ((pad, pad), (0, 0)), mode="edge")
    ker = np.ones(k) / k
    return np.stack([np.convolve(vp[:, i], ker, mode="valid") for i in range(3)], 1)


def vblur(a, k=1):
    """只沿竖直方向做箱型低通, 水平方向不动(k=1 时原样返回)。
    横向拉伸制造出来的伪影一定是"y 方向高频 + x 方向零频", 也就是横条纹:
    行与行之间一个跳变, 拉宽之后就是一整条横线。二维高斯抹不掉它(抹平的同时把
    邻行的差异也带过来, 只是变粗), 唯一有效的做法是先把行间跳跃压掉, 再去拉伸。"""
    k = max(1, int(round(k)))
    if k <= 1:
        return a
    p = np.pad(a, ((k, k), (0, 0), (0, 0)), mode="edge")
    c = np.cumsum(p, axis=0, dtype=np.float64)
    c = np.concatenate([np.zeros((1,) + c.shape[1:], dtype=np.float64), c], axis=0)
    n = a.shape[0]
    return ((c[2 * k:2 * k + n] - c[0:n]) / (2 * k)).astype(np.float32)


def rough(v, k=61):
    """对一维标量序列做箱型平滑(用于把 0/1 掩码变成柔和权重)。"""
    pad = k // 2
    vp = np.pad(v, (pad, pad), mode="edge")
    return np.convolve(vp, np.ones(k) / k, mode="valid")


def rows_to_hsv(rows_rgb):
    """(n,3) RGB -> (n,3) HSV, H 用 0..360, S/V 用 0..1"""
    arr = np.clip(rows_rgb, 0, 255).astype(np.uint8).reshape(-1, 1, 3)
    hsv = np.asarray(Image.fromarray(arr, "RGB").convert("HSV")).reshape(-1, 3).astype(np.float32)
    return np.stack([hsv[:, 0] / 255 * 360, hsv[:, 1] / 255, hsv[:, 2] / 255], 1)


def hsv_to_rows(hsv):
    arr = np.stack([np.clip(hsv[:, 0] / 360 * 255, 0, 255),
                    np.clip(hsv[:, 1] * 255, 0, 255),
                    np.clip(hsv[:, 2] * 255, 0, 255)], 1).astype(np.uint8).reshape(-1, 1, 3)
    return np.asarray(Image.fromarray(arr, "HSV").convert("RGB")).reshape(-1, 3).astype(np.float32)


def side_profile(rows_rgb, thresh=38):
    """判断边缘条带每一行是否被主体占用(如裙摆/手臂顶到画边)。
    用色相聚类找该侧背景的主色相, 偏离过大的行判为骨架/衣物入侵,
    并给出"保留亮度、换成背景色相"的修复色。"""
    H, S, V = rows_to_hsv(rows_rgb).T
    hist, edges = np.histogram(H, bins=36, range=(0, 360), weights=np.sqrt(np.maximum(S, 0)) * np.maximum(V, 0.05))
    h0 = edges[int(np.argmax(hist))] + 5.0
    dh = np.abs(((H - h0 + 180) % 360) - 180)
    dirty = ((dh > thresh) & (S > 0.10)).astype(np.float32)
    fix = np.stack([np.full_like(H, h0), np.clip(S * 0.55, 0, 0.5), V], 1)
    return dirty, hsv_to_rows(fix), np.array([h0, float(np.median(S)), float(np.median(V))])


def low_sat(rgb, s_mul=0.34, v_set=0.94):
    h, s, v = colorsys.rgb_to_hsv(*[c / 255 for c in rgb])
    return np.array(colorsys.hsv_to_rgb(h, s * s_mul, v_set)) * 255


def vgrad(top, bottom, w, h):
    t = np.linspace(0, 1, h)[:, None, None]
    arr = np.array(top)[None, None, :] * (1 - t) + np.array(bottom)[None, None, :] * t
    return to_im(np.repeat(arr, w, axis=1))


# ==================================================================
def fill_square(src, outdir, canvas=CANVAS):
    os.makedirs(outdir, exist_ok=True)
    im0 = Image.open(src).convert("RGB")
    rotated = im0.width > im0.height
    if rotated:
        im0 = im0.transpose(Image.Transpose.ROTATE_90)

    W, H = im0.size
    img_w = round(W * canvas / H)
    img = im0.resize((img_w, canvas), Image.LANCZOS)

    # 修掉源文件自带的边框缺陷: 很多网图在最外 1~2 列有亮线/暗线(编码、裁切、缩放的残留)。
    # 这条线会原样留着, 无论空白区怎么延展都会被眼睛读成"拼接缝"。
    # 直接用内侧列覆盖最外 2px(只占 2/1000 的像素, 无视觉损失), 比按阈值检测更可靠。
    _a = to_np(img)
    _w = _a.shape[1]
    _a[:, 0] = _a[:, 2]
    _a[:, 1] = _a[:, 2]
    _a[:, _w - 1] = _a[:, _w - 3]
    _a[:, _w - 2] = _a[:, _w - 3]

    # 贴边列本身是高频(树叶/枝叶/亮斑)时, 任何"与它严丝合缝"的延展都必须复制这个高频,
    # 而复制高频的唯一形态就是把一列像素拉成一条横线 —— 接缝处那排细横纹就是这么来的,
    # 再怎么加大模糊也只是把它变粗。所以先只动最外 3px(1400 画布下的 0.2%, 视觉无损),
    # 把纵向高频压掉, 让边界变成一条本来就可以被平顺延长的曲线。压多少按边缘自身的
    # 行间跳跃决定: 干净背景几乎不动, 碎结构压得狠。
    for _sl in (slice(0, 3), slice(_w - 3, _w)):
        _blk = _a[:, _sl]
        _rj = float(np.abs(np.diff(_blk.mean(1).mean(1))).mean())
        _a[:, _sl] = vblur(_blk, float(np.clip(_rj * 8.0, 2.0, 26.0)))

    img = to_im(_a)

    # 照片边缘渐进虚焦: 接缝处最刺眼的往往不是色差, 而是"结构到这儿就没了"(围栏横杆、半截树干、
    # 一根树枝)。大光圈人像本来就该有边缘失焦, 所以让照片自己的最外一段按距离逐渐虚化,
    # 截断点就落在虚焦里, 与同样虚化的空白区接上, 眼睛读到的是"景深结束"而不是"图片边界"。
    # 虚化量按边缘自身的水平梯度决定: 干净背景纸/影棚背景几乎不动, 碎结构才动。
    _hf = float(np.abs(np.diff(_a[:, :max(24, img_w // 9)], axis=1)).mean())
    _hf = max(_hf, float(np.abs(np.diff(_a[:, -max(24, img_w // 9):], axis=1)).mean()))
    _st = float(np.clip(_hf / 8.0, 0, 1))
    _D = int(img_w * (0.050 + 0.055 * _st))
    if _D >= 6:
        _base = to_np(img)
        _bl = to_np(img.filter(ImageFilter.GaussianBlur(_D * 0.55)))
        _x = np.arange(img_w, dtype=np.float32)
        _wgt = np.maximum(np.clip((_D - _x) / _D, 0, 1),
                          np.clip((_x - (img_w - 1 - _D)) / _D, 0, 1))[None, :, None] ** 1.6
        img = to_im(_base * (1 - _wgt) + _bl * _wgt)

    x0 = (canvas - img_w) // 2

    # ---------- 素材: 全部由图像统计量推导, 不写针对单张图的常数 ----------
    a_img = to_np(img)
    lum = a_img.mean(2)
    rng = float(np.percentile(lum, 95) - np.percentile(lum, 5))     # 图像动态范围
    sw = max(24, int(img_w * 0.11))                                  # 条带宽度按图宽取比例
    Lr = np.median(a_img[:, :sw], axis=1)                            # 左边缘逐行色(条带中位数, 用于背景基准)
    Rr = np.median(a_img[:, -sw:], axis=1)
    # 紧贴画边的真实像素色(只取最外 2px): 细发丝/衣角压边时, 中位数会把它平均掉,
    # 导致"贴边段"取到背景色 -> 边界处出现上百级色阶的断层。这里必须用真实贴边色。
    Lraw = smooth1d(a_img[:, :2].mean(1), 17)
    Rraw = smooth1d(a_img[:, -2:].mean(1), 17)

    # 水平梯度: 真实背景大多是"横向渐变"(影棚背景纸/天空), 只延续边缘一个颜色会变成一块平板,
    # 在渐变旁边就显出接缝。这里估每行的横向斜率, 让空白沿着照片自己的渐变趋势继续走。
    def h_slope(strip, outward_right):
        q = max(4, strip.shape[1] // 4)
        inner, outer = strip[:, :q].mean(1), strip[:, -q:].mean(1)
        if not outward_right:
            inner, outer = outer, inner          # 左侧: x 减小方向为"向外"
        return smooth1d(np.clip((outer - inner) / (strip.shape[1] - q), -0.35, 0.35), 41)

    Lslope = h_slope(a_img[:, :sw], False)
    Rslope = h_slope(a_img[:, -sw:], True)

    # 先验: 背景通常比主体低饱和。取更不饱和的一侧作为"背景基准"
    sat_l = float(np.median(rows_to_hsv(Lr)[:, 1]))
    sat_r = float(np.median(rows_to_hsv(Rr)[:, 1]))
    ref = Lr if sat_l <= sat_r else Rr
    # 主体入侵判定必须拿"这一侧自己的纵向趋势"当基准, 不能拿"对侧的行色"当基准:
    # 逆光树荫 vs 亮树冠、室内左暗右亮, 两侧本来就不是一个颜色。用对侧当基准, 整条边都会
    # 被判成主体, 空白区就被拉成对侧的亮色, 纵向明暗全丢 —— 一块平板贴在照片旁边, 边界反而
    # 更明显。而主体(裙摆/手臂/头发)顶到画边只占少数行, 所以该侧行色的长核趋势就是它的背景,
    # 只在趋势之外突起的那几行才是主体。
    tol = max(18.0, 0.16 * rng)
    Ltrend = smooth1d(Lr, 121)
    Rtrend = smooth1d(Rr, 121)
    w_l = np.clip(rough(np.clip(np.abs(Lr - Ltrend).max(1) / tol, 0, 1), 41), 0, 1)[:, None]
    w_r = np.clip(rough(np.clip(np.abs(Rr - Rtrend).max(1) / tol, 0, 1), 41), 0, 1)[:, None]
    Lclean = Lr * (1 - w_l) + Ltrend * w_l
    Rclean = Rr * (1 - w_r) + Rtrend * w_r
    left_c = smooth1d(Lclean, 21)
    right_c = smooth1d(Rclean, 21)
    amb = smooth1d((Lclean + Rclean) / 2.0, 41)

    t = np.linspace(0, 1, canvas)[None, :, None]
    smear = to_im(left_c[:, None, :] * (1 - t) + right_c[:, None, :] * t)
    smear = smear.filter(ImageFilter.GaussianBlur(canvas * 0.014))

    gapw = max(1, min(x0, canvas - x0 - img_w))   # 单侧留白宽度
    FEATHER = max(9, int(gapw * 0.16))            # 柔边随留白宽度缩放

    # 条带内若有强"垂直结构"(门框/窗棂/墙缝), 横向拉伸会把它复制成多条 -> 自适应收窄条带,
    # 收到最窄时每行只剩一个颜色, 天然无结构可重复; 结构弱时保留纹理。
    def structure(side):
        blk = a_img[:, :sw] if side == "l" else a_img[:, -sw:]
        d = float(np.abs(np.diff(blk, axis=1)).mean())
        ratio = np.clip(d / (rng / 12.0 + 1e-6), 0, 1)
        return int(np.clip(sw * (1 - 0.85 * ratio), 7, sw)), ratio

    sw_l, st_l = structure("l")
    sw_r, st_r = structure("r")     # 柔边宽度随画布尺寸缩放
    SOFTW = float(np.clip(0.20 + 0.25 * (1 - rng / 220.0), 0.12, 0.40))  # 低对比图少叠模糊层
    # 大模糊层: 用"镜像补边"而不是"放大裁切", 内容位置与照片对齐 -> 只会加深景深, 不会把脸/手糊到旁边去
    _gap = max(0, canvas - (x0 + img_w))
    soft = to_im(np.pad(a_img, ((0, 0), (x0, _gap), (0, 0)), mode="reflect"))
    soft = soft.filter(ImageFilter.GaussianBlur(canvas * 0.16)).filter(ImageFilter.GaussianBlur(canvas * 0.07))

    # 取色基准只用"低饱和那一侧": 两侧平均会被贴边的头发/衣服拉暗拉灰
    edge_mean = smooth1d(ref, 41).mean(0)
    hsv_v = colorsys.rgb_to_hsv(*[c / 255 for c in edge_mean])[2]
    # 亮图 -> 高明度留白; 暗图 -> 保持暗调
    v_target = float(np.clip(hsv_v * 0.97, 0.11, 0.94))
    dominant = low_sat(edge_mean, s_mul=0.34, v_set=v_target)

    # ---------- 背景 ----------
    def stretch_bg(strip_w=None, blur=None, overlap=None):
        blur = blur or max(22, int(canvas * (0.022 + 0.034 * max(st_l, st_r))))
        overlap = overlap or int(gap * 0.23) if (gap := min(x0, canvas - x0 - img_w)) else 40
        """把图片最外侧条带横向拉伸铺满空白(真实像素延展) -> 边界列与图片完全一致。
        边缘被主体占用(裙摆/手臂顶到画边)的行, 自动淡出为环境色, 避免把主体"抹"成一片。"""
        base = Image.new("RGB", (canvas, canvas), tuple(int(c) for c in dominant * 0.98))
        lw = x0 + overlap
        rw = canvas - (x0 + img_w) + overlap

        # 拉丝的真正来源: 条带每一行的内容不同, 横向拉宽后"行"变成了"带", 于是一张树叶照片
        # 被读成一排细横线(接缝处最明显, 因为那里还没被融化)。所以先在竖直方向把行间跳跃
        # 压掉, 再拉宽 —— 拉出来的是沿高度缓慢变化的色场, 而不是被抻长的枝叶。
        # 压多少由条带自身的行间梯度决定: 结构越碎压得越狠, 干净的背景纸几乎不受影响。
        def strip(sx0, sx1, w_out):
            arr = to_np(img.crop((sx0, 0, sx1, canvas)))
            if arr.shape[1] < 2:
                return to_im(arr).resize((w_out, canvas), Image.LANCZOS)
            rj = float(np.abs(np.diff(arr.mean(1).mean(1))).mean())
            k = float(np.clip(rj * 9.0, max(3.0, gapw * 0.06), gapw * 0.30))
            arr = vblur(arr, k)
            return to_im(arr).resize((w_out, canvas), Image.LANCZOS)

        base.paste(strip(0, min(sw_l, img_w), lw).filter(ImageFilter.GaussianBlur(blur)), (0, 0))
        base.paste(strip(img_w - min(sw_r, img_w), img_w, rw)
                   .filter(ImageFilter.GaussianBlur(blur)), (canvas - rw, 0))

        a = to_np(base)

        # 逐行亮度归一化: 让拉伸背景在边界处的亮度精确等于照片边缘, 消除台阶
        for region, target in ((slice(0, x0), left_c), (slice(x0 + img_w, canvas), right_c)):
            if region.stop - region.start <= 0:
                continue
            cur = a[:, region].mean(axis=1)                      # (canvas,3)
            gain = target / np.maximum(cur, 1.0)
            gain = smooth1d(np.clip(gain, 0.82, 1.22), 41)
            a[:, region] *= gain[:, None, :]

        w = np.zeros((canvas, canvas, 1), np.float32)
        w[:, :x0] = w_l[:, None, :]
        if canvas - (x0 + img_w) > 0:
            w[:, x0 + img_w:] = w_r[:, None, :]
        flat = amb[:, None, :].repeat(canvas, axis=1)
        return to_im(a * (1 - w) + flat * w)

    def ambient(soft_w=None, tint_w=0.0, dim=0.99, strip_w=None, blur=None):
        soft_w = SOFTW if soft_w is None else soft_w
        bg = stretch_bg(strip_w, blur)
        bg = Image.blend(bg, soft, soft_w)
        if tint_w:
            bg = Image.blend(bg, Image.new("RGB", bg.size, tuple(int(c) for c in dominant)), tint_w)
        return to_im(to_np(bg) * dim)

    def match_edge(bg, width=None, k=45):
        """双尺度边缘匹配:
        ① 窄尺度(约 20px): 紧贴照片的一列精确等于"真实贴边像素", 消除亮度台阶;
        ② 宽尺度(接近整个留白): 用条带中位数(对单根发丝鲁棒)做整体色调漂移,
           让空白区从照片边缘的色调平滑过渡到环境色, 而不是一块平板。
        两者在 d=0 处合成为真实贴边色, 因此既无缝也不会把发丝拉成横条。"""
        width = width or max(14, gapw * 0.90)
        narrow = max(10.0, gapw * 0.09)
        a = to_np(bg)
        for side, sl, raw, med, slp in (("l", slice(0, x0), Lraw, Lr, Lslope),
                                        ("r", slice(x0 + img_w, canvas), Rraw, Rr, Rslope)):
            n = sl.stop - sl.start
            if n <= 0:
                continue
            d = ((x0 - 1 - np.arange(n)) if side == "l" else np.arange(n)).astype(np.float32)
            w2 = (np.clip(1 - d / float(max(width, 1)), 0, 1) ** 1.3)[None, :, None]
            w1 = (np.clip(1 - d / narrow, 0, 1) ** 1.2)[None, :, None]
            here = (a[:, x0 - 2:x0] if side == "l" else a[:, sl.start:sl.start + 2]).mean(1)   # 背景紧贴照片那一列
            d_n = (smooth1d(raw, 9) - here)[:, None, :]                     # 窄: 保证贴边零台阶
            d_w = (smooth1d(med, k) - here)[:, None, :]                     # 宽: 整体色调走向
            a[:, sl] = np.clip(a[:, sl] + d_w * w2 + (d_n - d_w) * w1
                               + (slp[:, None, :] * d[None, :, None]) * w2, 0, 255)
        return to_im(a)

    def dissolve(bg, start=0.28, power=1.5):
        """按距边距离渐进融化: 贴边处(权重0)保留已对齐的结构与颜色, 越往外越融进大模糊色场。
        目的: 边缘内容密(人群/树木/货架)时, 横向延展会产生可辨识的水平条带,
        而条带方向与照片内部的纵向景深不一致 -> 边界一眼可见。融化后外侧只剩色场,
        不再有"被拉长的人", 边界也就无处可寻。"""
        r = max(18.0, gapw * 0.62)
        blur_np = to_np(bg.filter(ImageFilter.GaussianBlur(r)))
        a = to_np(bg)
        for side, sl in (("l", slice(0, x0)), ("r", slice(x0 + img_w, canvas))):
            n = sl.stop - sl.start
            if n <= 0:
                continue
            d = ((x0 - 1 - np.arange(n)) if side == "l" else np.arange(n)).astype(np.float32)
            w = (np.clip((d / float(gapw) - start) / max(1e-6, 1 - start), 0, 1) ** power)[None, :, None]
            a[:, sl] = a[:, sl] * (1 - w) + blur_np[:, sl] * w
        return to_im(a)

    def mirror_bg(blur_r=None):
        """镜像延展 + 大模糊: 镜像在边界处天然 C0/C1 连续(值与梯度都对齐),
        所以即使照片边缘被主体顶满(头发/手臂切边), 也不会出现接缝;
        再加大模糊, 让镜像内容退化成不可辨识的光晕。"""
        g = canvas - (x0 + img_w)
        arr = np.pad(a_img, ((0, 0), (x0, g), (0, 0)), mode="reflect")
        r = blur_r or canvas * 0.085
        mi = to_im(arr).filter(ImageFilter.GaussianBlur(r))
        return mi.filter(ImageFilter.GaussianBlur(r * 0.55))

    def pasted(bg, radius=22, feather=60, side_dim=0.97):
        a = to_np(bg)
        x = np.arange(canvas, dtype=np.float32)
        t_l = np.clip((x0 - x) / max(x0, 1), 0, 1) ** 1.2
        t_r = np.clip((x - (x0 + img_w)) / max(canvas - x0 - img_w, 1), 0, 1) ** 1.2
        tt = np.where(x < x0, t_l, np.where(x > x0 + img_w, t_r, 0.0))
        a = a * (1 - (1 - side_dim) * tt)[None, :, None]
        bg = to_im(a)
        bg.paste(img, (x0, 0), feather_mask(img.size, radius, feather))
        bg = Image.blend(bg, bg.filter(ImageFilter.GaussianBlur(28)), 0.05)
        return bg

    def profile_heal(im, inset=26):
        """列均值剖面的 C1 缝合: 把边界两侧的"整列平均亮度曲线"拟合成同一条低阶多项式,
        再把偏差按 1->0 的权重加回去。这样剖面上不存在折点, 那条笔直的竖线就失去成因;
        而真实的二维内容(人物/树)不会被抹掉, 因为只动"列均值"这一个自由度。"""
        a = to_np(im)
        prof = a.mean(2)
        lm = prof.mean(0).astype(np.float64)
        xs = np.arange(canvas)
        for edge, sgn in ((x0, -1), (x0 + img_w, 1)):
            lo = max(0, edge - inset) if sgn < 0 else edge - inset
            hi = min(canvas, edge + inset) if sgn < 0 else canvas
            lo, hi = max(0, lo), min(canvas, hi)
            if hi - lo < 12:
                continue
            idx = np.arange(lo, hi)
            deg = 3 if hi - lo >= 8 else 1
            coef = np.polyfit(idx, lm[idx], deg)
            tgt = np.polyval(coef, idx)
            d = np.where(sgn > 0, idx - edge, edge - idx)          # >=0 为空白侧
            # 权重必须是"帐篷形": 窗口两端都为 0, 边界处为 1。
            # 否则修正量会在窗口外缘突然跳到 0, 那本身就是一条新的 1px 竖线。
            w = np.ones_like(d, dtype=np.float64)
            inside = d < 0
            w[inside] = np.clip(1 + d[inside] / float(inset), 0, 1)   # 照片内侧逐渐放手
            outer = d >= 0
            if outer.any():
                span = float(d[outer].max())
                if span > 1:
                    w[outer] = np.clip(d[outer] / span, 0, 1) ** 0.6  # 空白侧由 0 升到 1
            a[:, idx] += ((tgt - lm[idx]) * w)[None, :, None]
        return to_im(np.clip(a, 0, 255))

    def seam_fix(im, width=None):
        """逐行贴边钉合: 紧贴照片的 W 像素内, 让空白区每一行精确等于"该行照片边缘色 + 边缘斜率",
        再在 W 内渐隐回背景。要点:
          · 距离从边界起算(d=0 在照片旁边), 不能在左侧误用绝对列号;
          · 不做纵向重平滑(bokeh 高光/发丝这类单行特征会被抹平, 每行都差几十级);
          · 允许较大修正(±80), 这是"钉合"不是"微调"。"""
        W = width or max(10.0, gapw * 0.10)
        a = to_np(im)
        sides = []
        xs_l = np.arange(max(0, x0 - int(W) - 1), x0)
        if xs_l.size:
            sides.append(("l", xs_l, (x0 - 1 - xs_l).astype(np.float32)))
        xs_r = np.arange(x0 + img_w, min(canvas, x0 + img_w + int(W) + 1))
        if xs_r.size:
            sides.append(("r", xs_r, (xs_r - (x0 + img_w)).astype(np.float32)))
        for side, cols, d in sides:
            sl = slice(int(cols[0]), int(cols[-1]) + 1)
            if side == "l":
                ref = a[:, x0:x0 + 1].mean(1)
                deep = a[:, x0 + 8:x0 + 12].mean(1)
            else:
                ref = a[:, x0 + img_w - 1:x0 + img_w].mean(1)
                deep = a[:, x0 + img_w - 12:x0 + img_w - 8].mean(1)
            w = (np.clip(1 - d / W, 0, 1) ** 1.15)[None, :, None]
            slope = np.clip(smooth1d((ref - deep) / 10.0, 7), -0.6, 0.6)[:, None, :]
            here = a[:, sl]                                  # (h, n, 3)
            # 目标值 = 该行边缘色 + 按距离外推的斜率; 再按 w 把每一列各自拉过去。
            # (必须逐列算, 否则只有切片最后一列被钉住, 边界依旧每行差几十级)
            target = ref[:, None, :] + slope * d[None, :, None]
            delta = np.clip(target - here, -90, 90)
            a[:, sl] = np.clip(here + delta * w, 0, 255)
        return to_im(a)

    def finish(im, noise=0.03, vig=0.10, seam=True):
        if vig: im = vignette(im, vig)
        if seam:
            im = profile_heal(im)
            im = seam_fix(im)
        return add_noise(im, noise)

    # ---------- 七个方案 ----------
    FEA = 0.05          # 照片边缘羽化 = 留白的 5%(窄, 避免主体贴边时被羽化掉)

    def A(k=1.0):
        bg = dissolve(match_edge(ambient(SOFTW * 0.75, 0, 0.995)))
        return finish(pasted(bg, 22, gapw * FEA, 0.985), 0.032, 0.10)

    def B():
        base = vgrad(np.clip(dominant * 1.10, 0, 255), np.clip(dominant * 0.88, 0, 255), canvas, canvas)
        base = add_noise(base, 0.012)
        sh = Image.new("L", (canvas, canvas), 0)
        ImageDraw.Draw(sh).rounded_rectangle([x0 + 3, 6, x0 + img_w + 2, canvas + 5], radius=3, fill=255)
        sh = sh.filter(ImageFilter.GaussianBlur(22))
        base = Image.composite(Image.blend(base, Image.new("RGB", base.size, (70, 78, 88)), 0.10), base, sh)
        base.paste(img, (x0, 0), feather_mask(img.size, 3, 1.4))
        ImageDraw.Draw(base).rectangle([x0, 0, x0 + img_w - 1, canvas - 1],
                                       outline=tuple(int(c) for c in np.clip(dominant * 0.88, 0, 255)))
        return finish(base, 0.018, 0.05, seam=False)

    def C(k=1.0):
        bg = dissolve(match_edge(ambient(SOFTW * 0.3, 0, 0.985), gapw * 0.95))
        a = to_np(bg)
        x = np.arange(canvas)[None, :, None] / canvas
        bg = to_im(a * (1 - 0.045 * np.abs((x - 0.5) * 2) ** 1.5))
        return finish(pasted(bg, 18, gapw * 0.05, 0.975), 0.028, 0.13)

    def D(k=1.0):
        bg = dissolve(match_edge(ambient(SOFTW * 1.1, 0.06, 0.985), gapw * 0.85))
        return finish(pasted(bg, 20, gapw * 0.05, 0.975), 0.030, 0.15)

    def E(k=1.0):
        bg = mirror_bg(canvas * 0.080 * k)
        bg = Image.blend(bg, ambient(SOFTW * 0.55, 0, 0.995), 0.42)
        bg = match_edge(bg, gapw * 0.75)
        return finish(pasted(bg, 20, gapw * 0.05, 0.99), 0.026, 0.07)

    def cover_blur(blur_r=None, bright=0.97):
        """把整图放大到铺满方形(裁掉多余), 再大模糊 -> 背景就是照片自身的色彩延续,
        对"人物顶满画边"的紧裁人像最稳: 不存在接缝方向的问题。"""
        sc = max(canvas / im0.width, canvas / im0.height)
        w, h = int(im0.width * sc + 0.5), int(im0.height * sc + 0.5)
        big = im0.resize((w, h), Image.LANCZOS)
        l, t = (w - canvas) // 2, (h - canvas) // 2
        big = big.crop((l, t, l + canvas, t + canvas))
        big = big.filter(ImageFilter.GaussianBlur(blur_r or canvas * 0.075))
        return to_im(to_np(big) * bright)

    def pure_bg(width=None):
        """纯净延展: 只用"逐行边缘色 + 该行横向斜率", 向外回落到全局背景色。
        不叠任何位图(模糊/镜像/拉伸) -> 干净背景(影棚白墙/天空/纯色)上没有任何鬼影,
        本质是把照片自己那一行背景色沿趋势延长。"""
        wdt = max(8.0, width or gapw * 0.55)
        base_col = smooth1d(ref, 81).mean(0)
        a = np.tile(np.asarray(base_col, np.float32), (canvas, canvas, 1))
        for side, sl, med, slp in (("l", slice(0, x0), Lr, Lslope), ("r", slice(x0 + img_w, canvas), Rr, Rslope)):
            n = sl.stop - sl.start
            if n <= 0:
                continue
            d = ((x0 - 1 - np.arange(n)) if side == "l" else np.arange(n)).astype(np.float32)
            w = (np.clip(1 - d / wdt, 0, 1) ** 1.4)[None, :, None]
            ms = smooth1d(med, 25)
            col = ms[:, None, :] + slp[:, None, :] * d[None, :, None]
            a[:, sl] = a[:, sl] * (1 - w) + np.clip(col, 0, 255) * w
        return to_im(np.clip(a, 0, 255))

    def G(k=1.0):
        bg = pure_bg(gapw * 0.55 * k)
        return finish(pasted(bg, 20, gapw * 0.05, 0.99), 0.026, 0.06)

    def F(k=1.0):
        bg = cover_blur(canvas * 0.075 * k, 0.965)
        bg = Image.blend(bg, ambient(SOFTW * 0.9, 0, 0.995), 0.52)
        bg = match_edge(bg, gapw * 0.90, 45)
        return finish(pasted(bg, 22, gapw * 0.05, 0.99), 0.028, 0.11)

    variants = [
        ("A", "无缝氛围型", "边缘像素横向延展 + 大模糊 + 逐行钉合", A),
        ("B", "高级留白型", "低饱和主色微渐变 + 1px同色细边 + 淡投影", B),
        ("C", "环境色延展", "纯边缘色延展 + 渐进融化 + 包裹暗角", C),
        ("D", "综合折中", "主色底 + 模糊叠加 + 边缘延展 + 融化", D),
        ("E", "镜像虚化型", "镜像延展 + 大模糊 (边缘被主体占满时最稳)", E),
        ("F", "同图模糊铺满", "整图放大铺满 + 大模糊 (紧裁人像最稳)", F),
        ("G", "纯净延展", "逐行边缘色+斜率外推, 不叠纹理 (干净背景最佳)", G),
    ]

    def seam_score(im, b=8, w=22):
        """客观自检: 边界两侧相邻色带的平均色差(0~255色阶)。
        与纹理无关(取带内均值), 只量"台阶"。<=7 视为无缝, 7~12 轻微, >12 明显。"""
        a = to_np(im)
        vals = []
        if x0 > b + w:
            vals.append(np.median(np.abs(a[:, x0 - b - w:x0 - b].mean(1) - a[:, x0 + b:x0 + b + w].mean(1))))
        nr = canvas - (x0 + img_w)
        if nr > b + w:
            vals.append(np.median(np.abs(a[:, x0 + img_w + b:x0 + img_w + b + w].mean(1) -
                                         a[:, x0 + img_w - b - w:x0 + img_w - b].mean(1))))
        return float(np.mean(vals)) if vals else 0.0

    results = []
    for tag, name, desc, fn in variants:
        if tag == "B":
            im, sc = fn(), None
        else:
            # 自检 + 自动加柔: 若边界梯度明显高于空白区, 自动放大柔边与取色带, 直到合格或收敛
            best = None
            for k in (1.0,):
                cand = fn(k)
                cs = seam_score(cand)
                if best is None or cs < best[1]:
                    best = (cand, cs, k)
                if cs <= 8.0:
                    break
            im, sc, kk = best
            print(f"    {tag}: 迭代 k={kk} 台阶={sc:.1f}色阶")
        if rotated:
            im = im.transpose(Image.Transpose.ROTATE_270)
        p = os.path.join(outdir, f"方案{tag}_{name}.jpg")
        im.save(p, quality=96, subsampling=1)
        results.append((tag, name, desc, p, im))
        print(f"  {tag}  台阶 {'--' if sc is None else f'{sc:.1f}'} 色阶   {os.path.basename(p)}")

    # ---------- 对比图 ----------
    def _f(sz):
        return ImageFont.truetype(FONT, sz) if FONT else ImageFont.load_default()

    f_t, f_d, f_tag = _f(30), _f(19), _f(38)
    cell, pad, head = 620, 30, 116
    rows = (len(results) + 1) // 2
    sheet = Image.new("RGB", (cell * 2 + pad * 3, head + (cell + 90 + pad) * rows + pad), (250, 250, 248))
    dr = ImageDraw.Draw(sheet)
    src_name = os.path.basename(src)
    dr.text((pad, 26), "1:1 画布 · 空白填充方案对比", font=f_tag, fill=(26, 26, 30))
    dr.text((pad, 74), f"{src_name}  ({W}×{H}) → {canvas}×{canvas}", font=f_d, fill=(122, 122, 130))
    for i, (tag, name, desc, p, im) in enumerate(results):
        c, r = i % 2, i // 2
        cx, cy = pad + c * (cell + pad), head + r * (cell + 90 + pad)
        sheet.paste(im.resize((cell, cell), Image.LANCZOS), (cx, cy))
        dr.rectangle([cx, cy, cx + cell, cy + cell], outline=(222, 220, 214), width=1)
        dr.text((cx, cy + cell + 8), f"方案{tag} · {name}", font=f_t, fill=(24, 24, 28))
        dr.text((cx, cy + cell + 52), desc, font=f_d, fill=(128, 128, 136))
    sp = os.path.join(outdir, "对比图.jpg")
    sheet.save(sp, quality=93, subsampling=1)
    print("  saved", sp)
    return results


if __name__ == "__main__":
    argv = sys.argv[1:]
    out_dir, canvas = None, CANVAS
    srcs = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("-o", "--out") and i + 1 < len(argv):
            out_dir = argv[i + 1]; i += 2; continue
        if a == "--canvas" and i + 1 < len(argv):
            canvas = int(argv[i + 1]); i += 2; continue
        srcs.append(a); i += 1

    if not srcs:
        print(__doc__.strip())
        sys.exit(1)

    base_out = out_dir or os.path.join(os.path.dirname(os.path.abspath(__file__)), "output")
    for k, s in enumerate(srcs, 1):
        print(f"[{k}] {s}")
        name = os.path.splitext(os.path.basename(s))[0][:8]
        fill_square(s, os.path.join(base_out, f"{k:02d}_{name}"), canvas=canvas)
