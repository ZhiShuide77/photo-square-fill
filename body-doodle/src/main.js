import * as THREE from 'three';
import { loadBody, SKIN, SKINS } from './model.js';
import { Painter } from './paint.js';
import { makeMorpher } from './morph.js';
import { computeSmoothNormals } from './normals.js';

const stage = document.getElementById('stage');
const glCanvas = document.getElementById('gl');
const cursorEl = document.getElementById('cursor');
const hintEl = document.getElementById('hint');
const narrow = window.innerWidth < 900;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---------- 渲染器 ----------
const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#3b3a38');

const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);
// 拾取专用相机：落笔拉近动画期间，渲染相机在缓慢移动，但拾取必须锁定在
// 最终的拉近状态，否则鼠标没动、hit.uv 却跟着相机漂移，笔迹会碎成断点。
const pickCamera = camera.clone();

// ---------- 环境反射 ----------
function envTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#9a9a96');
  g.addColorStop(0.42, '#7d7c77');
  g.addColorStop(0.66, '#5c5a54');
  g.addColorStop(1, '#37352f');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  const rg = ctx.createRadialGradient(140, 58, 4, 140, 58, 130);
  rg.addColorStop(0, 'rgba(255,255,255,1)');
  rg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, 512, 256);
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromEquirectangular(envTexture()).texture;

// ---------- 影棚：环形背景墙 + 地面 ----------
const FLOOR_EDGE = '#4a4640';

