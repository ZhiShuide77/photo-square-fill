"""从 full-quality GLB 里同时导出几何 + 贴图

用法: py tools/extract_full.py <id> <glb>
输出: assets/bodies/<id>.geo  assets/tex/<id>-albedo.jpg / -normal.jpg / -orm.jpg
"""
import io
import json
import os
import struct
import sys

from PIL import Image, ImageFile
ImageFile.LOAD_TRUNCATED_IMAGES = True


def read_glb(path):
    d = io.open(path, 'rb').read()
    _, _, length = struct.unpack('<III', d[:12])
    off = 12
    js = bin_chunk = None
    while off < length:
        clen, ctype = struct.unpack('<II', d[off:off + 8])
        off += 8
        if ctype == 0x4E4F534A:
            js = json.loads(d[off:off + clen])
        elif ctype == 0x004E4942:
            bin_chunk = d[off:off + clen]
        off += clen
    return js, bin_chunk


def img_bytes(js, bin_chunk, tex_idx):
    idx = js['textures'][tex_idx].get('source', tex_idx)   # texture -> image
    bv = js['bufferViews'][js['images'][idx]['bufferView']]
    o = bv.get('byteOffset', 0)
    return bin_chunk[o:o + bv['byteLength']]


def main(bid, glb):
    js, bin_chunk = read_glb(glb)
    mat = js['materials'][0]
    pbr = mat.get('pbrMetallicRoughness', {})
    slots = {
        'albedo': pbr.get('baseColorTexture', {}).get('index'),
        'orm': pbr.get('metallicRoughnessTexture', {}).get('index'),
        'normal': (mat.get('normalTexture') or {}).get('index'),
    }
    os.makedirs('assets/tex', exist_ok=True)
    for name, idx in slots.items():
        if idx is None:
            print(f'  {name}: none')
            continue
        im = Image.open(io.BytesIO(img_bytes(js, bin_chunk, idx))).convert('RGB')
        w = 2048 if name != 'orm' else 1024
        if im.width > w:
            im = im.resize((w, w), Image.LANCZOS)
        out = f'assets/tex/{bid}-{name}.jpg'
        im.save(out, quality=88, optimize=True)
        print(f'  {name}: {im.size} -> {out} {round(os.path.getsize(out)/1024)}KB')

    tris = sum(js['accessors'][p['indices']]['count'] // 3
               for me in js['meshes'] for p in me['primitives'])
    print(f'  tris={tris}')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
