# -*- coding: utf-8 -*-
"""批量跑 1:1 补方形, 并把每张图的 A / C 两版拼成一张总览, 用来验证同一套参数能否跨图通用。

用法:
    python 批量补方形.py <图片或目录> [更多...] [-o 输出目录] [-n 总览标题]

给目录时会取该目录下的 jpg/png/jpeg。
"""
import os
import sys
from PIL import Image, ImageDraw, ImageFont
from 照片补方形 import fill_square, FONT as _FONT

EXTS = (".jpg", ".jpeg", ".png", ".webp", ".bmp")


def _f(sz):
    return ImageFont.truetype(_FONT, sz) if _FONT else ImageFont.load_default()


def collect(args):
    jobs = []
    for a in args:
        if os.path.isdir(a):
            for fn in sorted(os.listdir(a)):
                if fn.lower().endswith(EXTS):
                    jobs.append(os.path.splitext(fn)[0][:16] + "\t" + os.path.join(a, fn))
        elif os.path.isfile(a):
            jobs.append(os.path.splitext(os.path.basename(a))[0][:16] + "\t" + a)
        else:
            print("跳过(不存在):", a)
    return [tuple(j.split("\t", 1)) for j in jobs]


if __name__ == "__main__":
    argv, out, title = [], None, "通用性验证 · 同一套代码"
    i = 0
    raw = sys.argv[1:]
    while i < len(raw):
        a = raw[i]
        if a in ("-o", "--out") and i + 1 < len(raw):
            out = raw[i + 1]; i += 2; continue
        if a in ("-n", "--title") and i + 1 < len(raw):
            title = raw[i + 1]; i += 2; continue
        argv.append(a); i += 1

    jobs = collect(argv)
    if not jobs:
        print(__doc__.strip())
        sys.exit(1)

    out = out or os.path.join(os.path.dirname(os.path.abspath(__file__)), "output", "batch")
    made = []
    for name, src in jobs:
        print("[", name, "]")
        try:
            made.append((name, fill_square(src, os.path.join(out, name))))
        except Exception as e:
            print("   失败:", e)

    # ---- 总览: 每张图取 A / C 两版并排 ----
    cell, pad, lab = 300, 16, 64
    W = pad * 3 + cell * 2
    H = 86 + len(made) * (cell + lab + pad)
    sheet = Image.new("RGB", (W, H), (250, 250, 248))
    dr = ImageDraw.Draw(sheet)
    dr.text((pad, 22), title, font=_f(30), fill=(26, 26, 30))
    dr.text((pad, 58), "左：方案A 无缝氛围    右：方案C 环境色延展", font=_f(18), fill=(120, 120, 128))
    for i, (name, res) in enumerate(made):
        y = 86 + i * (cell + lab + pad)
        for j, tag in enumerate(("A", "C")):
            item = [r for r in res if r[0] == tag]
            if not item:
                continue
            x = pad + j * (cell + pad)
            sheet.paste(Image.open(item[0][3]).resize((cell, cell), Image.LANCZOS), (x, y))
            dr.rectangle([x, y, x + cell, y + cell], outline=(220, 218, 212), width=1)
        dr.text((pad, y + cell + 8), name, font=_f(20), fill=(30, 30, 34))
    sp = os.path.join(out, "总览.jpg")
    sheet.save(sp, quality=92, subsampling=1)
    print("总览:", sp)