function wallTexture() {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#262521');
  g.addColorStop(0.34, '#2e2c28');
  g.addColorStop(0.62, '#3a3732');
  g.addColorStop(0.84, '#444039');
  g.addColorStop(1, FLOOR_EDGE);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function floorTexture() {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s * 0.5, s * 0.5, s * 0.04, s * 0.5, s * 0.5, s * 0.5);
  g.addColorStop(0, '#59544b');
  g.addColorStop(0.32, '#504b43');
  g.addColorStop(0.68, '#4a4640');
  g.addColorStop(1, FLOOR_EDGE);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const wall = new THREE.Mesh(
  new THREE.CylinderGeometry(6.5, 6.5, 9, 72, 1, true),
  new THREE.MeshBasicMaterial({ map: wallTexture(), side: THREE.BackSide, fog: false })
);
wall.position.y = 4.5;
scene.add(wall);

const floor = new THREE.Mesh(
  new THREE.CircleGeometry(6.5, 96),
  new THREE.MeshBasicMaterial({ map: floorTexture(), fog: false })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

function contactShadowTexture() {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.02, s / 2, s / 2, s * 0.5);
  g.addColorStop(0, 'rgba(70,58,40,0.6)');
  g.addColorStop(0.32, 'rgba(70,58,40,0.32)');
  g.addColorStop(0.64, 'rgba(70,58,40,0.09)');
  g.addColorStop(1, 'rgba(70,58,40,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const shadowPool = new THREE.Mesh(
  new THREE.PlaneGeometry(1.45, 0.96),
  new THREE.MeshBasicMaterial({
    map: contactShadowTexture(),
    transparent: true,
    depthWrite: false,
    fog: false,
  })
);
shadowPool.rotation.x = -Math.PI / 2;
shadowPool.position.set(0.02, 0.0018, -0.02);
shadowPool.renderOrder = 1;
scene.add(shadowPool);

// 背景光斑：让模特背后有一圈柔光，画面有纵深
function glowTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(198,206,220,0.55)');
  g.addColorStop(0.3, 'rgba(150,158,172,0.28)');
  g.addColorStop(0.68, 'rgba(110,116,128,0.08)');
  g.addColorStop(1, 'rgba(90,95,105,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const glow = new THREE.Sprite(
  new THREE.SpriteMaterial({
    map: glowTexture(),
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
    color: 0xc8d2e0,
    fog: false,
  })
);
glow.scale.set(5.2, 3.4, 1);
glow.position.set(0, 1.45, -3.4);
scene.add(glow);

// ---------- 灯光 ----------
// 恢复明暗交界线：降低环境补光、提高主光，让皮肤重新有体积感。
// 暗部不再靠自发光死撑，而是靠 SSS 透红 + 少量补光，避免蜡像般的平涂。
scene.add(new THREE.HemisphereLight(0xfff4ec, 0x8a7060, 0.20));

const key = new THREE.DirectionalLight(0xfff4e8, 2.35);
key.position.set(2.35, 4.3, 2.35);
scene.add(key);

const fill = new THREE.DirectionalLight(0xdce4f2, 0.22);
fill.position.set(-3.4, 1.5, 1.6);
scene.add(fill);

const rim = new THREE.DirectionalLight(0xfff0e6, 0.9);
rim.position.set(-1.9, 2.8, -3.2);
scene.add(rim);

// ---------- 人偶 ----------
const { group, parts, occluders, setBody, setSkin, albedo } = await loadBody({
  id: 'blender-f',
  anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
});
// 关键：模型本体在世界坐标固定不动。转的是「视角」= 相机绕身体做轨道运动，
// 而不是转模型。这样画在皮肤上的笔迹永远跟着皮肤，不会被绕原点的旋转甩走。
group.position.set(0, 0, 0);
scene.add(group);

let morpher = makeMorpher(parts[0].mesh.geometry);
// 默认且后续测试载体固定为拟真肌肤，不再以木头人偶作为默认或测试对象。
let currentBodyId = 'blender-f';
let currentSkinId = 'warm';
let lastHitInfo = null;
let stablePos = null;
let stableNrm = null;
let dentDirty = false;
const press = { active: false, point: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), radius: 0.04, depth: 0.01, soft: 1 };
// 捏捏乐：按住皮肤沿法线拉起一块，松手弹回原状。
// point/normal 是命中点在模型局部坐标里的锚点与朝外法线；
// amount 是当前拉伸量（世界单位），goal 是拖动目标，vel 用于弹性回弹。
const pinch = {
  state: 'idle', // idle | hold | settle
  point: new THREE.Vector3(),
  normal: new THREE.Vector3(0, 0, 1),
  dir: new THREE.Vector3(), // 拖动方向在切平面上的单位向量
  right: new THREE.Vector3(),
  up: new THREE.Vector3(),
  radius: 0.12,
  amount: 0,
  goal: 0,
  vel: 0,
  wpp: 0.003,
  start: null,
  pointerId: null,
  maxPull: 0.075,
  threshold: 0.012,
};
const shape = { height: 0, build: 0, muscle: 0, shoulder: 0 };
let shapeDirty = false;
let normalClock = 0;

function applyShape() {
  morpher.apply(shape);
  resetPinch();
  stablePos = null;
  stableNrm = null;
  dentDirty = true;
  shapeDirty = true;
}

/** 笔尖压下去时，在皮肤表面做一个真实的凹陷 */
function applyDent() {
  const geo = parts[0].mesh.geometry;
  const attr = geo.attributes.position;
  const nrm = geo.attributes.normal;
  if (!stablePos || stablePos.length !== attr.array.length) {
    stablePos = attr.array.slice();
    stableNrm = nrm.array.slice();
  }
  const arr = attr.array;
  arr.set(stablePos);
  // 捏拉：以锚点为中心沿法线方向拉起一块皮肤（高斯衰减），
  // 与笔尖压痕共用同一份稳定基态，二者互不叠加污染。
  if (pinch.amount > 1e-6) {
    const r2 = pinch.radius * pinch.radius;
    const push = pinch.amount;
    for (let i = 0; i < arr.length; i += 3) {
      const dx = arr[i] - pinch.point.x;
      const dy = arr[i + 1] - pinch.point.y;
      const dz = arr[i + 2] - pinch.point.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      const dot = stableNrm[i] * pinch.normal.x + stableNrm[i + 1] * pinch.normal.y + stableNrm[i + 2] * pinch.normal.z;
      if (!Number.isFinite(dot) || dot <= 0.1) continue;
      // 向外拉（远离身体）。两层平滑衰减：
      // 1) (1 - d²/r²)² 在半径边界恰好为 0，避免硬切的锥面/断口；
      // 2) 朝向权重用 smoothstep(0.1→0.55) 代替「dot<0.3 直接跳过 + min(1,dot*1.4)」，
      //    后者会在阈值处从 0 跳到 0.42，形成一圈可见的台阶环。
      const t = 1 - d2 / r2;
      const f = clamp((dot - 0.1) / 0.45, 0, 1);
      const w = t * t * f * f * (3 - 2 * f);
      if (!Number.isFinite(w)) continue;
      const lift = push * w;
      // 沿锚点法线（而不是每个顶点自己的法线）拉起：边缘顶点的法线朝侧面，
      // 若各自沿自己的法线推会翻出蘑菇状硬边；统一沿锚点法线才像捏起一层皮。
      arr[i] += pinch.normal.x * lift + pinch.dir.x * lift * 0.35;
      arr[i + 1] += pinch.normal.y * lift + pinch.dir.y * lift * 0.35;
      arr[i + 2] += pinch.normal.z * lift + pinch.dir.z * lift * 0.35;
    }
  }
  if (press.active) {
    const r2 = press.radius * press.radius;
    for (let i = 0; i < arr.length; i += 3) {
      const dx = arr[i] - press.point.x;
      const dy = arr[i + 1] - press.point.y;
      const dz = arr[i + 2] - press.point.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      // 只压法线朝向笔尖的顶点（点积>0.35）。背面/指缝对侧的点不拉，
      // 否则同一个球把两侧顶点都向内推会产生自交的菱形面。
      // 必须用稳定法线判断方向：computeVertexNormals 会在极少数退化三角上产生 NaN，
      // 若用实时 nrm 做判据，NaN < 0.35 为 false 会把 NaN 写回顶点，逐帧扩散成黑洞。
      const dot = (stableNrm[i] * press.normal.x + stableNrm[i + 1] * press.normal.y + stableNrm[i + 2] * press.normal.z);
      if (!Number.isFinite(dot) || dot < 0.35) continue;
      const k = press.depth * Math.exp(-3.2 * d2 / r2) * Math.min(1, dot * 1.4);
      if (!Number.isFinite(k)) continue;
      arr[i] -= stableNrm[i] * k;
      arr[i + 1] -= stableNrm[i + 1] * k;
      arr[i + 2] -= stableNrm[i + 2] * k;
    }
  }
  attr.needsUpdate = true;
  computeSmoothNormals(geo);
  geo.computeBoundingSphere();
  dentDirty = false;
}

const painter = new Painter({
  renderer,
  scene,
  camera: pickCamera,
  dom: glCanvas,
  parts,
  occluders,
  skin: SKIN,
  baseImage: albedo,
  size: narrow ? 1024 : 2048,
});

// ---------- 转台式相机（空白拖拽用；涂鸦时相机不动） ----------
// 相机做球坐标轨道：位置绕注视点 cam.target 转，lookAt 始终朝注视点。
// 模型 group 不参与任何旋转（group.rotation.y 恒为 0）。
// 涂鸦滚动/无限画布那整套「笔尖驱动相机旋转」的逻辑已按用户要求回退掉，
// 现在笔尖只跟随鼠标在皮肤上画，划出身体就断笔。
const _orbitPos = new THREE.Vector3();
const _orbitUp = new THREE.Vector3();

/** 把拾取相机同步到渲染相机（非落笔动画期间两者必须一致） */
function syncPickCamera() {
  pickCamera.position.copy(camera.position);
  pickCamera.up.copy(camera.up);
  pickCamera.quaternion.copy(camera.quaternion);
  pickCamera.fov = camera.fov;
  pickCamera.aspect = camera.aspect;
  pickCamera.near = camera.near;
  pickCamera.far = camera.far;
  pickCamera.updateProjectionMatrix();
  pickCamera.updateMatrixWorld(true);
}

/** 把拾取相机单独摆到拉近后的终点；渲染相机随后再慢慢动画过去 */
function setPickCamera(dist, target) {
  const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw);
  const sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
  pickCamera.position.set(
    target.x + sy * cp * dist,
    target.y + sp * dist,
    target.z + cy * cp * dist
  );
  pickCamera.up.set(-sy * sp, cp, -cy * sp);
  pickCamera.lookAt(target);
  pickCamera.fov = camera.fov;
  pickCamera.aspect = camera.aspect;
  pickCamera.near = camera.near;
  pickCamera.far = camera.far;
  pickCamera.updateProjectionMatrix();
  pickCamera.updateMatrixWorld(true);
}

