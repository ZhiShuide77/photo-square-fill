"""把项目打包成一个可双击打开的 HTML（file:// 也能跑）

原理：去掉 ES module 的 import/export，把 three.js、源码、几何和贴图全部内联，
几何用 base64 存字符串再 atob 解码成 ArrayBuffer，贴图用 data URI。
"""
import io
import re
import base64
from PIL import Image
import io as _io

ROOT = '.'
OUT = 'body-doodle-standalone.html'


def read(p):
    return io.open(p, encoding='utf-8').read()


# ---------- three.js ----------
three = read('vendor/three.module.js')
m = re.search(r'\nexport \{([^}]+)\};\s*$', three)
assert m, '未找到 three.js 的 export'
names = ', '.join(x.strip() for x in m.group(1).split(',') if x.strip())
three = three[:m.start()] + '\nconst THREE = { ' + names + ' };\n'

# ---------- 源码 ----------
def strip_module(src):
    src = re.sub(r"^import .*?;\s*$", '', src, flags=re.M)
    src = src.replace('export const ', 'const ').replace('export async function ', 'async function ').replace('export function ', 'function ').replace('export class ', 'class ')
    return src

skin = strip_module(read('src/skin.js'))
normals = strip_module(read('src/normals.js'))
morph = strip_module(read('src/morph.js'))
for a, b in [('clamp', '_mClamp'), ('smoothstep', '_mSmoothstep'), ('band', '_mBand')]:
    morph = re.sub(r'\b' + a + r'\b', b, morph)
paint = strip_module(read('src/paint.js'))

model = strip_module(read('src/model.js'))
# 内联数据读取
old_geo = """  if (!geoCache.has(id)) {
    geoCache.set(id, fetch(`./assets/bodies/${BODIES[id].geo}`).then((r) => r.arrayBuffer()).then(parseGeo));
  }"""
new_geo = """  if (!geoCache.has(id)) {
    geoCache.set(id, Promise.resolve(parseGeo(loadGeo(BODIES[id].geo))));
  }"""
assert old_geo in model
model = model.replace(old_geo, new_geo)

old_tex_pat = r"  const load = \(url\) =>\s*new Promise\(\(res, rej\) => \{[\s\S]*?img\.src = url;\s*\}\);"
new_tex = "  const load = (url) => loadImage(url);"
model, n = re.subn(old_tex_pat, new_tex, model)
assert n >= 1, 'load 替换失败'
model = model.replace('./assets/tex/${t}-albedo.jpg', '${t}-albedo.jpg')
model = model.replace('./assets/tex/${t}-normal.jpg', '${t}-normal.jpg')
model = model.replace('./assets/tex/${t}-orm.jpg', '${t}-orm.jpg')
# 六套皮肤的路径（prefix=bskin 新基底 / skin 旧 Anny，皮肤 id 用 currentSkin 变量）
model = model.replace('./assets/tex/${prefix}-${currentSkin}-albedo.png', '${prefix}-${currentSkin}-albedo.png')
model = model.replace('./assets/tex/${prefix}-${currentSkin}-normal.png', '${prefix}-${currentSkin}-normal.png')
model = model.replace('./assets/tex/${prefix}-${currentSkin}-rough.png', '${prefix}-${currentSkin}-rough.png')

main = strip_module(read('src/main.js'))
# top-level await 包进 async IIFE
main = '(async () => {\n' + main + '\n})().catch((e) => { console.error(e); document.body.insertAdjacentHTML("beforeend", "<pre style=\\"position:fixed;z-index:9999;background:#fff;color:#c00;padding:20px\\">" + e.message + "</pre>"); });'

# ---------- 数据 ----------
need_geo = ['blender-f.geo', 'blender-m.geo', 'anny-f.geo', 'anny-m.geo']
need_tex = ['mannequin-albedo.jpg', 'mannequin-normal.jpg', 'mannequin-orm.jpg']
# 六套拟真肌肤皮肤（烘焙生成）：bskin = Blender Studio 写实基底，skin = 旧 Anny
for _sk in ['warm', 'ivory', 'peach', 'tan', 'olive', 'deep']:
    for _ch in ['albedo', 'normal', 'rough']:
        need_tex.append('bskin-%s-%s.png' % (_sk, _ch))
        need_tex.append('skin-%s-%s.png' % (_sk, _ch))

geo_b64 = {}
for name in need_geo:
    b = io.open('assets/bodies/' + name, 'rb').read()
    geo_b64[name] = base64.b64encode(b).decode('ascii')

uri = {}
for name in need_tex:
    im = Image.open('assets/tex/' + name).convert('RGBA')
    if max(im.size) > 1024:
        im = im.resize((1024, 1024), Image.LANCZOS)
    buf = _io.BytesIO()
    im.save(buf, format='PNG', optimize=True)
    raw = buf.getvalue()
    uri[name] = [im.width, im.height, base64.b64encode(raw).decode('ascii')]

helpers = """
const GEO_B64 = %s;
const IMG_DATA = %s;
function loadGeo(name) {
  const s = GEO_B64[name];
  if (!s) throw new Error('缺少几何: ' + name);
  const bin = atob(s);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr.buffer;
}
async function loadImage(name) {
  const d = IMG_DATA[name];
  if (!d) throw new Error('缺少贴图: ' + name);
  const bin = atob(d[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: 'image/png' });
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close && bmp.close();
  return c;
}
""" % (
    '{' + ','.join('"%s":"%s"' % (k, v) for k, v in geo_b64.items()) + '}',
    '{' + ','.join('"%s":[%d,%d,"%s"]' % (k, v[0], v[1], v[2]) for k, v in uri.items()) + '}',
)

# ---------- HTML ----------
html = read('index.html')
html = re.sub(r'<script type="importmap">.*?</script>', '', html, flags=re.S)
html = re.sub(r'<script type="module" src="[^"]+"></script>', '', html)

bundle = '\n'.join([helpers, three, skin, normals, morph, model, paint, main])
html = html.replace('</body>', '<script>\n' + bundle + '\n</script>\n</body>')

io.open(OUT, 'w', encoding='utf-8').write(html)
import os
print('%s: %.1f MB' % (OUT, os.path.getsize(OUT) / 1024 / 1024))
