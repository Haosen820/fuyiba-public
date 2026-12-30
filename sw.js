// 羽一把 Service Worker
// 策略（v95 起）：
//   页面 / 静态资源 / 数据文件 → 缓存优先 + 后台更新（stale-while-revalidate），回访秒开，不因链路抖动白屏
//   players 题库 → 网络优先 + 3 秒超时回退缓存（版本校验依赖它，必须尽量拿最新的）
//   发版必改 CACHE：版本号变化才会全量换缓存
const CACHE='fuyiba-v128';
const CORE=['/','/index.html','/players.dat.json','/bracket.js','/manifest.json'];
const NET_TIMEOUT=3000; // 网络超过 3 秒没响应就用缓存顶上
const TIMEOUT=Symbol('timeout');

function put(req,res){
  try{
    if(res&&res.ok&&res.type==='basic'){
      const copy=res.clone();
      caches.open(CACHE).then(c=>c.put(req,copy)).catch(()=>{});
    }
  }catch(e){}
}
function wait(ms){return new Promise(r=>setTimeout(()=>r(TIMEOUT),ms))}

// 缓存优先：有缓存立刻返回，同时后台拉最新写回缓存
async function cacheFirst(req){
  const cached=await caches.match(req);
  const net=fetch(req).then(res=>{put(req,res);return res}).catch(()=>null);
  if(cached)return cached;
  const res=await net;
  return res||(await caches.match('/index.html'))||Response.error();
}

// 网络优先 + 超时：3 秒内没拿到就用缓存，网络结果稍后写回缓存
async function networkFirst(req){
  const cached=await caches.match(req);
  if(!cached){
    try{const res=await fetch(req);put(req,res);return res}catch(e){return Response.error()}
  }
  const net=fetch(req).then(res=>{put(req,res);return res}).catch(()=>null);
  const winner=await Promise.race([net,wait(NET_TIMEOUT)]);
  if(winner&&winner!==TIMEOUT)return winner;
  return cached; // 超时：先给缓存，net 完成后由 put() 更新
}

self.addEventListener('install',e=>{
  e.waitUntil(
    caches.open(CACHE)
      // 逐个预缓存：单个失败不影响整个安装
      .then(c=>Promise.all(CORE.map(u=>c.add(u).catch(()=>{}))))
      .then(()=>self.skipWaiting())
  );
});

self.addEventListener('activate',e=>{
  e.waitUntil(
    caches.keys()
      .then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
      .then(()=>self.clients.claim())
  );
});

self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET')return;
  const url=new URL(req.url);
  if(url.origin!==self.location.origin)return;
  if(url.pathname.startsWith('/api/'))return; // 账号接口永不缓存、不拦截
  if(url.pathname==='/events'||url.pathname.startsWith('/events/'))return; // 赛事中心独立发版：不纳入主站 SW 缓存，避免旧页面/旧模块滞留

  const isDoc=req.mode==='navigate'||url.pathname==='/'||/\.html($|\?)/.test(url.pathname);
  if(isDoc){ e.respondWith(cacheFirst(req)); return; }            // 页面：缓存秒开 + 后台更新
  if(url.pathname.startsWith('/players.dat')){ e.respondWith(networkFirst(req)); return; } // 题库：要最新
  e.respondWith(cacheFirst(req));                                  // 其余（*.dat.json / bracket.js / manifest）
});