function applyCameraOrbit() {
  const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw);
  const sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
  _orbitPos.set(
    cam.target.x + sy * cp * cam.dist,
    cam.target.y + sp * cam.dist,
    cam.target.z + cy * cp * cam.dist
  );
  camera.position.copy(_orbitPos);
  // 球坐标 up，避免正上/正下方 lookAt 翻转跳变
  _orbitUp.set(-sy * sp, cp, -cy * sp);
  camera.up.copy(_orbitUp);
  camera.lookAt(cam.target);
  camera.updateMatrixWorld(true);
  // 落笔拉近的「进入」动画期间，拾取相机必须停在终点不动
  if (!paintZoom || paintZoom.phase !== 'in') syncPickCamera();
}

// ---------- 贴合表面的 3D 笔尖 ----------
// 光标不再是屏幕上的一个圈，而是真的贴在皮肤上、跟着曲面倾斜、会被身体挡住的圆环
function ringTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const R = s / 2 - 8;
  // 外圈白描边：深色颜料上也看得见
  ctx.strokeStyle = 'rgba(255,255,255,0.96)';
  ctx.lineWidth = 17;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, R, 0, Math.PI * 2);
  ctx.stroke();
  // 内圈深色细环：浅色皮肤上也看得见
  ctx.strokeStyle = 'rgba(18,14,11,1)';
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, R, 0, Math.PI * 2);
  ctx.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function crossTexture(color = '#000000') {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const draw = (w, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(s / 2, s * 0.33);
    ctx.lineTo(s / 2, s * 0.67);
    ctx.moveTo(s * 0.33, s / 2);
    ctx.lineTo(s * 0.67, s / 2);
    ctx.stroke();
  };
  draw(15, 'rgba(255,255,255,0.95)');
  draw(7.5, color);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function haloTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.16, s / 2, s / 2, s * 0.5);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.52, 'rgba(255,255,255,0.04)');
  g.addColorStop(0.78, 'rgba(255,255,255,0.3)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function dotTexture(color = '#000000') {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s * 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s * 0.24, 0, Math.PI * 2);
  ctx.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const brushHalo = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({
    map: haloTexture(),
    transparent: true,
    depthWrite: false,
    color: 0x453a2c,
    opacity: 0.55,
    side: THREE.DoubleSide,
  })
);
const brushRing = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({
    map: ringTexture(),
    transparent: true,
    depthWrite: false,
    color: 0xffffff,
    opacity: 1,
    side: THREE.DoubleSide,
  })
);
const brushCross = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({
    map: crossTexture(),
    transparent: true,
    depthWrite: false,
    color: 0xffffff,
    opacity: 0.32,
    side: THREE.DoubleSide,
  })
);
const brushDot = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({
    map: dotTexture(),
    transparent: true,
    depthWrite: false,
    color: 0xffffff,
    opacity: 1,
    side: THREE.DoubleSide,
  })
);
brushCross.visible = false;
const brushCursor = new THREE.Group();
brushCursor.add(brushHalo, brushRing, brushCross, brushDot);
brushCursor.visible = false;
scene.add(brushCursor);

const _up = new THREE.Vector3(0, 0, 1);
const _n = new THREE.Vector3();
const _cursorPos = new THREE.Vector3();

