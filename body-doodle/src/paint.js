import * as THREE from 'three';

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

/**
 * 在现成素体表面直接作画。
 * 射线命中 → uv + 命中三角 → 该处的 uv 密度 → 把屏幕笔宽换算成 uv 笔宽 → 画进贴图
 */
export class Painter {
  constructor({ renderer, scene, camera, dom, parts, skin, size = 2048, occluders = [], baseImage = null }) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.dom = dom;
    this.parts = parts;
    this.skin = skin;
    this.baseImage = baseImage;
    this._pat = null;
    this.size = size;
    this.byId = new Map(parts.map((p) => [p.id, p]));
    this.meshes = parts.map((p) => p.mesh);
    this.occluders = occluders;
    this.pickTargets = [...this.meshes, ...occluders];

    this.history = [];
    this.undone = [];
    this.stroke = null;
    this.locked = false;
    this.ray = new THREE.Raycaster();
    this.brush = { color: '#D4537E', px: 18, alpha: 1, tool: 'pen' };
    // 画布高度缓存：只在尺寸正常时更新。面板折叠/窗口拖拽的瞬间 clientHeight
    // 可能只有 1~2px，直接用它会让 worldPerPixel 暴涨，光标和笔宽被放大成满天条纹。
    this.viewH = 0;
    this.lastNormalJump = 0;
    this.lastCrossed = false;

    this.onStrokeStart = null;
    this.onStrokeEnd = null;
    this.onHit = null;
    this.onRelease = null;

    // 边缘推转：笔尖走到轮廓边缘并继续往外推时，锁定笔尖、把位移转成模型旋转。
    // facing = |法线·视线|，越接近 0 越靠近轮廓（正对相机为 1）。
    this.EDGE_FACING = 0.34;
    this.push = { active: false, anchor: null, lastClient: null, dir: { x: 0, y: 0 }, travel: 0, facing: 1 };
    this.onPushRotate = null;
    this.onPushStart = null;
    this.onPushEnd = null;

    this.skinRGB = [0, 0, 0];
    const tmp = new THREE.Color(skin);
    this.skinRGB = [tmp.r * 255, tmp.g * 255, tmp.b * 255];

    for (const p of parts) {
      p.baked = makeCanvas(size);
      p.view = makeCanvas(size);
      //  pristine 底图副本：bleed 靠它判断哪些像素是后画的笔迹。
      //  拟真肌肤是贴图而非纯色，不能用单个 skinRGB 比较。
      p.base = makeCanvas(size);
      const bctx = p.baked.getContext('2d', { willReadFrequently: true });
      this.fillBase(bctx);
      this.fillBase(p.base.getContext('2d', { willReadFrequently: true }));

      p.tex = new THREE.CanvasTexture(p.view);
      p.tex.colorSpace = THREE.SRGBColorSpace;
      p.tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      p.mesh.material.map = p.tex;
      p.mesh.material.color.set(0xffffff);
      p.mesh.material.needsUpdate = true;
      this.compose(p);
    }

