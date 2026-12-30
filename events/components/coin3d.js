// 纪念币 3D 查看器（FUYIBA 纪念币模板 v3）
// - 几何：events/assets/coins/coin-base.glb（币体 / 硬齿边 / 双同心环 / 主题浮雕）
// - 铭文：按赛事版本（edition）与等级（tier）实时用 canvas 排版成 PBR 贴图（底色 / 法线 / 粗糙度），文字可编程替换
// - 材质：铜 / 银 / 香槟金 / 棱彩钻石（薄膜干涉虹彩 + 棱镜环境反射）
// 按需加载 Three.js 与 GLB；WebGL 不可用 / 加载失败时由调用方切回静态海报；仅展览表现。
import * as THREE from '../assets/vendor/three.module.min.js';
import {
  COIN_TIERS, resolveCoinEdition, frontLegend, reverseLegend
} from './coin-designs.js';

const FACE_R = 0.915;
const TEXTURE_SIZE = 1024;
const DISPLAY_FONT = '"Bahnschrift", "DIN Alternate", "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

const COMPONENT_TYPES = {
  5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array
};

function parseGlb(buffer) {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('GLB 文件头非法');
  const total = Math.min(dv.getUint32(8, true), buffer.byteLength);
  let offset = 12, json = null, bin = null;
  while (offset + 8 <= total) {
    const len = dv.getUint32(offset, true);
    const type = dv.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + len > buffer.byteLength) break;
    if (type === 0x4E4F534A) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, start, len)));
    else if (type === 0x004E4942) bin = buffer.slice(start, start + len);
    offset = start + len;
  }
  if (!json || !bin) throw new Error('GLB 内容不完整');
  return { json, bin };
}

function readAccessor(json, bin, index) {
  const acc = json.accessors[index];
  const bv = json.bufferViews[acc.bufferView];
  const Ctor = COMPONENT_TYPES[acc.componentType];
  if (!Ctor) throw new Error('不支持的访问器类型');
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type] || 1;
  const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const byteLength = acc.count * comps * Ctor.BYTES_PER_ELEMENT;
  return new Ctor(bin.slice(byteOffset, byteOffset + byteLength));
}

// 每个赛事主题对应一份 GLB：荷兰首发版为 coin-base.glb，其余为 coin-<artwork>.glb
const modelPromises = new Map();
function artworkModelFile(artworkId) {
  if (!artworkId || artworkId === 'dutch') return 'coin-base.glb';
  return `coin-${artworkId}.glb`;
}
function loadModelGeometries(artworkId = 'dutch') {
  const file = artworkModelFile(artworkId);
  if (modelPromises.has(file)) return modelPromises.get(file);
  const promise = (async () => {
    const url = new URL('../assets/coins/' + file, import.meta.url).href;
    const res = await fetch(url);
    if (!res.ok) throw new Error('模型加载失败（HTTP ' + res.status + '）');
    const parsed = parseGlb(await res.arrayBuffer());
    const out = [];
    for (const meshDef of parsed.json.meshes || []) {
      for (const prim of meshDef.primitives || []) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(readAccessor(parsed.json, parsed.bin, prim.attributes.POSITION), 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(readAccessor(parsed.json, parsed.bin, prim.attributes.NORMAL), 3));
        if (prim.attributes.TEXCOORD_0 != null) {
          geo.setAttribute('uv', new THREE.BufferAttribute(readAccessor(parsed.json, parsed.bin, prim.attributes.TEXCOORD_0), 2));
        }
        geo.setIndex(new THREE.BufferAttribute(readAccessor(parsed.json, parsed.bin, prim.indices), 1));
        geo.computeBoundingSphere();
        const matName = (parsed.json.materials && parsed.json.materials[prim.material] && parsed.json.materials[prim.material].name) || 'rim';
        out.push({ geometry: geo, materialName: matName, name: meshDef.name });
      }
    }
    return out;
  })().catch(e => { modelPromises.delete(file); throw e; });
  modelPromises.set(file, promise);
  return promise;
}

// ---------- 程序化排版与贴图 ----------
function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  return c;
}
function clamp255(v) { return v < 0 ? 0 : (v > 255 ? 255 : v); }

