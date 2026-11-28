import * as THREE from 'three';
import { makeSkinMaps, makeSkinAlbedo } from './skin.js';
import { computeSmoothNormals } from './normals.js';

export const SKIN = '#D8C3A2';

/** 拟真肌肤的六套烘焙皮肤（tools/bake_skin.py 生成） */
export const SKINS = [
  { id: 'warm',   name: '暖米',   hex: '#f0d0c0' },
  { id: 'ivory',  name: '瓷白',   hex: '#f6ded4' },
  { id: 'peach',  name: '蜜桃',   hex: '#ecc0ae' },
  { id: 'tan',    name: '小麦',   hex: '#c99e82' },
  { id: 'olive',  name: '橄榄',   hex: '#c0a68a' },
  { id: 'deep',   name: '深棕',   hex: '#8a624e' },
];

/** Blender Studio Human Base Meshes v1.4.1 · Realistic（CC0），Castcut 网页优化版。
 *  身材是专业雕刻的真人比例，不再用高斯场手调胸臀。 */
export const BODIES = {
  'blender-f': { name: '写实基底·女', geo: 'blender-f.geo', tex: null, height: 1.568 },
  'blender-m': { name: '写实基底·男', geo: 'blender-m.geo', tex: null, height: 1.686 },
  // 旧模型保留，方便对比；不再作为默认
  'anny-f': { name: 'Anny 完整·女（旧）', geo: 'anny-f.geo', tex: null, height: 1.568 },
  'anny-m': { name: 'Anny 完整·男（旧）', geo: 'anny-m.geo', tex: null, height: 1.686 },
};

function parseGeo(buf) {
  const dv = new DataView(buf);
  const nv = dv.getUint32(4, true);
  const ni = dv.getUint32(8, true);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, 12, nv * 3), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buf, 12 + nv * 12, nv * 2), 2));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, 12 + nv * 12 + nv * 8, ni), 1));
  computeSmoothNormals(geometry);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const geoCache = new Map();
function fetchGeo(id) {
  if (!geoCache.has(id)) {
    geoCache.set(id, fetch(`./assets/bodies/${BODIES[id].geo}`).then((r) => r.arrayBuffer()).then(parseGeo));
  }
  return geoCache.get(id);
}

const texCache = new Map();
let currentSkin = 'warm';
async function fetchImages(id) {
  if (texCache.has(id)) return texCache.get(id);
  const t = BODIES[id].tex;
  if (!t) {
    // 拟真肌肤：新写实基底用 bskin 前缀，旧 Anny 用 skin 前缀
    const prefix = id.startsWith('blender') ? 'bskin' : 'skin';
    const key = 'nude-' + prefix + '-' + currentSkin;
    if (texCache.has(key)) return texCache.get(key);
    const load = (url) => new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('贴图加载失败: ' + url));
      img.src = url;
    });
    const p = Promise.all([
      load(`./assets/tex/${prefix}-${currentSkin}-albedo.png`),
      load(`./assets/tex/${prefix}-${currentSkin}-normal.png`),
      load(`./assets/tex/${prefix}-${currentSkin}-rough.png`),
    ]).then(([albedo, normal, orm]) => ({ albedo, normal, orm }));
    texCache.set(key, p);
    return p;
  }
  const load = (url) =>
    new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = url;
    });
  const p = Promise.all([
    load(`./assets/tex/${t}-albedo.jpg`),
    load(`./assets/tex/${t}-normal.jpg`),
    load(`./assets/tex/${t}-orm.jpg`),
  ]).then(([albedo, normal, orm]) => ({ albedo, normal, orm }));
  texCache.set(id, p);
  return p;
}

/**
 * 加载现成高模素体：几何 + 模型自带的 albedo / normal / roughness
 * albedo 会作为画布底色（涂鸦画在它上面，橡皮擦回原贴图）
 */