function updateBrushCursor(ev) {
  if (painter.locked || dragMode === 'rotate' || dragMode === 'pan' || dragMode === 'pinch') {
    brushCursor.visible = false;
    return;
  }
  const hit = painter.pick(ev);
  if (!hit) {
    brushCursor.visible = false;
    cursorEl.classList.add('on');
    return;
  }
  cursorEl.classList.remove('on');
  brushCursor.visible = true;
  _n.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).normalize();
  // 光标贴皮的微小偏移固定，不再随半径增长；否则放大时会被越推越远离皮肤。
  const offset = 0.0015;
  _cursorPos.copy(hit.point).addScaledVector(_n, offset);
  // 用「相机到光标实际位置」的距离算屏幕缩放，而不是相机到模型中心。
  const cursorDist = _cursorPos.distanceTo(camera.position);
  const wpp = painter.worldPerPixel(cursorDist);
  // PlaneGeometry 的 scale 是「世界尺寸」，而 worldBrushWidth()/wpp 算出的是「屏幕像素」。
  // 之前把像素值当世界尺寸用，放大时 wpp 变小 → 像素数暴涨 → 圆环被撑成大黑圈。
  const brushWorld = painter.worldBrushWidth(); // 笔迹直径（世界单位，固定物理宽度）
  const minRingWorld = 18 * wpp;                 // 圆环最小可见直径 = 18px
  const ringD = Math.min(Math.max(brushWorld, minRingWorld), 0.06); // 世界直径 + 上限
  const ringR = ringD / 2;
  brushCursor.position.copy(_cursorPos);
  brushCursor.quaternion.setFromUnitVectors(_up, _n);
  brushRing.visible = true;
  brushRing.scale.setScalar(ringD * (painter.stroke ? 0.92 : 1));
  brushCross.visible = state.cursor === 'cross';
  brushCross.scale.setScalar(Math.min(Math.max(ringD * 1.15, 18 * wpp), 0.07));
  brushDot.visible = state.cursor === 'dot';
  brushDot.scale.setScalar(Math.min(6.4 * wpp, 0.03));
  brushHalo.scale.setScalar(Math.min(Math.max(ringD * 1.8, 24 * wpp), 0.12));
  brushHalo.material.opacity = painter.stroke ? 0.78 : 0.5;
}

// ---------- 转台式相机 ----------
// 转的是模特，不是相机 —— 任何缩放级别都能转到想看的角度
const cam = {
  dist: narrow ? 4.25 : 3.56,
  distGoal: narrow ? 4.25 : 3.56,
  pitch: 0.12,
  pitchGoal: 0.12,
  yaw: 0,
  yawGoal: 0,
  target: new THREE.Vector3(0, 0.87, 0),
  targetGoal: new THREE.Vector3(0, 0.87, 0),
};
const MIN_D = 0.32;
const MAX_D = 5.2;

function worldPerPixel() {
  // 复用 Painter 的稳定高度缓存：面板瞬态缩到 1~2px 时不会把平移量放大
  return painter.worldPerPixel(cam.dist);
}

function updateCamera(now = performance.now()) {
  if (paintZoom && (paintZoom.phase === 'in' || paintZoom.phase === 'out')) {
    // 落笔/松手拉近走时间缓动：420ms ease-out，肉眼看得见但不拖沓。
    const t = clamp((now - paintZoom.start) / paintZoom.duration, 0, 1);
    const e = 1 - Math.pow(1 - t, 3);
    cam.dist = paintZoom.fromDist + (paintZoom.toDist - paintZoom.fromDist) * e;
    cam.target.lerpVectors(paintZoom.fromTarget, paintZoom.toTarget, e);
    if (t >= 1) {
      if (paintZoom.phase === 'in') paintZoom.phase = 'hold';
      else paintZoom = null;
    }
  } else {
    const k = 0.2;
    cam.dist += (cam.distGoal - cam.dist) * k;
    cam.pitch += (cam.pitchGoal - cam.pitch) * k;
    cam.yaw += (cam.yawGoal - cam.yaw) * k;
    cam.target.lerp(cam.targetGoal, k);
  }
  // 模型本体永远不转（世界坐标固定）；视角变化全部由相机承担。
  applyCameraOrbit();
}

function panBy(dx, dy) {
  const w = worldPerPixel();
  cam.targetGoal.x = clamp(cam.targetGoal.x - dx * w, -1.1, 1.1);
  cam.targetGoal.y = clamp(cam.targetGoal.y + dy * w, -0.6, 2.6);
}

function zoomBy(factor) {
  cam.distGoal = clamp(cam.distGoal * factor, MIN_D, MAX_D);
}

// ---------- 视角档位 ----------
const focusPresets = {
  full: { y: 0.86, d: narrow ? 4.35 : 3.72 },
  head: { y: 1.44, d: narrow ? 1.02 : 0.86 },
  upper: { y: 1.14, d: narrow ? 1.75 : 1.52 },
  lower: { y: 0.48, d: narrow ? 1.75 : 1.55 },
};
const viewYaw = { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 };
let focus = 'full';
let angle = 'front';

function setYaw(target) {
  const cur = cam.yawGoal;
  const TAU = Math.PI * 2;
  let d = (((target - cur + Math.PI) % TAU) + TAU) % TAU - Math.PI;
  cam.yawGoal = cur + d;
}

function applyView() {
  const p = focusPresets[focus];
  setYaw(viewYaw[angle]);
  cam.pitchGoal = 0.12;
  cam.distGoal = p.d;
  cam.targetGoal.set(0, p.y, 0);
  // 切换视角走 setYaw/pitchGoal/distGoal，applyCameraOrbit 每帧据此摆机位，无需额外复位
}

function setActive(sel, attr, val) {
  document.querySelectorAll(sel).forEach((b) => b.classList.toggle('active', b.dataset[attr] === val));
}

document.querySelectorAll('#viewbar [data-focus]').forEach((b) => {
  b.addEventListener('click', () => {
    focus = b.dataset.focus;
    setActive('#viewbar [data-focus]', 'focus', focus);
    applyView();
  });
});
document.querySelectorAll('#viewbar [data-view]').forEach((b) => {
  b.addEventListener('click', () => {
    angle = b.dataset.view;
    setActive('#viewbar [data-view]', 'view', angle);
    applyView();
  });
});