function drawStyledChar(ctx, ch, x, y, fontPx, rotation, mode, tier) {
  ctx.save();
  ctx.translate(x, y);
  if (rotation) ctx.rotate(rotation);
  if (mode === 'h') {
    ctx.fillStyle = '#f4f4f4';
    ctx.fillText(ch, 0, 0);
  } else {
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.5, fontPx * 0.075);
    ctx.strokeStyle = tier.patina;
    ctx.strokeText(ch, 0, 0);
    ctx.fillStyle = tier.raised;
    ctx.fillText(ch, 0, 0);
  }
  ctx.restore();
}

// 环形铭文：沿半径 rWorld 的圆弧逐字排版（顶部字头朝外，底部字头朝圆心）
// maxDeg：最大弧角，超长文本自动等比缩小字号（避免撞到分隔菱形）
function drawArcText2D(ctx, text, rWorld, centerDeg, bottom, emWorld, trackingEm, S, mode, tier, weight = 500, maxDeg = 140) {
  const K = (S / 2) / FACE_R;
  const rpx = rWorld * K;
  let fontPx = emWorld * K;
  const chars = [...text];
  if (!chars.length) return;
  ctx.save();
  ctx.font = `${weight} ${fontPx}px ${DISPLAY_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let gap = fontPx * trackingEm;
  let advs = chars.map(ch => ctx.measureText(ch).width + gap);
  let total = Math.max(1, advs.reduce((a, b) => a + b, 0) - gap);
  let totalDeg = (total / rpx) * 180 / Math.PI;
  if (maxDeg && totalDeg > maxDeg) {
    const fit = maxDeg / totalDeg;
    fontPx *= fit;
    gap *= fit;
    advs = advs.map(a => a * fit);
    total *= fit;
    totalDeg = maxDeg;
    ctx.font = `${weight} ${fontPx}px ${DISPLAY_FONT}`;
  }
  if (!bottom) {
    let deg = centerDeg + totalDeg / 2;
    for (let i = 0; i < chars.length; i++) {
      const advDeg = (advs[i] / rpx) * 180 / Math.PI;
      const midDeg = deg - advDeg / 2;
      const a = (midDeg * Math.PI) / 180;
      const x = S / 2 + Math.cos(a) * rpx;
      const y = S / 2 - Math.sin(a) * rpx;
      if (chars[i] !== ' ') drawStyledChar(ctx, chars[i], x, y, fontPx, Math.PI / 2 - a, mode, tier);
      deg -= advDeg;
    }
  } else {
    let deg = centerDeg - totalDeg / 2;
    for (let i = 0; i < chars.length; i++) {
      const advDeg = (advs[i] / rpx) * 180 / Math.PI;
      const midDeg = deg + advDeg / 2;
      const a = (midDeg * Math.PI) / 180;
      const x = S / 2 + Math.cos(a) * rpx;
      const y = S / 2 - Math.sin(a) * rpx;
      // 底部铭文：字头朝圆心。canvas 旋转角需为 -(a + π/2)，写反会让两侧字母向外翻（看似歪斜）
      if (chars[i] !== ' ') drawStyledChar(ctx, chars[i], x, y, fontPx, -(a + Math.PI / 2), mode, tier);
      deg += advDeg;
    }
  }
  ctx.restore();
}

// 平排铭文：以 (cxWorld, cyWorld) 为中心（世界坐标 y 向上）
function drawStraightText2D(ctx, text, cxWorld, cyWorld, emWorld, trackingEm, S, mode, tier, weight = 700) {
  const K = (S / 2) / FACE_R;
  const fontPx = emWorld * K;
  const chars = [...text];
  if (!chars.length) return;
  ctx.save();
  ctx.font = `${weight} ${fontPx}px ${DISPLAY_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const gap = fontPx * trackingEm;
  const advs = chars.map(ch => ctx.measureText(ch).width + gap);
  const total = Math.max(1, advs.reduce((a, b) => a + b, 0) - gap);
  const x0 = S / 2 + cxWorld * K;
  const y0 = S / 2 - cyWorld * K;
  let cursor = x0 - total / 2;
  for (let i = 0; i < chars.length; i++) {
    const mid = cursor + (advs[i] - gap) / 2;
    if (chars[i] !== ' ') drawStyledChar(ctx, chars[i], mid, y0, fontPx, 0, mode, tier);
    cursor += advs[i];
  }
  ctx.restore();
}

function drawDiamond(ctx, x, y, r, mode, tier) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y - r); ctx.lineTo(x + r * 0.68, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r * 0.68, y);
  ctx.closePath();
  if (mode === 'h') { ctx.fillStyle = '#ececec'; ctx.fill(); }
  else { ctx.fillStyle = tier.raised; ctx.strokeStyle = tier.patina; ctx.lineWidth = r * 0.22; ctx.stroke(); ctx.fill(); }
  ctx.restore();
}

