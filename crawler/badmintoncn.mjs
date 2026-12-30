#!/usr/bin/env node
// 中羽在线球星库抓取器 v0.1 —— 自动通过 waf_pow（SHA-256 工作量证明）挑战
// 用法: node crawler/badmintoncn.mjs <url> [输出文件]
// 说明: 中羽在线的 WAF 会返回一个"请稍候"挑战页，浏览器 JS 求出
//       sha256(salt:elapsed:nonce) 满足 N 个前导零位后写入 waf_pow
//       cookie 并重载。本脚本以完全相同的方式程序化通过，并保持低频请求。

import crypto from 'node:crypto';
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// —— 与挑战页 JS 完全一致的 leading-zero-bits 计算 ——
function nibLZ(v) {
  if (v === 0) return 4;
  let n = 0;
  while (v < 8) { n++; v = (v << 1) & 15; }
  return n;
}
function lzBits(hex) {
  let n = 0;
  for (const ch of hex) {
    const l = nibLZ(parseInt(ch, 16));
    n += l;
    if (l < 4) break;
  }
  return n;
}

async function httpGet(url, cookie) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: 'https://www.badmintoncn.com/cbo_star/index.php',
      ...(cookie ? { Cookie: cookie } : {})
    },
    redirect: 'follow'
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const setCookies = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  const text = new TextDecoder('gb18030').decode(buf);
  return { status: res.status, text, setCookies };
}

function mergeCookie(jar, setCookie) {
  const m = new Map();
  for (const c of jar.split(';')) {
    const i = c.indexOf('=');
    if (i > 0) m.set(c.slice(0, i).trim(), c.slice(i + 1).trim());
  }
  const nv = setCookie.split(';')[0];
  const i = nv.indexOf('=');
  if (i > 0) m.set(nv.slice(0, i).trim(), nv.slice(i + 1).trim());
  return [...m].map(([k, v]) => `${k}=${v}`).join('; ');
}

// 从挑战页解析 salt（XOR 数组解码出明文）与难度位数
function parseChallenge(html) {
  const m = html.match(/var _=(\d+),k=\[([\d,]+)\]/);
  if (!m) return null;
  const base = Number(m[1]);
  const k = m[2].split(',').map(Number);
  const salt = k.map((v, i) => String.fromCharCode(v ^ (base ^ ((i * 17) & 255)))).join('');
  const tail = html.slice(m.index + m[0].length, m.index + m[0].length + 120);
  const d = tail.match(/=\((\d+)([\^\-])(\d+)\)/);
  const diff = d ? (d[2] === '^' ? Number(d[1]) ^ Number(d[3]) : Number(d[1]) - Number(d[3])) : 10;
  return { salt, diff: Math.max(1, Math.min(24, diff)) };
}

function solve(salt, elapsed, diff) {
  const prefix = `${salt}:${elapsed}:`;
  for (let nonce = 0; ; nonce++) {
    const h = crypto.createHash('sha256').update(prefix + nonce).digest('hex');
    if (lzBits(h) >= diff) return nonce;
  }
}

// —— 主流程 ——
const [url, out] = process.argv.slice(2);
if (!url) {
  console.error('usage: node crawler/badmintoncn.mjs <url> [outfile]');
  process.exit(1);
}

let cookie = '';
for (let attempt = 1; attempt <= 4; attempt++) {
  const r = await httpGet(url, cookie);
  for (const sc of r.setCookies) cookie = mergeCookie(cookie, sc);

  if (!r.text.includes('waf_pow')) {
    if (out) fs.writeFileSync(out, r.text);
    const title = (r.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
    console.log(`OK ${r.status} bytes=${Buffer.byteLength(r.text)} attempt=${attempt}`);
    console.log(`TITLE: ${title}`);
    process.exit(0);
  }

  const ch = parseChallenge(r.text);
  if (!ch) {
    console.error('challenge page found but salt parse failed');
    process.exit(2);
  }
  const elapsed = 1200 + Math.floor(Math.random() * 800);
  const t0 = Date.now();
  const nonce = solve(ch.salt, elapsed, ch.diff);
  console.log(`challenge: salt=${ch.salt} diff=${ch.diff} elapsed=${elapsed} nonce=${nonce} solve=${Date.now() - t0}ms attempt=${attempt}`);
  cookie = mergeCookie(cookie, `waf_pow=${ch.salt}:${elapsed}:${nonce}; Path=/; Domain=.badmintoncn.com`);
  await sleep(1200);
}
console.error('FAILED: still challenged after 4 attempts');
process.exit(3);