painter.onHit = (hit) => {
  press.active = true;
  hit.object.worldToLocal(press.point.copy(hit.point));
  // 局部法线：只压朝向笔尖这一侧的面，不拉背面/邻指（否则几何自交成菱形）
  if (hit.face) {
    press.normal.copy(hit.face.normal).normalize();
  }
  press.radius = Math.max(painter.worldBrushWidth() * 1.4, 0.02);
  // 手指/关节是骨头，几乎没有软组织，按压力度大幅降低
  const p = press.point;
  const isFinger = Math.abs(p.x) > 0.30 && p.y > 0.78 && p.y < 1.12;
  const isJoint = Math.abs(p.y - 0.45) < 0.06 || Math.abs(p.y - 1.28) < 0.05;
  press.soft = isFinger ? 0.12 : (isJoint ? 0.4 : 1);
  press.depth = Math.min(0.022, 0.008 + painter.brush.px * 0.0006) * press.soft;
  dentDirty = true;
  lastHitInfo = {
    uv: [Number(hit.uv.x.toFixed(5)), Number(hit.uv.y.toFixed(5))],
    local: [Number(p.x.toFixed(4)), Number(p.y.toFixed(4)), Number(p.z.toFixed(4))],
    faceIndex: hit.faceIndex ?? null,
    normalJumpDeg: painter.lastNormalJump == null ? null : Number(painter.lastNormalJump.toFixed(1)),
    crossed: !!painter.lastCrossed,
  };
};
painter.onRelease = () => {
  press.active = false;
  dentDirty = true;
  restorePaintZoom();
};

// 落笔拉近：渲染相机用 420ms 缓动平滑推近，松手再平滑还原。
// 关键：拾取相机在落笔瞬间就锁到终点，整笔期间完全不动 —— 画面在动，
// 但鼠标拾取用的相机静止，所以 UV 不跳、笔迹不碎。
// 锚点 = 落笔的笔尖世界点：target' = P + k·(target − P)，dist' = k·dist，
// 点 P 的投影在拉伸前后保持不动。
let paintZoom = null;
const PAINT_ZOOM_MS = 420;
function zoomInForPaint(anchor) {
  if (paintZoom) return;
  const fromDist = cam.distGoal;
  const fromTarget = cam.targetGoal.clone();
  const k = clamp(fromDist * 0.68, MIN_D, MAX_D) / fromDist;
  const toDist = fromDist * k;
  const toTarget = fromTarget.clone();
  if (anchor) {
    const diff = toTarget.clone().sub(anchor);
    toTarget.copy(anchor).addScaledVector(diff, k);
  }
  paintZoom = {
    phase: 'in',
    start: performance.now(),
    duration: PAINT_ZOOM_MS,
    fromDist,
    fromTarget,
    toDist,
    toTarget,
    dist: fromDist,
    target: fromTarget.clone(),
  };
  cam.distGoal = toDist;
  cam.targetGoal.copy(toTarget);
  // 拾取相机立刻站到终点；渲染相机由 updateCamera 慢慢追过去
  setPickCamera(toDist, toTarget);
}
function restorePaintZoom() {
  if (!paintZoom) return;
  paintZoom.phase = 'out';
  paintZoom.start = performance.now();
  paintZoom.fromDist = cam.dist;
  paintZoom.fromTarget = cam.target.clone();
  paintZoom.toDist = paintZoom.dist;
  paintZoom.toTarget = paintZoom.target.clone();
  cam.distGoal = paintZoom.dist;
  cam.targetGoal.copy(paintZoom.target);
}

painter.onStrokeStart = (part, anchor) => {
  hideHint();
  cursorEl.classList.add('on');
  zoomInForPaint(anchor);
};
painter.onStrokeEnd = () => {
  restorePaintZoom();
  refreshButtons();
};

// ---------- 手势：拖动转模特 / 双指缩放平移 ----------
const pointers = new Map();
let dragMode = null;
let last = { x: 0, y: 0 };
let pinchRef = null;

/** 把屏幕拖动方向换算成模型局部的切平面方向 */
function pinchDragDirection(hit, dx, dy) {
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const worldDir = right.multiplyScalar(dx).addScaledVector(up, -dy);
  if (worldDir.lengthSq() < 1e-9) return null;
  worldDir.normalize();
  const mesh = hit.object;
  mesh.updateMatrixWorld(true);
  const a = mesh.worldToLocal(hit.point.clone());
  const b = mesh.worldToLocal(hit.point.clone().addScaledVector(worldDir, 0.1));
  const local = b.sub(a).normalize();
  // 去掉法线分量，只在切平面上拽，避免把皮肤往身体里推
  local.addScaledVector(pinch.normal, -local.dot(pinch.normal));
  if (local.lengthSq() < 1e-9) return null;
  return local.normalize();
}

function startPinch(e) {
  const hit = painter.pick(e);
  if (!hit || !hit.object.userData.part) return false;
  pinch.state = 'hold';
  pinch.point.copy(hit.object.worldToLocal(hit.point.clone()));
  pinch.normal.copy(hit.face ? hit.face.normal : (hit.normal || new THREE.Vector3(0, 0, 1))).normalize();
  pinch.radius = Math.max(0.09, Math.min(0.16, painter.worldBrushWidth() * 12));
  pinch.wpp = painter.worldPerPixel(hit.distance);
  pinch.amount = 0;
  pinch.goal = 0;
  pinch.vel = 0;
  pinch.dir.set(0, 0, 0);
  pinch.start = { x: e.clientX, y: e.clientY };
  pinch.pointerId = e.pointerId;
  pinch.hit = hit;
  hideHint();
  cursorEl.classList.add('on');
  return true;
}