function ringStroke(ctx, cx, cy, rPx, width, val, mode, tier) {
  ctx.beginPath();
  ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
  if (mode === 'h') { ctx.strokeStyle = `rgba(236,236,236,${val})`; ctx.lineWidth = width; }
  else { ctx.strokeStyle = tier.raised; ctx.globalAlpha = 0.72 * val; ctx.lineWidth = width * 0.82; }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// 在高度图与底色图上绘制同一套版面：mode = 'h'（高度灰度）或 'c'（彩色金属底色）
function paintFace(ctx, side, mode, tier, meta, S) {
  const K = (S / 2) / FACE_R;
  const cx = S / 2, cy = S / 2;
  ctx.save();
  // ---- 底面 ----
  if (mode === 'h') {
    ctx.fillStyle = 'rgb(112,112,112)';
    ctx.fillRect(0, 0, S, S);
  } else {
    const g = ctx.createRadialGradient(S * 0.36, S * 0.30, S * 0.04, cx, cy, S * 0.60);
    g.addColorStop(0, tier.map.light);
    g.addColorStop(0.42, tier.map.base);
    g.addColorStop(0.82, tier.map.dark);
    g.addColorStop(1, tier.map.deep);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }
  // ---- 细腻缎面拉丝（极低对比的放射细纹，干净不杂乱；不做交叉扭索，避免"裂纹"观感） ----
  const rays = 96;
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 0.12 * K, cy + Math.sin(a) * 0.12 * K);
    ctx.lineTo(cx + Math.cos(a) * 0.905 * K, cy + Math.sin(a) * 0.905 * K);
    if (mode === 'h') ctx.strokeStyle = i % 2 ? 'rgba(0,0,0,.022)' : 'rgba(255,255,255,.022)';
    else ctx.strokeStyle = i % 2 ? 'rgba(0,0,0,.026)' : 'rgba(255,255,255,.024)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  // ---- 与 3D 环带对齐的同心细线 ----
  for (const [r, w, val] of [[0.612, 1.8, 0.42], [0.636, 1.2, 0.36], [0.894, 1.4, 0.4]]) {
    ringStroke(ctx, cx, cy, r * K, w, val, mode, tier);
  }
  // 代尔夫特瓷砖纹细带（内圈 36 枚小菱形，克制阴刻，衬托主题浮雕）
  const delftN = 36;
  for (let i = 0; i < delftN; i++) {
    const a = (i / delftN) * Math.PI * 2;
    const x = cx + Math.cos(a) * 0.598 * K, y = cy + Math.sin(a) * 0.598 * K;
    const rx = 0.011 * K, ry = 0.016 * K;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a + Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(0, -ry); ctx.lineTo(rx, 0); ctx.lineTo(0, ry); ctx.lineTo(-rx, 0);
    ctx.closePath();
    if (mode === 'h') { ctx.fillStyle = 'rgba(215,215,215,.5)'; ctx.fill(); }
    else { ctx.fillStyle = tier.raised; ctx.globalAlpha = 0.36; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.restore();
  }
  // 内圈微珠点环（0.628）
  const dotN = 84;
  for (let i = 0; i < dotN; i++) {
    const a = (i / dotN) * Math.PI * 2;
    const x = cx + Math.cos(a) * 0.628 * K, y = cy + Math.sin(a) * 0.628 * K;
    ctx.beginPath();
    ctx.arc(x, y, 2.0, 0, Math.PI * 2);
    if (mode === 'h') { ctx.fillStyle = 'rgba(232,232,232,.65)'; ctx.fill(); }
    else { ctx.fillStyle = tier.raised; ctx.globalAlpha = 0.55; ctx.fill(); ctx.globalAlpha = 1; }
  }
  // 信息带 3 点 / 9 点菱形分隔
  for (const a of [0, Math.PI]) {
    drawDiamond(ctx, cx + Math.cos(a) * 0.795 * K, cy + Math.sin(a) * 0.795 * K, 0.04 * K, mode, tier);
  }
  // ---- 中央底衬（略压暗，让浮雕与品牌字从底面跳出） ----
  const med = ctx.createRadialGradient(cx, cy, 0.08 * K, cx, cy, 0.60 * K);
  med.addColorStop(0, mode === 'h' ? 'rgba(0,0,0,.10)' : 'rgba(0,0,0,.09)');
  med.addColorStop(0.75, mode === 'h' ? 'rgba(0,0,0,.07)' : 'rgba(0,0,0,.07)');
  med.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = med;
  ctx.beginPath();
  ctx.arc(cx, cy, 0.60 * K, 0, Math.PI * 2);
  ctx.fill();

  if (side === 'front') {
    // ---- 正面外圈：赛事名（上弧，细字重）+ 项目 · 年份（下弧） ----
    const topEm = meta.top.length > 11 ? 0.112 : 0.142;
    const bottomEm = meta.bottom.length > 17 ? 0.088 : 0.102;
    // 中文赛事名用常规体（400），拉丁赛事名用半细体（500）：保持"刻字细而清晰"的质感
    const topWeight = /[\u3400-\u9fff]/.test(meta.top) ? 400 : 500;
    drawArcText2D(ctx, meta.top, 0.795, 90, false, topEm, 0.16, S, mode, tier, topWeight, 128);
    drawArcText2D(ctx, meta.bottom, 0.79, 270, true, bottomEm, 0.12, S, mode, tier, 600, 112);
  } else {
    // ---- 背面：品牌字（居中两行）+ 外圈等级与编号 ----
    drawStraightText2D(ctx, 'FUYIBA', 0, -0.36, 0.132, 0.22, S, mode, tier, 700);
    drawStraightText2D(ctx, 'BADMINTON CLUB', 0, -0.478, 0.056, 0.28, S, mode, tier, 500);
    const bottomEm = meta.bottom.length > 16 ? 0.072 : 0.086;
    drawArcText2D(ctx, meta.top, 0.795, 90, false, 0.062, 0.16, S, mode, tier, 500, 120);
    drawArcText2D(ctx, meta.bottom, 0.79, 270, true, bottomEm, 0.12, S, mode, tier, 600, 112);
  }
  ctx.restore();
}

function buildFaceTextures(stage, tierKey, side, meta) {
  const tier = COIN_TIERS[tierKey] || COIN_TIERS.gold;
  const S = TEXTURE_SIZE;
  const heightCv = makeCanvas(S);
  const colorCv = makeCanvas(S);
  const hctx = heightCv.getContext('2d');
  const cctx = colorCv.getContext('2d');
  paintFace(hctx, side, 'h', tier, meta, S);
  paintFace(cctx, side, 'c', tier, meta, S);

  // 钻石币：柔和彩虹光膜叠加在珍珠底色上（棱彩等级特征之一）
  if (tierKey === 'diamond' && typeof cctx.createConicGradient === 'function') {
    try {
      const cg = cctx.createConicGradient(-Math.PI * 0.35, S * 0.5, S * 0.52);
      const stops = [
        [0, 'rgba(255,120,190,.20)'], [0.14, 'rgba(255,196,120,.17)'], [0.3, 'rgba(255,246,150,.15)'],
        [0.45, 'rgba(120,255,196,.17)'], [0.6, 'rgba(110,206,255,.20)'], [0.75, 'rgba(160,140,255,.20)'],
        [0.9, 'rgba(255,130,220,.18)'], [1, 'rgba(255,120,190,.20)']
      ];
      for (const [o, c] of stops) cg.addColorStop(o, c);
      cctx.save();
      cctx.fillStyle = cg;
      cctx.fillRect(0, 0, S, S);
      cctx.restore();
    } catch (e) { /* 老浏览器忽略 */ }
  }

  // 高度 → 法线 / 粗糙度，并把浮雕明暗烘进底色
  const hImg = hctx.getImageData(0, 0, S, S);
  const hd = hImg.data;
  const cImg = cctx.getImageData(0, 0, S, S);
  const cd = cImg.data;
  const nCv = makeCanvas(S), rCv = makeCanvas(S);
  const nctx = nCv.getContext('2d'), rctx = rCv.getContext('2d');
  const nImg = nctx.createImageData(S, S);
  const rImg = rctx.createImageData(S, S);
  const nd = nImg.data, rd = rImg.data;
  const strength = 2.6;
  // 底面缎面（较粗糙）vs 铭文抛光（低粗糙）：靠反射锐度拉开浮雕与底面层次
  const baseRough = tierKey === 'diamond' ? 0.42 : 0.58;
  const roughSpan = tierKey === 'diamond' ? 0.26 : 0.36;
  const isDiamond = tierKey === 'diamond';
  let seed = 20260 + side.length * 97 + tierKey.length * 13;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let y = 0; y < S; y++) {
    const yC = y * S;
    const yU = (y > 0 ? y - 1 : 0) * S;
    const yD = (y < S - 1 ? y + 1 : S - 1) * S;
    for (let x = 0; x < S; x++) {
      const i = (yC + x) * 4;
      const xL = x > 0 ? x - 1 : 0;
      const xR = x < S - 1 ? x + 1 : S - 1;
      const hL = hd[(yC + xL) * 4] / 255;
      const hR = hd[(yC + xR) * 4] / 255;
      const hU = hd[(yU + x) * 4] / 255;
      const hD = hd[(yD + x) * 4] / 255;
      let nx = -(hR - hL) * strength;
      let ny = (hD - hU) * strength;
      let nz = 1;
      const len = Math.sqrt(nx * nx + ny * ny + 1);
      nx /= len; ny /= len; nz /= len;
      nd[i] = (nx * 0.5 + 0.5) * 255;
      nd[i + 1] = (ny * 0.5 + 0.5) * 255;
      nd[i + 2] = (nz * 0.5 + 0.5) * 255;
      nd[i + 3] = 255;
      const hv = hd[i] / 255;
      // 浮雕明暗：凸起更亮、凹槽更暗，并带左上光源的柔和微阴影（不做硬边高反差，避免"裂开"观感）
      const grad = (hL - hR) + (hU - hD);
      const shade = 0.89 + hv * 0.22 + grad * 0.3;
      const lift = grad * 18;
      cd[i] = clamp255(cd[i] * shade + lift);
      cd[i + 1] = clamp255(cd[i + 1] * shade + lift);
      cd[i + 2] = clamp255(cd[i + 2] * shade + lift);
      let rough = baseRough - hv * roughSpan + (rnd() - 0.5) * 0.02;
      if (isDiamond) rough += Math.abs(hR - hL) * 0.35; // 棱面微反射差异
      rough = rough < 0.1 ? 0.1 : (rough > 0.86 ? 0.86 : rough);
      const rv = (rough * 255) | 0;
      rd[i] = rv; rd[i + 1] = rv; rd[i + 2] = rv; rd[i + 3] = 255;
    }
  }
  cctx.putImageData(cImg, 0, 0);
  nctx.putImageData(nImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  const mk = (cv, srgb) => {
    const tex = new THREE.CanvasTexture(cv);
    tex.flipY = true;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = Math.min(8, stage.renderer.capabilities.getMaxAnisotropy ? stage.renderer.capabilities.getMaxAnisotropy() : 1);
    tex.needsUpdate = true;
    return tex;
  };
  return {
    map: mk(colorCv, true),
    normalMap: mk(nCv, false),
    roughnessMap: mk(rCv, false)
  };
}

// ---------- 摄影棚环境（中性 / 棱镜） ----------
let shared = null;

function makeStudioCanvas(mode) {
  const w = 1024, h = 512;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  // 深炭色摄影棚：顶棚微亮、墙面中暗、地面更暗，金属暗部有层次
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#2b2e36');
  bg.addColorStop(0.42, '#1a1c22');
  bg.addColorStop(0.58, '#12141a');
  bg.addColorStop(1, '#08090c');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);

  const panel = (x, y, pw, ph, color, alpha = 1, blur = 16) => {
    g.save();
    g.filter = `blur(${blur}px)`;
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.fillRect(x, y, pw, ph);
    g.restore();
  };
  const glow = (x, y, rx, ry, color, alpha) => {
    g.save();
    g.translate(x, y);
    g.scale(1, ry / rx);
    const rg = g.createRadialGradient(0, 0, rx * 0.05, 0, 0, rx);
    rg.addColorStop(0, color);
    rg.addColorStop(0.55, color);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = alpha;
    g.fillStyle = rg;
    g.beginPath(); g.arc(0, 0, rx, 0, Math.PI * 2); g.fill();
    g.restore();
  };

  const prism = mode === 'prism';
  // 正面大柔光箱（u≈0.75 → 币面正对方向反射发亮）
  panel(642, 86, 262, 226, '#fff6e8', prism ? 0.86 : 0.95, 22);
  panel(690, 118, 170, 164, '#ffffff', prism ? 0.82 : 1, 10);
  // 左侧暖主光
  panel(30, 98, 196, 150, '#fff0dc', 0.82, 18);
  panel(72, 128, 112, 92, '#ffffff', 0.72, 8);
  // 右侧冷补光
  panel(452, 118, 140, 122, '#dbeaff', 0.62, 16);
  // 顶部条形灯带
  panel(276, 14, 448, 42, '#ffffff', 0.46, 10);
  panel(732, 12, 190, 34, '#ffffff', 0.4, 9);
  // 竖向灯带（旋转时在齿边 / 外圈扫出高光）
  panel(596, 66, 22, 304, '#ffffff', 0.5, 6);
  panel(932, 84, 18, 256, '#ffffff', 0.38, 6);
  panel(244, 86, 16, 226, '#ffe6c8', 0.34, 6);
  // 背后氛围色：中性等级只用克制的暖/冷补色（红色过强会在浮雕侧壁形成"红边裂纹"，必须压低）
  glow(280, 352, 176, 78, '#ff9a7a', prism ? 0.42 : 0.14);
  glow(118, 308, 114, 54, '#ffc48a', prism ? 0.4 : 0.18);
  glow(428, 330, 124, 54, '#8fc6ff', prism ? 0.44 : 0.15);
  glow(512, 480, 330, 46, 'rgba(255,190,140,.3)', prism ? 0.2 : 0.12);

  if (prism) {
    // 棱镜光谱：让钻石币的反射随角度呈现五彩流动
    const spec = [
      [96, 232, 132, 74, '#ff5fa8', 0.62],
      [226, 210, 138, 74, '#ffb14d', 0.55],
      [356, 232, 130, 72, '#7dffb0', 0.46],
      [486, 214, 134, 74, '#4fd6ff', 0.58],
      [626, 232, 136, 76, '#8b76ff', 0.62],
      [766, 214, 136, 74, '#ff6fe0', 0.6],
      [894, 236, 132, 72, '#ffd45e', 0.5],
      [990, 220, 108, 70, '#6ff5c8', 0.46]
    ];
    for (const [x, y, rx, ry, color, alpha] of spec) glow(x, y, rx, ry, color, alpha);
    // 光谱竖向灯带（高光处带出彩虹色散）
    g.save();
    for (const [x, wBand] of [[552, 26], [878, 24], [330, 16]]) {
      const lg = g.createLinearGradient(x, 60, x, 380);
      lg.addColorStop(0, 'rgba(255,120,190,0)');
      lg.addColorStop(0.22, 'rgba(255,120,190,.55)');
      lg.addColorStop(0.42, 'rgba(255,210,110,.55)');
      lg.addColorStop(0.6, 'rgba(110,255,190,.55)');
      lg.addColorStop(0.78, 'rgba(90,190,255,.55)');
      lg.addColorStop(1, 'rgba(150,120,255,0)');
      g.filter = 'blur(5px)';
      g.fillStyle = lg;
      g.fillRect(x, 60, wBand, 320);
    }
    g.restore();
  }
  return c;
}

