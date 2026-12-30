// 部署编码：players.json → players.dat.json（XOR+base64 轻度混淆，避免明文暴露答案库）
// 游戏端 index.html decodeData() 使用相同密钥解码
// 用法: node crawler/encode-dat.mjs [源players.json路径] [输出路径...]
//   不带参数：读根目录 players.json，输出 根目录/dist 的 players.dat.json
//   注意：输出统一用 *.dat.json 后缀，Cloudflare Pages 才会自动 gzip/brotli 压缩
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const KEY = 'fuyiba2026';

const src = process.argv[2] || path.join(ROOT, 'players.json');
const outs = process.argv.slice(3).length ? process.argv.slice(3) : [path.join(ROOT, 'players.dat.json'), path.join(ROOT, 'dist', 'players.dat.json')];

const json = fs.readFileSync(src, 'utf8');
JSON.parse(json); // 合法性校验，失败即抛错终止
const bytes = Buffer.from(json, 'utf8');
for (let i = 0; i < bytes.length; i++) bytes[i] ^= KEY.charCodeAt(i % KEY.length);
const b64 = bytes.toString('base64');
for (const out of outs) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, b64);
  console.log('encoded ->', path.relative(ROOT, out), `(${(bytes.length / 1024).toFixed(0)}KB -> ${(b64.length / 1024).toFixed(0)}KB)`);
}
// 解码回读校验：与源 JSON 逐字节一致
const back = Buffer.from(b64, 'base64');
for (let i = 0; i < back.length; i++) back[i] ^= KEY.charCodeAt(i % KEY.length);
if (back.toString('utf8') !== json) { console.error('ROUNDTRIP MISMATCH'); process.exit(1); }
console.log('roundtrip OK, players:', JSON.parse(back.toString('utf8')).length);