function movePinch(e) {
  if (pinch.state !== 'hold' || e.pointerId !== pinch.pointerId) return;
  const dx = e.clientX - pinch.start.x;
  const dy = e.clientY - pinch.start.y;
  const dist = Math.hypot(dx, dy);
  // 屏幕像素 → 世界拉伸量；gain 让手感跟手，maxPull 上限防止皮肤被拉穿。
  pinch.goal = Math.min(pinch.maxPull, dist * pinch.wpp * 2.1);
  const d = pinchDragDirection(pinch.hit, dx, dy);
  if (d) pinch.dir.copy(d);
  dentDirty = true;
}

function releasePinch() {
  if (pinch.state !== 'hold') return;
  pinch.state = 'settle'; // 松手一律弹回；拉得极短时弹性大到几乎瞬间归位
  pinch.goal = 0;
  pinch.start = null;
  pinch.pointerId = null;
  pinch.hit = null;
}

function resetPinch() {
  pinch.state = 'idle';
  pinch.amount = 0;
  pinch.goal = 0;
  pinch.vel = 0;
  pinch.start = null;
  pinch.pointerId = null;
  pinch.hit = null;
  dentDirty = true;
}

/** 每帧推进弹性：比阈值小的拉伸用更大的回弹系数，几乎松手即还原 */
function stepPinch() {
  if (pinch.state === 'idle') return;
  const snap = pinch.state === 'settle' && pinch.amount < pinch.threshold;
  const k = snap ? 0.42 : 0.16;
  const damp = snap ? 0.55 : 0.78;
  pinch.vel = (pinch.vel + (pinch.goal - pinch.amount) * k) * damp;
  pinch.amount = Math.max(0, pinch.amount + pinch.vel);
  dentDirty = true;
  if (pinch.state === 'settle' && pinch.amount < 1e-4 && Math.abs(pinch.vel) < 1e-4) {
    resetPinch();
  }
}

glCanvas.addEventListener('pointerdown', (e) => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (state.tool === 'pinch' && e.button === 0 && pointers.size === 1) {
    if (startPinch(e)) {
      dragMode = 'squish';
      e.preventDefault();
      return;
    }
  }
  if (pointers.size >= 2) {
    if (painter.stroke) painter.cancel();
    if (pinch.state === 'hold') releasePinch();
    const [a, b] = [...pointers.values()];
    pinchRef = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    dragMode = 'pinch';
    return;
  }
  dragMode = painter.stroke ? null : e.button === 1 ? 'pan' : 'rotate';
  last = { x: e.clientX, y: e.clientY };
});

window.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (dragMode === 'squish') {
    movePinch(e);
    return;
  }
  if (painter.stroke) return;

  if (pointers.size >= 2 && pinchRef) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    if (d > 4 && pinchRef.d > 4) zoomBy(pinchRef.d / d);
    panBy(mx - pinchRef.mx, my - pinchRef.my);
    pinchRef = { d, mx, my };
    return;
  }

  if (dragMode === 'rotate') {
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    // 空白拖拽 = 抓着转台上的模型转：往右拖，模型正面跟着手往右转。
    // 相机绕身体的 yaw 要反向（yaw 增大会让相机右绕、画面里模型反而左转），故取 -dx。
    cam.yawGoal -= dx * 0.0092;
    cam.pitchGoal = clamp(cam.pitchGoal + dy * 0.0042, -0.32, 0.6);
    last = { x: e.clientX, y: e.clientY };
  } else if (dragMode === 'pan') {
    panBy(e.clientX - last.x, e.clientY - last.y);
    last = { x: e.clientX, y: e.clientY };
  }
});

function endPointer(e) {
  pointers.delete(e.pointerId);
  if (dragMode === 'squish') releasePinch();
  if (pointers.size < 2) pinchRef = null;
  if (pointers.size === 0) dragMode = null;
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);

glCanvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    // 绘画/拉近期间相机必须完全静止，否则 hit.distance 一直在变，笔迹会跳、
    // 光标大小也会跟着闪。松手还原后再接受滚轮缩放。
    if (painter.stroke || paintZoom) return;
    zoomBy(Math.exp(clamp(e.deltaY, -240, 240) * 0.0016));
  },
  { passive: false }
);

// ---------- 界面状态 ----------
const state = { tool: 'pen', color: '#D4537E', px: 8, alpha: 1, cursor: 'dot' };
const SHAPE_IDS = {
  height: 'shapeHeight', build: 'shapeBuild', muscle: 'shapeMuscle',
  shoulder: 'shapeShoulder',
};
const BODY_PRESETS = {
  'blender-f': { height: 100, build: 0, muscle: 0, shoulder: 0 },
  'blender-m': { height: 100, build: 0, muscle: 0, shoulder: 0 },
  'anny-f': { height: 100, build: 0, muscle: 0, shoulder: 0 },
  'anny-m': { height: 100, build: 0, muscle: 0, shoulder: 0 },
};
let spaceHeld = false;

let markerColor = null;
function refreshMarkerColor() {
  if (markerColor === state.color) return;
  markerColor = state.color;
  if (brushDot.material.map) brushDot.material.map.dispose();
  brushDot.material.map = dotTexture(state.color);
  brushDot.material.needsUpdate = true;
  if (brushCross.material.map) brushCross.material.map.dispose();
  brushCross.material.map = crossTexture(state.color);
  brushCross.material.needsUpdate = true;
}

function syncBrush() {
  refreshMarkerColor();
  painter.brush.color = state.color;
  painter.brush.px = state.px;
  painter.brush.alpha = state.alpha;
  painter.brush.tool = state.tool === 'eraser' ? 'eraser' : 'pen';
  cursorEl.style.width = `${state.px}px`;
  cursorEl.style.height = `${state.px}px`;
  // 捏工具锁住画笔（不落笔），但光标要保留，方便看准捏哪块皮肤。
  const rotating = state.tool === 'rotate' || spaceHeld;
  painter.locked = rotating || state.tool === 'pinch';
  stage.classList.toggle('rotating', rotating);
  cursorEl.style.opacity = rotating ? '0' : '';
}