export async function loadBody({ id = 'anny-f', anisotropy = 4 } = {}) {
  const [geometry, imgs] = await Promise.all([fetchGeo(id), fetchImages(id)]);

  let normalTex;
  let ormTex;
  if (imgs.normal) {
    normalTex = new THREE.Texture(imgs.normal);
    normalTex.colorSpace = THREE.NoColorSpace;
    normalTex.anisotropy = anisotropy;
    normalTex.needsUpdate = true;
    ormTex = new THREE.Texture(imgs.orm);
    ormTex.colorSpace = THREE.NoColorSpace;
    ormTex.anisotropy = anisotropy;
    ormTex.needsUpdate = true;
  } else {
    const maps = makeSkinMaps(384);
    normalTex = maps.normalMap;
    ormTex = maps.roughnessMap;
  }

  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 1,
    roughnessMap: ormTex,
    normalMap: normalTex,
    normalScale: new THREE.Vector2(0.62, 0.62),
    // 去掉 clearcoat：它给的是一层均匀的塑料清漆高光，是“蜡像感”的主因。
    // 皮肤的高光来自角质层+油脂，用低强度、宽一点的 specular 更接近真人。
    clearcoat: 0.0,
    clearcoatRoughness: 0.5,
    specularIntensity: 0.5,
    envMapIntensity: 0.9,
    // 不再用自发光提亮暗部：自发光会抹平明暗、杀死体积感。
    // 暗部改由灯光 + 下方注入的次表面透光负责。
    emissive: 0x000000,
    emissiveIntensity: 0.0,
  });

  // 廉价次表面散射（SSS）：皮肤真正区别于塑料/蜡像的地方，是逆光时
  // 薄处（耳、鼻、手指、脸颊边缘）会透出暗红。这里在主光方向做背光透光，
  // 只在“背对光源的薄边缘”注入暖红，不碰正面，因此不会变成均匀 pink。
  // 用 onBeforeCompile 注入，避免引入外部 shader 文件，保持单文件打包。
  const sss = { dir: new THREE.Vector3(2.35, 4.3, 2.35).normalize(), color: new THREE.Color(0xff5a3c), power: 3.2, strength: 0.55 };
  material.userData.sss = sss;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSssDir = { value: sss.dir };
    shader.uniforms.uSssColor = { value: sss.color };
    shader.uniforms.uSssStrength = { value: sss.strength };
    shader.uniforms.uSssPower = { value: sss.power };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uSssDir;
uniform vec3 uSssColor;
uniform float uSssStrength;
uniform float uSssPower;`)
      .replace('#include <opaque_fragment>', `
// 背光透光：光穿过皮肤薄层。dot(view, -light) 在背光边缘为正，
// 乘 diffuse 让透红跟随肤色（深肤色不会发白）。
{
  vec3 sssL = normalize(uSssDir);
  float back = pow(clamp(dot(geometryViewDir, -sssL), 0.0, 1.0), uSssPower);
  float thin = 1.0 - abs(dot(geometryNormal, geometryViewDir));
  float sssAmt = back * thin * uSssStrength;
  outgoingLight += uSssColor * sssAmt * diffuseColor.rgb;
}
#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'skin-sss-v1';

  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  const group = new THREE.Group();
  group.add(mesh);

  const part = { id: 'body', mesh, su: 1, sv: 1 };
  mesh.userData.part = part;

  let current = id;
  async function setSkin(skinId) {
    if (!SKINS.some((x) => x.id === skinId) || skinId === currentSkin) return null;
    currentSkin = skinId;
    // 清掉 nude 贴图缓存，让 fetchImages 重新取新皮肤
    for (const k of [...texCache.keys()]) if (k.startsWith('nude-')) texCache.delete(k);
    const im = await fetchImages(current);
    material.normalMap.image = im.normal;
    material.normalMap.needsUpdate = true;
    material.roughnessMap.image = im.orm;
    material.roughnessMap.needsUpdate = true;
    return { albedo: im.albedo };
  }
  async function setBody(nextId) {
    if (nextId === current) return null;
    const [g, im] = await Promise.all([fetchGeo(nextId), fetchImages(nextId)]);
    mesh.geometry = g;
    if (im.normal) {
      material.normalMap.image = im.normal;
      material.normalMap.needsUpdate = true;
      material.roughnessMap.image = im.orm;
      material.roughnessMap.needsUpdate = true;
    } else {
      const maps = makeSkinMaps(384);
      material.normalMap = maps.normalMap;
      material.roughnessMap = maps.roughnessMap;
      material.needsUpdate = true;
    }
    current = nextId;
    return { albedo: im.albedo };
  }

  return { group, parts: [part], occluders: [], setBody, setSkin, albedo: imgs.albedo };
}