function pmremFromCanvas(renderer, canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  try {
    if (THREE.PMREMGenerator) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const rt = pmrem.fromEquirectangular(tex);
      tex.dispose();
      pmrem.dispose();
      return rt.texture;
    }
  } catch (e) { /* 回退直用等距柱状贴图 */ }
  return tex;
}

function getStage() {
  if (shared) return shared;
  if (typeof window === 'undefined' || !window.WebGLRenderingContext) throw new Error('WEBGL_UNAVAILABLE');
  const canvas = document.createElement('canvas');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (e) {
    throw new Error('WEBGL_UNAVAILABLE');
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
  camera.position.set(0, 0.04, 4.25);
  camera.lookAt(0, 0, 0);

  const envNeutral = pmremFromCanvas(renderer, makeStudioCanvas('neutral'));
  scene.environment = envNeutral;

  // 产品摄影布光：大柔光主光 + 冷补光 + 轮廓光 + 正面弱补
  const key = new THREE.DirectionalLight(0xfff0dc, 1.6); key.position.set(-2.4, 3.0, 4.2); scene.add(key);
  const fill = new THREE.DirectionalLight(0xcfe0ff, 0.8); fill.position.set(3.4, 0.8, 2.8); scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffd8c2, 0.6); rim.position.set(1.8, -1.8, -3.2); scene.add(rim);
  const front = new THREE.DirectionalLight(0xffffff, 0.45); front.position.set(0, 0.5, 5); scene.add(front);
  scene.add(new THREE.AmbientLight(0xffffff, 0.18));

  shared = {
    renderer, canvas, scene, camera, envNeutral, envPrism: null,
    materialsByKey: new Map(), texturesByKey: new Map(), textureOrder: []
  };
  return shared;
}