    // UV 岛覆盖蒙版：bleed 用它区分「岛内像素」和「岛间空隙」，
    // 只在空隙里扩边，消除笔迹跨岛时的浅色锯齿缝。
    // 无论有没有底图都需要——新写实基底的 xatlas 展开 Island 很碎，
    // 没有 bleed 时大面积涂色会变成地图状的粉色斑块 + 浅色河流线。
    this.mask = parts.length === 1 ? this.buildMask(parts[0], size) : null;
    this.bind();
  }

  fillBase(ctx) {
    ctx.clearRect(0, 0, this.size, this.size);
    if (this.baseImage) {
      ctx.drawImage(this.baseImage, 0, 0, this.size, this.size);
    } else {
      ctx.fillStyle = this.skin;
      ctx.fillRect(0, 0, this.size, this.size);
    }
    this._pat = null;
  }

  /** 换素体/换肤色时把底图和底图副本一起换掉 */
  setBase(img) {
    this.baseImage = img;
    this._pat = null;
    for (const p of this.parts) {
      const ctx = p.base.getContext('2d', { willReadFrequently: true });
      this.fillBase(ctx);
    }
    this.reset();
  }

  pattern() {
    if (!this._pat && this.baseImage) {
      const ctx = this.parts[0].view.getContext('2d');
      // 直接从已按 size 缩放好的底图副本创建 pattern：
      // 原来对 1024 底图用 setTransform 放大 2 倍，坐标换算错位，
      // 橡皮擦会把底图采样到错误位置，呈现地图状浅色斑块。
      // p.base 已经是 size×size 的 1:1 副本，无需任何 transform。
      const pat = ctx.createPattern(this.parts[0].base, 'no-repeat');
      this._pat = pat;
    }
    return this._pat;
  }

  /** 把 uv 三角栅格化成覆盖率蒙版，用来判断哪些像素真正属于体表 */
  buildMask(part, size) {
    try {
      const geo = part.mesh.geometry;
      const uv = geo.attributes.uv.array;
      const idx = geo.index ? geo.index.array : null;
      if (!idx) return null;
      const c = makeCanvas(size);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#fff';
      // 必须分批：一次性把 3 万个三角形塞进同一条 path，Chrome 会静默丢弃，
      // 蒙版覆盖率变成 0，bleed 永远不生效 → 笔迹跨岛留下浅色缝。
      const BATCH = 3000;
      for (let start = 0; start < idx.length; start += BATCH * 3) {
        ctx.beginPath();
        const end = Math.min(start + BATCH * 3, idx.length);
        for (let i = start; i < end; i += 3) {
          const a = idx[i] * 2;
          const b = idx[i + 1] * 2;
          const d = idx[i + 2] * 2;
          ctx.moveTo(uv[a] * size, (1 - uv[a + 1]) * size);
          ctx.lineTo(uv[b] * size, (1 - uv[b + 1]) * size);
          ctx.lineTo(uv[d] * size, (1 - uv[d + 1]) * size);
          ctx.closePath();
        }
        ctx.fill();
      }
      const data = ctx.getImageData(0, 0, size, size).data;
      const m = new Uint8Array(size * size);
      for (let i = 0; i < m.length; i++) m[i] = data[i * 4 + 3] > 24 ? 1 : 0;
      return m;
    } catch (e) {
      return null;
    }
  }

  // ---------- 贴图合成 ----------

  compose(p, live) {
    const ctx = p.view.getContext('2d');
    ctx.clearRect(0, 0, this.size, this.size);
    ctx.drawImage(p.baked, 0, 0);
    if (live) {
      for (const seg of live.segs) {
        if (seg.partId === p.id) this.drawPath(ctx, seg, live);
      }
    }
    p.tex.needsUpdate = true;
  }

  /**
   * seg.points 里用 null 表示断笔（uv 图集里跨岛时不能连线）
   */
  /**
   * 每个采样点自带该处的 uv 笔宽 pt[2]（uv 单位）。
   * 逐段画线，段宽取两端均值 —— 这样笔宽跟着局部 UV 密度自适应，
   * 不会再出现「颈部落笔、往下越画越粗」。
   */
  drawPath(ctx, seg, stroke) {
    const pts = seg.points;
    if (!pts.length) return;
    const k = this.size;

    // 单点：画一个圆点
    if (pts.length === 1 && pts[0]) {
      const one = pts[0];
      ctx.save();
      ctx.globalAlpha = stroke.alpha;
      ctx.fillStyle = stroke.tex ? stroke.color : stroke.color;
      ctx.beginPath();
      ctx.arc(one[0] * k, this.size - one[1] * k, Math.max(one[2] * k * 0.5, 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.globalAlpha = stroke.alpha;
    const pat = stroke.tex && this.baseImage ? this.pattern() : null;
    ctx.strokeStyle = pat || stroke.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (!a || !b) continue;
      ctx.lineWidth = Math.max((a[2] + b[2]) * 0.5 * k, 0.5);
      ctx.beginPath();
      ctx.moveTo(a[0] * k, this.size - a[1] * k);
      ctx.lineTo(b[0] * k, this.size - b[1] * k);
      ctx.stroke();
    }
    ctx.restore();
  }

  boundsOf(seg, stroke) {
    const k = this.size;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const pt of seg.points) {
      if (!pt) continue;
      x0 = Math.min(x0, pt[0]);
      x1 = Math.max(x1, pt[0]);
      y0 = Math.min(y0, pt[1]);
      y1 = Math.max(y1, pt[1]);
    }
    if (x0 === Infinity) return null;
    return [x0 * k, this.size - y1 * k, x1 * k, this.size - y0 * k];
  }

  /**
   * 把已上色的像素向 uv 岛外的空隙扩 3px，消除贴图接缝处的浅色细线
   */
  bleed(p, box) {
    if (!this.mask) return;
    const size = this.size;
    const pad = 6;
    const x0 = Math.max(0, Math.floor(box[0]) - pad);
    const y0 = Math.max(0, Math.floor(box[1]) - pad);
    const x1 = Math.min(size, Math.ceil(box[2]) + pad);
    const y1 = Math.min(size, Math.ceil(box[3]) + pad);
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 2 || h <= 2 || w * h > size * size) return;

    const ctx = p.baked.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(x0, y0, w, h);
    const d = img.data;
    // 与 pristine 底图逐像素比较：拟真肌肤是彩色贴图，单个 skinRGB 判断会把
    // 整片皮肤都当成笔迹（或都当成底色），导致 bleed 完全失效。
    const base = p.base.getContext('2d', { willReadFrequently: true })
      .getImageData(x0, y0, w, h).data;
    const nr = this.mask;
    const isPaint = (i) =>
      Math.abs(d[i] - base[i]) > 12 || Math.abs(d[i + 1] - base[i + 1]) > 12 ||
      Math.abs(d[i + 2] - base[i + 2]) > 12;

    for (let pass = 0; pass < 3; pass++) {
      const src = new Uint8ClampedArray(d);
      const srcPaint = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) srcPaint[i] = isPaint(i * 4) ? 1 : 0;
      let changed = false;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const gi = (y + y0) * size + (x + x0);
          // 只填 UV 岛外的 atlas padding；岛内像素是真实体表，
          // 乱填会把细笔迹糊成色块。
          if (nr[gi]) continue;
          const i = (y * w + x) * 4;
          if (srcPaint[y * w + x]) continue;
          let r = 0;
          let g = 0;
          let b = 0;
          let n = 0;
          for (let k = 0; k < 4; k++) {
            const nx = x + (k === 0 ? -1 : k === 1 ? 1 : 0);
            const ny = y + (k === 2 ? -1 : k === 3 ? 1 : 0);
            const ni = ny * w + nx;
            if (!srcPaint[ni]) continue;
            const j = ni * 4;
            r += src[j];
            g += src[j + 1];
            b += src[j + 2];
            n++;
          }
          if (n) {
            d[i] = r / n;
            d[i + 1] = g / n;
            d[i + 2] = b / n;
            d[i + 3] = 255;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    ctx.putImageData(img, x0, y0);
  }

  // ---------- 命中检测 ----------

  pick(ev) {
    const rect = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      -((ev.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.ray.setFromCamera(ndc, this.camera);
    const hits = this.ray.intersectObjects(this.pickTargets, false);
    return hits[0] || null;
  }

  /**
   * 连续表面拾取（涂鸦滚动专用）。
   * 人体是闭合曲面，一条射线会命中多处（躯干正面、手臂、背面……）。
   * pick() 取 hits[0]（离相机最近），相机一转、手臂挡到笔尖前时，
   * 最近命中会从躯干瞬间切成手臂，笔迹就“跳”到手臂上。
   * 这里改为：在所有命中里选与「上一笔世界点」最近的那一个（沿表面连续），
   * 若全都离得过远则说明这一处皮肤已被完全挡住，宁可断笔也不跨部位跳走。
   */
  pickContinuous(ev, maxWorldStep = 0.05) {
    const rect = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      -((ev.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.ray.setFromCamera(ndc, this.camera);
    const hits = this.ray.intersectObjects(this.pickTargets, false);
    if (!hits.length) return null;
    if (!this.lastWorld) return hits[0];
    let best = hits[0];
    let bestD = hits[0].point.distanceTo(this.lastWorld);
    for (let i = 1; i < hits.length; i++) {
      const d = hits[i].point.distanceTo(this.lastWorld);
      if (d < bestD) { best = hits[i]; bestD = d; }
    }
    // 相邻两笔的世界位移来自相机转动，实测每步 < 0.01m；手臂/躯干之间 > 0.08m。
    // 超过阈值 = 当前皮肤被完全遮挡，断笔等待下一帧，而不是瞬移到手臂。
    return bestD <= maxWorldStep ? best : null;
  }

  /** 由 resize() 调用；只接受正常高度，避免 1~2px 的瞬态值污染笔宽/光标 */
  noteViewport(h) {
    if (Number.isFinite(h) && h >= 80) this.viewH = h;
  }

  worldPerPixel(distance) {
    const live = this.dom.clientHeight;
    // 正常尺寸优先用实时值；异常小尺寸时回退到缓存，再不行用 80px 兜底。
    const h = live >= 80 ? live : this.viewH >= 80 ? this.viewH : 80;
    const fov = (this.camera.fov * Math.PI) / 180;
    return (2 * Math.tan(fov / 2) * distance) / h;
  }

  /**
   * 笔迹在皮肤上的物理宽度（世界单位）——固定值，不随相机远近改变。
   * 之前用 worldPerPixel(hit.distance)，相机越远命中点越远、worldW 越大，
   * 于是同一档笔粗在远景画出来更粗、近景更细。这里改用一个固定的参考距离
   * 标定：px 直接对应皮肤上一个恒定的物理尺寸，所见即所得。
   */
  worldBrushWidth() {
    const REFERENCE_DIST = 1.35;
    return this.brush.px * this.worldPerPixel(REFERENCE_DIST);
  }

  /**
   * 命中点的平滑法线。必须用 hit.normal（Three.js 按顶点法线插值），
   * 不能用 hit.face.normal（平面法线）：后者在 16k 面模型上相邻面夹角常有 30°+，
   * 拿它判断「是否跨部位」会把连续皮肤误判成断笔，画出虚线。
   */
  normalAt(hit) {
    const src = hit && (hit.normal || (hit.face && hit.face.normal));
    if (!src) return null;
    return src.clone().transformDirection(hit.object.matrixWorld).normalize();
  }

  /** 命中点的法线与视线夹角余弦的绝对值：1=正对相机，0=轮廓边缘 */
  facingAt(hit) {
    const n = this.normalAt(hit);
    if (!n) return 1;
    const v = this.camera.position.clone().sub(hit.point).normalize();
    return Math.abs(n.dot(v));
  }

  /** 笔尖在屏幕上是否正在向身体外侧推（相对身体中心的投影方向） */
  isPushingOutward(clientX, clientY, dx, dy) {
    const mesh = this.parts[0] && this.parts[0].mesh;
    if (!mesh || !mesh.geometry.boundingSphere) return true;
    const center = mesh.geometry.boundingSphere.center.clone().applyMatrix4(mesh.matrixWorld).project(this.camera);
    const rect = this.dom.getBoundingClientRect();
    const cx = rect.left + (center.x * 0.5 + 0.5) * rect.width;
    const cy = rect.top + (-center.y * 0.5 + 0.5) * rect.height;
    const ox = clientX - cx;
    const oy = clientY - cy;
    return ox * dx + oy * dy > 0;
  }

  /** 沿鼠标→身体中心方向回退，找到最靠近鼠标的命中点；用于推转时笔尖贴住身体 */
  pickTowardCenter(clientX, clientY) {
    const direct = this.pick({ clientX, clientY });
    if (direct) return direct;
    const mesh = this.parts[0] && this.parts[0].mesh;
    if (!mesh || !mesh.geometry.boundingSphere) return null;
    const center = mesh.geometry.boundingSphere.center.clone().applyMatrix4(mesh.matrixWorld).project(this.camera);
    const rect = this.dom.getBoundingClientRect();
    const cx = rect.left + (center.x * 0.5 + 0.5) * rect.width;
    const cy = rect.top + (-center.y * 0.5 + 0.5) * rect.height;
    // 只做小幅回退（最多 24px）：推转时笔尖应贴着边缘，而不是跳回身体深处
    const vx = cx - clientX;
    const vy = cy - clientY;
    const len = Math.hypot(vx, vy) || 1;
    const ux = vx / len;
    const uy = vy / len;
    for (let d = 1; d <= 24; d += 1) {
      const hit = this.pick({ clientX: clientX + ux * d, clientY: clientY + uy * d });
      if (hit) return hit;
    }
    return null;
  }

  /** 进入推转模式：笔尖锚定在轮廓，之后的位移全部转成模型旋转 */
  beginPush(clientX, clientY, facing, worldPoint) {
    this.push.active = true;
    this.push.anchor = { x: clientX, y: clientY };
    this.push.lastClient = { x: clientX, y: clientY };
    this.push.travel = 0;
    this.push.facing = facing;
    this.push.world = worldPoint ? worldPoint.clone() : null;
    if (this.onPushStart) this.onPushStart();
  }

  endPush() {
    if (!this.push.active) return;
    this.push.active = false;
    this.push.anchor = null;
    this.push.lastClient = null;
    this.push.world = null;
    if (this.onPushEnd) this.onPushEnd();
  }

  /**
   * 预计算每个顶点的 uv 密度：取该顶点所有相邻三角形的平均值。
   * 单三角形太小，面积/uv 面积的比值抖动很大（实测相邻采样能从 1.60 跳到 0.99），
   * 直接用它算笔宽会让同一笔忽粗忽细。顶点邻域平均后稳定得多。
   */
  vertexScales(geo) {
    if (geo.userData._uvScales) return geo.userData._uvScales;
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    const idx = geo.index;
    const n = pos.count;
    const sum = new Float64Array(n);
    const cnt = new Float32Array(n);
    if (idx) {
      const ia = idx.array;
      for (let i = 0; i < ia.length; i += 3) {
        const a = ia[i], b = ia[i + 1], c = ia[i + 2];
        const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
        const bx = pos.getX(b) - ax, by = pos.getY(b) - ay, bz = pos.getZ(b) - az;
        const cx = pos.getX(c) - ax, cy = pos.getY(c) - ay, cz = pos.getZ(c) - az;
        const nx = by * cz - bz * cy;
        const ny = bz * cx - bx * cz;
        const nz = bx * cy - by * cx;
        const area3 = 0.5 * Math.hypot(nx, ny, nz);
        const ua = uv.getX(a), va = uv.getY(a);
        const ub = uv.getX(b) - ua, vb = uv.getY(b) - va;
        const uc = uv.getX(c) - ua, vc = uv.getY(c) - va;
        const areaUV = 0.5 * Math.abs(ub * vc - vb * uc);
        if (!(area3 > 0) || !(areaUV > 1e-14)) continue;
        const s = Math.min(50, Math.sqrt(area3 / areaUV));
        sum[a] += s; cnt[a]++;
        sum[b] += s; cnt[b]++;
        sum[c] += s; cnt[c]++;
      }
    }
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = cnt[i] ? sum[i] / cnt[i] : 1;
    geo.userData._uvScales = out;
    return out;
  }

  /** 命中三角的三个顶点密度取平均 —— 该处每个 uv 单位对应多少世界长度 */
  uvScaleAt(hit) {
    const f = hit.face;
    if (!f) return 1;
    const v = this.vertexScales(hit.object.geometry);
    return (v[f.a] + v[f.b] + v[f.c]) / 3 || 1;
  }

  // ---------- 事件 ----------

  bind() {
    const dom = this.dom;
    dom.addEventListener('pointerdown', (e) => this.onDown(e), true);
    dom.addEventListener('pointermove', (e) => this.onMove(e), true);
    window.addEventListener('pointerup', (e) => this.onUp(e), true);
    window.addEventListener('pointercancel', (e) => this.onUp(e), true);
  }

  onDown(ev) {
    if (ev.button !== 0 || this.locked) return;
    const hit = this.pick(ev);
    if (!hit) return;
    const part = hit.object.userData.part;
    if (!part) return;
    // 必须在创建 stroke 之前锁定拾取相机：落笔动画期间拾取用的是最终拉近状态。
    if (this.onStrokeStart) this.onStrokeStart(part, hit.point);

    const uvScale = this.uvScaleAt(hit);
    const worldW = this.worldBrushWidth();
    this.stroke = {
      color: this.brush.tool === 'eraser' ? this.skin : this.brush.color,
      alpha: this.brush.tool === 'eraser' ? 1 : this.brush.alpha,
      tex: this.brush.tool === 'eraser',
      width: worldW,
      s: uvScale,
      segs: [
        {
          partId: part.id,
          // [u, v, 该处 uv 笔宽] —— 笔宽逐点算，整笔不再共用一个尺度
          points: [[hit.uv.x, hit.uv.y, worldW / Math.max(uvScale, 1e-4)]],
        },
      ],
    };
    this.lastUV = hit.uv.clone();
    this.lastWorld = hit.point.clone();
    this.lastFace = hit.faceIndex;
    this.lastNormal = this.normalAt(hit);
    this.lastNormalJump = 0;
    this.lastCrossed = false;
    this.lastClient = { x: ev.clientX, y: ev.clientY };
    if (this.onHit) this.onHit(hit);
    try {
      this.dom.setPointerCapture(ev.pointerId);
    } catch (err) {
      /* ignore */
    }
    this.compose(part, this.stroke);
    ev.preventDefault();
  }

  pushHit(hit, pushing = false) {
    if (this.onHit) this.onHit(hit);
    const part = hit.object.userData.part;
    if (!part) {
      if (this.stroke.segs.length) {
        const last = this.stroke.segs[this.stroke.segs.length - 1];
        if (last.points[last.points.length - 1] !== null) last.points.push(null);
      }
      return null;
    }

    // 自适应跨岛判据：正常表面上 UV 位移 ≈ 世界位移 / 局部 uvScale。
    // 实测正常采样 dUV ≈ expectUV，跨 UV 岛会骤增到几倍以上。
    // 固定阈值（原来的 0.3）太松，0.1~0.3 的真实跨岛跳变会被连成斜线画到别处。
    const sLocal = this.uvScaleAt(hit);
    const dUV = Math.hypot(hit.uv.x - this.lastUV.x, hit.uv.y - this.lastUV.y);
    const dW = this.lastWorld ? hit.point.distanceTo(this.lastWorld) : 0;
    const expectUV = dW / Math.max(sLocal, 0.05);
    // 法线夹角：跨到相邻手指时，射线从一根手指侧面跳到另一根，法线会突变（实测 93°）。
    // 这是比 UV 跳变强得多的信号——手指 UV 岛挨得近，UV 跳变只有 0.012 容易被漏掉。
    let normalJump = 0;
    if (this.lastNormal) {
      const n = this.normalAt(hit);
      if (n) normalJump = this.lastNormal.angleTo(n) * 180 / Math.PI;
    }
    // 面索引跳跃大但世界位移极小 = 射线从一根手指穿到另一根（几何上不相邻）
    let faceJump = 0;
    if (this.lastFace != null && hit.faceIndex != null) faceJump = Math.abs(hit.faceIndex - this.lastFace);
    const teleported = faceJump > 200 && dW < 0.02 && dUV > 0.001;
    const crossed = dUV > Math.max(expectUV * 3.0, 0.0035) || dW > 0.09 || normalJump > 28;
    this.lastNormalJump = normalJump;
    this.lastCrossed = crossed;
    if (crossed) {
      const seg = this.stroke.segs[this.stroke.segs.length - 1];
      if (seg.points[seg.points.length - 1] !== null) seg.points.push(null);
    }
    this.lastUV.copy(hit.uv);
    this.lastWorld.copy(hit.point);
    this.lastFace = hit.faceIndex;
    this.lastNormal = this.normalAt(hit);

    let seg = this.stroke.segs[this.stroke.segs.length - 1];
    if (seg.partId !== part.id) {
      seg = { partId: part.id, points: [] };
      this.stroke.segs.push(seg);
    }
    const px = hit.uv.x;
    const py = hit.uv.y;
    const uvW = this.stroke.width / Math.max(sLocal, 1e-4);
    const last = [...seg.points].reverse().find((v) => v);
    if (last && !crossed) {
      const d = Math.hypot(px - last[0], py - last[1]);
      if (d < 0.0002) return null;
    }
    seg.points.push([px, py, uvW]);
    return part;
  }

  onMove(ev) {
    if (!this.stroke) return;
    const from = this.lastClient || { x: ev.clientX, y: ev.clientY };
    const dx = ev.clientX - from.x;
    const dy = ev.clientY - from.y;
    const dist = Math.hypot(dx, dy);
    // 沿鼠标轨迹补采样，快速拖动也不会留下断点
    const steps = Math.min(5, Math.max(1, Math.ceil(dist / 7)));
    const touched = new Set();
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const hit = this.pick({ clientX: from.x + dx * t, clientY: from.y + dy * t });
      if (!hit) {
        // 射线落空（缝隙/轮廓外）必须断笔，否则下一步会把两侧连成一条横线
        const seg = this.stroke.segs[this.stroke.segs.length - 1];
        if (seg && seg.points[seg.points.length - 1] !== null) seg.points.push(null);
        continue;
      }
      const p = this.pushHit(hit);
      if (p) touched.add(p);
    }
    this.lastClient = { x: ev.clientX, y: ev.clientY };
    for (const p of touched) this.compose(p, this.stroke);
  }

  onUp() {
    if (!this.stroke) return;
    this.endPush();
    const stroke = this.stroke;
    this.stroke = null;
    this.commit(stroke);
    if (this.onStrokeEnd) this.onStrokeEnd();
    if (this.onRelease) this.onRelease();
  }

  /** 中途取消（如切换双指手势）：丢弃当前笔迹并复位所有落笔期状态 */
  cancel() {
    if (!this.stroke) return;
    this.endPush();
    this.stroke = null;
    this.lastClient = null;
    if (this.onStrokeEnd) this.onStrokeEnd();
    if (this.onRelease) this.onRelease();
  }

  commit(stroke) {
    const touched = new Set();
    for (const seg of stroke.segs) {
      const p = this.byId.get(seg.partId);
      if (!p) continue;
      const ctx = p.baked.getContext('2d', { willReadFrequently: true });
      this.drawPath(ctx, seg, stroke);
      const box = this.boundsOf(seg, stroke);
      if (box) this.bleed(p, box);
      touched.add(p);
    }
    for (const p of touched) this.compose(p);
    this.history.push(stroke);
    this.undone.length = 0;
    return touched;
  }

  // ---------- 撤销 / 重做 / 清空 ----------

  rebuild(ids) {
    const targets = ids || new Set(this.history.flatMap((s) => s.segs.map((g) => g.partId)));
    for (const id of targets) {
      const p = this.byId.get(id);
      if (!p) continue;
      const ctx = p.baked.getContext('2d', { willReadFrequently: true });
      this.fillBase(ctx);
      let box = null;
      for (const s of this.history) {
        for (const seg of s.segs) {
          if (seg.partId !== id) continue;
          this.drawPath(ctx, seg, s);
          const b = this.boundsOf(seg, s);
          if (b) {
            box = box
              ? [
                  Math.min(box[0], b[0]),
                  Math.min(box[1], b[1]),
                  Math.max(box[2], b[2]),
                  Math.max(box[3], b[3]),
                ]
              : b;
          }
        }
      }
      if (box) this.bleed(p, box);
      this.compose(p);
    }
  }

  undo() {
    if (!this.history.length) return false;
    const s = this.history.pop();
    this.undone.push(s);
    this.rebuild(new Set(s.segs.map((g) => g.partId)));
    return true;
  }

  redo() {
    if (!this.undone.length) return false;
    const s = this.undone.pop();
    this.history.push(s);
    const touched = new Set();
    for (const seg of s.segs) {
      const p = this.byId.get(seg.partId);
      if (!p) continue;
      const ctx = p.baked.getContext('2d', { willReadFrequently: true });
      this.drawPath(ctx, seg, s);
      touched.add(p);
    }
    for (const p of touched) this.compose(p);
    return true;
  }

  reset() {
    this.history = [];
    this.undone = [];
    this.stroke = null;
    for (const p of this.parts) {
      const ctx = p.baked.getContext('2d', { willReadFrequently: true });
      this.fillBase(ctx);
      this.compose(p);
    }
  }

  clear() {
    const ids = new Set(this.history.flatMap((s) => s.segs.map((g) => g.partId)));
    this.history = [];
    this.undone = [];
    this.rebuild(ids.size ? ids : new Set());
  }

  exportPNG(name = 'body-doodle') {
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}-${Date.now()}.png`;
    a.click();
  }
}