function refreshButtons() {
  document.getElementById('btnUndo').disabled = painter.history.length === 0;
  document.getElementById('btnRedo').disabled = painter.undone.length === 0;
  document.getElementById('btnClear').disabled = painter.history.length === 0;
}

document.querySelectorAll('.tool').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    document.querySelectorAll('.tool').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.tool = btn.dataset.tool;
    if (state.tool !== 'pinch') resetPinch();
    syncBrush();
  });
});

document.querySelectorAll('#cursors .chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('#cursors .chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    state.cursor = chip.dataset.cursor;
  });
});

document.querySelectorAll('.sw').forEach((sw) => {
  sw.addEventListener('click', () => {
    document.querySelectorAll('.sw').forEach((s) => s.classList.remove('active'));
    sw.classList.add('active');
    state.color = sw.dataset.color;
    document.getElementById('customColor').value = state.color.toLowerCase();
    if (state.tool === 'eraser') {
      state.tool = 'pen';
      document.querySelectorAll('.tool').forEach((b) => {
        b.classList.toggle('active', b.dataset.tool === 'pen');
      });
    }
    syncBrush();
  });
});

document.getElementById('customColor').addEventListener('input', (e) => {
  state.color = e.target.value;
  document.querySelectorAll('.sw').forEach((s) => s.classList.remove('active'));
  if (state.tool === 'eraser') state.tool = 'pen';
  syncBrush();
});

const sizeInput = document.getElementById('size');
const sizeVal = document.getElementById('sizeVal');
sizeInput.addEventListener('input', () => {
  state.px = Number(sizeInput.value);
  sizeVal.textContent = state.px;
  syncBrush();
});

const alphaInput = document.getElementById('alpha');
const alphaVal = document.getElementById('alphaVal');
alphaInput.addEventListener('input', () => {
  state.alpha = Number(alphaInput.value) / 100;
  alphaVal.textContent = `${alphaInput.value}%`;
  syncBrush();
});

const shapeInputs = [
  ['shapeHeight', 'shapeHeightVal', 'height', (v) => v / 100 - 1, (v) => `${v}%`],
  ['shapeBuild', 'shapeBuildVal', 'build', (v) => v / 100, (v) => v],
  ['shapeMuscle', 'shapeMuscleVal', 'muscle', (v) => v / 100, (v) => v],
  ['shapeShoulder', 'shapeShoulderVal', 'shoulder', (v) => v / 100, (v) => v],
];
shapeInputs.forEach(([id, outId, key, conv, label]) => {
  const el = document.getElementById(id);
  const out = document.getElementById(outId);
  el.addEventListener('input', () => {
    shape[key] = conv(Number(el.value));
    out.textContent = label(Number(el.value));
    applyShape();
  });
});
function syncShapeValues() {
  shapeInputs.forEach(([id, outId, key, conv, label]) => {
    const v = Number(document.getElementById(id).value);
    shape[key] = conv(v);
    document.getElementById(outId).textContent = label(v);
  });
}

document.getElementById('shapeReset').addEventListener('click', () => {
  shapeInputs.forEach(([id, outId, key, conv, label]) => {
    const el = document.getElementById(id);
    el.value = key === 'height' ? '100' : '0';
    shape[key] = conv(Number(el.value));
    document.getElementById(outId).textContent = label(Number(el.value));
  });
  applyShape();
  applyView();
});

document.getElementById('btnUndo').addEventListener('click', () => {
  painter.undo();
  refreshButtons();
});
document.getElementById('btnRedo').addEventListener('click', () => {
  painter.redo();
  refreshButtons();
});
document.getElementById('btnClear').addEventListener('click', () => {
  painter.clear();
  refreshButtons();
});
document.getElementById('btnSave').addEventListener('click', () => painter.exportPNG());

// ---------- 拟真肌肤：六套烘焙皮肤 ----------
function buildSkinChips() {
  const host = document.getElementById('skins');
  if (!host) return;
  for (const sk of SKINS) {
    const b = document.createElement('button');
    b.className = 'skin-chip' + (sk.id === 'warm' ? ' active' : '');
    b.dataset.skin = sk.id;
    b.title = sk.name;
    const dot = document.createElement('i');
    dot.style.background = sk.hex;
    const label = document.createElement('span');
    label.textContent = sk.name;
    b.append(dot, label);
    b.addEventListener('click', async () => {
      document.querySelectorAll('#skins .skin-chip').forEach((c) => c.classList.remove('active'));
      b.classList.add('active');
      document.body.style.cursor = 'progress';
      try {
        const res = await setSkin(sk.id);
        currentSkinId = sk.id;
        if (res) painter.setBase(res.albedo);
      } finally {
        document.body.style.cursor = '';
      }
    });
    host.appendChild(b);
  }
}
buildSkinChips();