// 棱镜环境按需生成（只有钻石等级需要，避免拖慢其他等级的首次打开）
function getPrismEnv(stage) {
  if (!stage.envPrism) {
    stage.envPrism = pmremFromCanvas(stage.renderer, makeStudioCanvas('prism'));
  }
  return stage.envPrism;
}

const MAX_TEXTURE_CACHE = 6;

function disposeTextureSet(texSet) {
  for (const t of Object.values(texSet)) {
    if (t && t.dispose) t.dispose();
  }
}

function buildPhysical(params, tier) {
  const mat = new THREE.MeshPhysicalMaterial(params);
  if (tier.pbr.iridescence > 0) {
    mat.iridescence = tier.pbr.iridescence;
    mat.iridescenceIOR = 1.9;
    mat.iridescenceThicknessRange = [180, 880];
  }
  return mat;
}

function getMaterials(stage, tierKey, edition, serial) {
  const tier = COIN_TIERS[tierKey] || COIN_TIERS.gold;
  const ed = edition || resolveCoinEdition({});
  const key = `${tier.key}|${ed.id}|${serial || ''}`;
  if (stage.materialsByKey.has(key)) return stage.materialsByKey.get(key);

  let texCache = stage.texturesByKey.get(key);
  if (!texCache) {
    const fMeta = frontLegend(ed);
    const rMeta = reverseLegend(tier.key, serial);
    texCache = {
      front: buildFaceTextures(stage, tier.key, 'front', fMeta),
      back: buildFaceTextures(stage, tier.key, 'back', rMeta)
    };
    stage.texturesByKey.set(key, texCache);
    stage.textureOrder.push(key);
    while (stage.textureOrder.length > MAX_TEXTURE_CACHE) {
      const oldKey = stage.textureOrder.shift();
      const old = stage.texturesByKey.get(oldKey);
      if (old) { disposeTextureSet(old.front); disposeTextureSet(old.back); stage.texturesByKey.delete(oldKey); }
    }
  }

  const prism = tier.pbr.iridescence > 0;
  const envMap = prism ? getPrismEnv(stage) : null;
  const faceMat = (t) => buildPhysical({
    color: 0xffffff,
    map: t.map,
    normalMap: t.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: t.roughnessMap,
    roughness: 1.0,
    metalness: tier.pbr.metalness,
    envMapIntensity: tier.pbr.envIntensity,
    envMap,
    side: THREE.DoubleSide
  }, tier);
  const polished = (roughness, envBoost = 1.0) => buildPhysical({
    color: new THREE.Color(tier.metal.polished),
    metalness: 1.0,
    roughness,
    envMapIntensity: tier.pbr.envIntensity * 1.08 * envBoost,
    envMap,
    side: THREE.DoubleSide
  }, tier);
  const map = {
    faceFront: faceMat(texCache.front),
    faceBack: faceMat(texCache.back),
    edge: buildPhysical({
      color: new THREE.Color(tier.metal.edge),
      metalness: 1.0,
      roughness: tier.pbr.roughnessEdge,
      envMapIntensity: tier.pbr.envIntensity * (prism ? 1.18 : 1.04),
      envMap,
      side: THREE.DoubleSide
    }, tier),
    rim: polished(tier.pbr.roughnessRim, 1.0),
    artFront: polished(tier.pbr.roughnessArt, 1.12),
    artBack: polished(tier.pbr.roughnessArt, 1.12)
  };
  stage.materialsByKey.set(key, map);
  return map;
}

