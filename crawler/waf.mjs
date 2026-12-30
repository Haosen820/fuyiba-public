// 中羽在线 WAF 会话库：自动通过 waf_pow（SHA-256 工作量证明）挑战
// 提供 Session.get(url) —— 内部维护 cookie、GB18030 解码、遇挑战自动求解重试。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

function parseChallenge(html) {
  const m = html.match(/var _=(\d+),k=\[([\d,]+)\]/);
  if (!m) return null;
  const base = Number(m[1]);
  const k = m[2].split(',').map(Number);
  const salt = k.map((v, i) => String.fromCharCode(v ^ (base ^ ((i * 17) & 255)))).join('');
  const tail = html.slice(m.index + m[0].length, m.index + m[0].length + 120);
  const d = tail.match(/=\((\d+)\s*([\^-])\s*(\d+)\)/);
  const diff = d ? (d[2] === '^' ? Number(d[1]) ^ Number(d[3]) : Number(d[1]) - Number(d[3])) : 10;
  return { salt, diff: Math.max(1, Math.min(24, diff)) };
}

export class Session {
  constructor({ delay = 800, cookieFile = path.join(DATA_DIR, 'cookie.txt') } = {}) {
    this.delay = delay;
    this.cookieFile = cookieFile;
    this.jar = new Map();
    this.stats = { requests: 0, challenges: 0 };
    if (fs.existsSync(cookieFile)) {
      for (const part of fs.readFileSync(cookieFile, 'utf8').split(';')) {
        const i = part.indexOf('=');
        if (i > 0) this.jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
      }
    }
  }

  cookieHeader() {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  saveCookie() {
    fs.writeFileSync(this.cookieFile, this.cookieHeader());
  }
  mergeSetCookie(sc) {
    const nv = sc.split(';')[0];
    const i = nv.indexOf('=');
    if (i > 0) this.jar.set(nv.slice(0, i).trim(), nv.slice(i + 1).trim());
  }

  async raw(url, referer) {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        Referer: referer || 'https://www.badmintoncn.com/cbo_star/index.php',
        Cookie: this.cookieHeader()
      },
      redirect: 'follow'
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const setCookies = res.headers.getSetCookie
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    return { status: res.status, html: new TextDecoder('gb18030').decode(buf), setCookies };
  }

  // 成功返回真实页面 html；遇 WAF 挑战自动解 PoW；遇“操作频率过快”提示自动长退避重试
  async get(url, { maxAttempts = 8, referer = null } = {}) {
    let backoff = 15;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const r = await this.raw(url, referer);
      this.stats.requests++;
      for (const sc of r.setCookies) this.mergeSetCookie(sc);
      // 服务端限流提示页：丢弃频次计数 cookie，指数退避后重试
      if (r.html.includes('操作频率过快') || r.html.includes('提示信息-中羽在线')) {
        this.jar.delete('Exe_Fre');
        this.saveCookie();
        console.log(`[ratelimit] ${url.slice(-45)} → wait ${backoff}s (attempt ${attempt})`);
        await sleep(backoff * 1000);
        backoff = Math.min(backoff * 2, 120);
        continue;
      }
      if (!r.html.includes('waf_pow')) {
        // 成功：主动丢弃 Exe_Fre 频次计数（站点靠该 cookie 限制翻页，不带即可继续）
        if (this.jar.has('Exe_Fre')) { this.jar.delete('Exe_Fre'); this.saveCookie(); }
        return r.html;
      }

      this.stats.challenges++;
      const ch = parseChallenge(r.html);
      if (!ch) throw new Error('challenge page but salt parse failed: ' + url);
      const elapsed = 1200 + Math.floor(Math.random() * 800);
      const t0 = Date.now();
      const prefix = `${ch.salt}:${elapsed}:`;
      let nonce = 0;
      for (;; nonce++) {
        const h = crypto.createHash('sha256').update(prefix + nonce).digest('hex');
        if (lzBits(h) >= ch.diff) break;
      }
      this.jar.set('waf_pow', `${ch.salt}:${elapsed}:${nonce}`);
      this.saveCookie();
      console.log(`[waf] solved diff=${ch.diff} nonce=${nonce} in ${Date.now() - t0}ms (${url.slice(-40)})`);
      await sleep(1300);
    }
    throw new Error('failed (ratelimit/challenge) after ' + maxAttempts + ' attempts: ' + url);
  }

  // 礼貌间隔（每次业务请求后调用）
  async polite() {
    await sleep(this.delay + Math.floor(Math.random() * 400));
  }
}