document.querySelectorAll('#bodies .chip').forEach((chip) => {
  chip.addEventListener('click', async () => {
    if (chip.classList.contains('active')) return;
    document.querySelectorAll('#bodies .chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    document.body.style.cursor = 'progress';
    try {
      const res = await setBody(chip.dataset.body);
      if (res) {
        currentBodyId = chip.dataset.body;
        stablePos = null;
        stableNrm = null;
        painter.setBase(res.albedo);
        refreshButtons();
        morpher = makeMorpher(parts[0].mesh.geometry);
        const preset = BODY_PRESETS[chip.dataset.body];
        if (preset) {
          for (const [key, val] of Object.entries(preset)) {
            document.getElementById(SHAPE_IDS[key]).value = String(val);
          }
          syncShapeValues();
        }
        applyShape();
      }
    } finally {
      document.body.style.cursor = '';
    }
    applyView();
  });
});

const panel = document.getElementById('panel');
document.getElementById('panelToggle').addEventListener('click', () => panel.classList.toggle('open'));

function hideHint() {
  hintEl.classList.add('hide');
}

// ---------- 键盘 ----------
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !spaceHeld) {
    spaceHeld = true;
    syncBrush();
    e.preventDefault();
  }
  if ((e.key === 'z' || e.key === 'Z') && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    if (e.shiftKey) painter.redo();
    else painter.undo();
    refreshButtons();
  }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    spaceHeld = false;
    syncBrush();
  }
});

// ---------- 指针光标 ----------
glCanvas.addEventListener('pointermove', (e) => {
  const rect = stage.getBoundingClientRect();
  cursorEl.style.left = `${e.clientX - rect.left}px`;
  cursorEl.style.top = `${e.clientY - rect.top}px`;
  updateBrushCursor(e);
});
glCanvas.addEventListener('pointerleave', () => {
  cursorEl.classList.remove('on');
  brushCursor.visible = false;
});
glCanvas.addEventListener('pointerdown', () => hideHint());

// ---------- 自适应 ----------
function resize() {
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  painter.noteViewport(h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  pickCamera.aspect = w / h;
  pickCamera.updateProjectionMatrix();
  // 尺寸变化后旧的光标位置/缩放可能已失效，隐藏到下一次 pointermove 再重算
  brushCursor.visible = false;
  cursorEl.classList.remove('on');
}
new ResizeObserver(resize).observe(stage);
resize();

// ---------- 主循环 ----------
function tick(now) {
  requestAnimationFrame(tick);
  if (painter.stroke) cursorEl.classList.remove('on');
  if (shapeDirty && (!normalClock || now - normalClock > 70)) {
    computeSmoothNormals(parts[0].mesh.geometry);
    normalClock = now;
    shapeDirty = false;
    stablePos = null;
    stableNrm = null;
  }
  stepPinch();
  if (dentDirty || press.active) applyDent();
  updateCamera(now);
  renderer.render(scene, camera);
}
tick();
updateCamera();

syncBrush();
refreshButtons();

window.__app = {
  ready: true,
  painter,
  camera,
  cam,
  parts,
  state,
  renderer,
  scene,
  group,
  press,
  pinch,
  applyView,
  setFocus: (f) => {
    focus = f;
    applyView();
  },
  setAngle: (a) => {
    angle = a;
    applyView();
  },
  projectLocal: (x, y, z) => {
    group.updateMatrixWorld(true);
    const v = new THREE.Vector3(x, y, z).applyMatrix4(group.matrixWorld).project(camera);
    return {
      x: Number(((v.x * 0.5 + 0.5) * stage.clientWidth).toFixed(1)),
      y: Number(((-v.y * 0.5 + 0.5) * stage.clientHeight).toFixed(1)),
      depth: Number(v.z.toFixed(4)),
    };
  },
  getStableArrays: () => ({ pos: stablePos, nrm: stableNrm }),
  getDentStats: () => {
    if (!stablePos) return null;
    const arr = parts[0].mesh.geometry.attributes.position.array;
    let max = 0;
    let count = 0;
    for (let i = 0; i < arr.length; i += 3) {
      const d = Math.hypot(arr[i] - stablePos[i], arr[i + 1] - stablePos[i + 1], arr[i + 2] - stablePos[i + 2]);
      if (d > 1e-6) count++;
      if (d > max) max = d;
    }
    return { max: Number(max.toFixed(5)), vertices: count };
  },
};

// 供自动化测试读取当前可见状态；坐标约定：stage 左上角为原点，x 向右，y 向下。
window.render_game_to_text = () => JSON.stringify({
  coordinateSystem: 'stage pixels: origin top-left, x right, y down',
  ready: !!window.__app?.ready,
  body: currentBodyId,
  skin: currentSkinId,
  tool: state.tool,
  color: state.color,
  brushPx: state.px,
  alpha: state.alpha,
  cursor: state.cursor,
  view: {
    focus,
    angle,
    dist: Number(cam.dist.toFixed(3)),
    yaw: Number(cam.yaw.toFixed(3)),
    target: [Number(cam.target.x.toFixed(3)), Number(cam.target.y.toFixed(3)), Number(cam.target.z.toFixed(3))],
  },
  stage: { width: stage.clientWidth, height: stage.clientHeight },
  stroke: {
    active: !!painter.stroke,
    history: painter.history.length,
    undone: painter.undone.length,
  },
  shape: { ...shape },
  push: {
    zoomed: !!paintZoom,
    distGoal: Number(cam.distGoal.toFixed(3)),
  },
  press: {
    active: press.active,
    soft: press.soft,
    depth: Number(press.depth.toFixed(5)),
    radius: Number(press.radius.toFixed(5)),
    local: [Number(press.point.x.toFixed(4)), Number(press.point.y.toFixed(4)), Number(press.point.z.toFixed(4))],
  },
  pinch: {
    state: pinch.state,
    amount: Number(pinch.amount.toFixed(5)),
    goal: Number(pinch.goal.toFixed(5)),
    radius: Number(pinch.radius.toFixed(5)),
    local: [Number(pinch.point.x.toFixed(4)), Number(pinch.point.y.toFixed(4)), Number(pinch.point.z.toFixed(4))],
  },
  lastHit: lastHitInfo,
});