function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }

export class CoinViewer {
  constructor(host, { tier = 'gold', edition = null, serial = null } = {}) {
    this.host = host;
    this.tier = COIN_TIERS[tier] ? tier : 'gold';
    this.edition = edition || resolveCoinEdition({});
    this.serial = serial || null;
    this.stage = null;
    this.disposed = false;
    this.loaded = false;
    this.rotX = 0.14; this.rotY = -0.32;
    this.targetRotX = 0.14; this.targetRotY = -0.32;
    this.baseZ = 4.25;
    this.zoom = this.baseZ; this.targetZoom = this.baseZ;
    this.dragging = false;
    this.lastX = 0; this.lastY = 0;
    this.raf = 0;
    this.autoRotate = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  async mount() {
    this.stage = getStage();
    const geoms = await loadModelGeometries(this.edition && this.edition.artwork ? this.edition.artwork : 'dutch');
    if (this.disposed) return this;
    const materials = getMaterials(this.stage, this.tier, this.edition, this.serial);
    const group = new THREE.Group();
    group.name = 'coin';
    for (const item of geoms) {
      const mesh = new THREE.Mesh(item.geometry, materials[item.materialName] || materials.rim);
      mesh.name = item.name;
      group.add(mesh);
    }
    this.group = group;
    this.stage.scene.add(group);

    const canvas = this.stage.canvas;
    canvas.style.display = 'block';
    canvas.setAttribute('aria-label', '可拖动旋转的 3D 纪念币');
    this.host.appendChild(canvas);
    this.resize();
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
    this.bindPointer();
    this.loaded = true;
    this.last = performance.now();
    this.loop = (t) => {
      if (this.disposed) return;
      const dt = Math.min((t - this.last) / 1000, 0.05);
      this.last = t;
      if (this.autoRotate && !this.dragging) this.targetRotY += dt * 0.16;
      this.rotY += (this.targetRotY - this.rotY) * Math.min(1, dt * 10);
      this.rotX += (this.targetRotX - this.rotX) * Math.min(1, dt * 10);
      this.group.rotation.y = this.rotY;
      this.group.rotation.x = this.rotX;
      this.group.position.y = Math.sin(t * 0.0012) * 0.025;
      this.zoom += (this.targetZoom - this.zoom) * Math.min(1, dt * 8);
      this.stage.camera.position.z = this.zoom;
      this.stage.renderer.render(this.stage.scene, this.stage.camera);
      this.raf = requestAnimationFrame(this.loop);
    };
    this.raf = requestAnimationFrame(this.loop);
    return this;
  }

  resize() {
    if (!this.stage || !this.host) return;
    const rect = this.host.getBoundingClientRect();
    const w = rect.width || 340, h = rect.height || 340;
    const size = Math.max(Math.min(w, h), 160);
    this.stage.renderer.setSize(size, size, false);
    this.stage.camera.aspect = 1;
    this.stage.camera.updateProjectionMatrix();
  }

  bindPointer() {
    const canvas = this.stage.canvas;
    const down = (e) => {
      this.dragging = true;
      this.lastX = e.clientX; this.lastY = e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    };
    const move = (e) => {
      if (!this.dragging || this.disposed) return;
      const dx = e.clientX - this.lastX, dy = e.clientY - this.lastY;
      this.lastX = e.clientX; this.lastY = e.clientY;
      this.targetRotY += dx * 0.0095;
      this.targetRotX = clamp(this.targetRotX + dy * 0.0065, -0.82, 0.82);
    };
    const up = (e) => {
      this.dragging = false;
      try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    };
    const wheel = (e) => {
      if (this.disposed) return;
      e.preventDefault();
      this.targetZoom = clamp(this.targetZoom + e.deltaY * 0.0024, 2.5, 5.4);
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    this.cleanupPointer = () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('wheel', wheel);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }

  flip() {
    this.targetRotY += Math.PI;
  }

  reset() {
    const base = -0.32;
    this.targetRotY = base + Math.round((this.targetRotY - base) / (Math.PI * 2)) * Math.PI * 2;
    this.targetRotX = 0.14;
    this.targetZoom = this.baseZ;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.onResize) window.removeEventListener('resize', this.onResize);
    if (this.cleanupPointer) this.cleanupPointer();
    if (this.group && this.stage) this.stage.scene.remove(this.group);
    if (this.stage) {
      const canvas = this.stage.canvas;
      if (canvas.parentNode === this.host) this.host.removeChild(canvas);
      canvas.style.display = 'none';
    }
  }
}

export async function mountCoinViewer(host, tier, options = {}) {
  const viewer = new CoinViewer(host, { tier, ...options });
  await viewer.mount();
  return viewer;
}
