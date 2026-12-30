// 羽一把 · 赛事中心前端入口：壳层导航、登录模态、Hash 路由
import {
  getToken, getCachedUser, fetchMe, fetchAdminRole, login, signup, logout, clearSession
} from './services/api.js';
import { esc, toast, openModal, closeModal } from './services/ui.js';
import { icon } from './components/icons.js';
// 页面模块按路由懒加载（详见 renderRoute）：首屏不再一次性下载 admin/collection/profile/schedule 等全部代码

// 主站弹层嵌入模式（?embed=1）：隐藏赛事中心顶栏/页脚/移动 dock，只渲染内容
const EMBED_MODE = new URLSearchParams(location.search).get('embed') === '1';
if (EMBED_MODE) document.documentElement.classList.add('tc-embed');

const appEl = document.getElementById('app');
const state = {
  user: getCachedUser(),
  adminRole: null,
  booted: false
};

const NAV = [
  { key: 'pickem', label: '羽坛预言', href: '#/', icon: 'pickem' },
  { key: 'schedule', label: '赛程', href: '#/schedule', icon: 'calendar' },
  { key: 'collection', label: '收藏室', href: '#/collection', icon: 'coins' },
  { key: 'profile', label: '我的空间', href: '#/profile', icon: 'user' }
  // 管理台不放在公开导航：仅管理员可通过直链 #/admin 进入，接口仍由服务端 admin_users 校验
];

let currentNavKey = 'pickem';

function buildRoute() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart] = raw.split('?');
  const segs = pathPart.split('/').filter(Boolean);
  const query = new URLSearchParams(queryPart || '');
  const dec = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
  if (!segs.length) return { page: 'pickemList', nav: 'pickem', query };
  if (segs[0] === 'event' && segs[1]) return { page: 'event', nav: 'schedule', eventId: dec(segs[1]), query };
  if (segs[0] === 'season') return { page: 'season', nav: 'pickem', query };
  if (segs[0] === 'schedule') return { page: 'schedule', nav: 'schedule', query };
  if (segs[0] === 'pickem' && !segs[1]) return { page: 'pickemList', nav: 'pickem', query };
  if (segs[0] === 'pickem' && segs[1]) return { page: 'pickemDetail', nav: 'pickem', pickemEventId: dec(segs[1]), query };
  if (segs[0] === 'collection') return { page: 'collection', nav: 'collection', query };
  if (segs[0] === 'profile' && !segs[1]) return { page: 'profile', nav: 'profile', query };
  if (segs[0] === 'profile' && segs[1]) return { page: 'profile', nav: 'profile', profileUsername: dec(segs[1]), query };
  if (segs[0] === 'admin') return { page: 'admin', nav: 'admin', query };
  return { page: 'notFound', nav: 'pickem', query };
}

function firstChar(name) {
  const arr = [...String(name || '?')];
  return arr[0] || '?';
}

function renderChrome(activeKey) {
  const links = NAV.filter(n => !n.adminOnly || state.adminRole === 'ADMIN');
  const navEl = document.getElementById('tcNav');
  const dockEl = document.getElementById('tcDock');
  if (navEl) {
    navEl.innerHTML = links.map(n => `<a href="${n.href}" class="${n.key === activeKey ? 'is-active' : ''}" ${n.key === activeKey ? 'aria-current="page"' : ''}>${icon(n.icon)}<span>${esc(n.label)}</span></a>`).join('');
  }
  if (dockEl) {
    dockEl.innerHTML = links.map(n => `<a href="${n.href}" class="${n.key === activeKey ? 'is-active' : ''}" ${n.key === activeKey ? 'aria-current="page"' : ''}>${icon(n.icon)}<span>${esc(n.label)}</span></a>`).join('');
  }
  const userEl = document.getElementById('tcUser');
  if (!userEl) return;
  if (state.user) {
    const isAdmin = state.adminRole === 'ADMIN';
    userEl.innerHTML = `<a class="tc-user-chip" href="#/profile" title="${esc(state.user.username)}${isAdmin ? ' · 管理员' : ''} · 进入个人空间">
        <span class="tc-avatar">${esc(firstChar(state.user.username))}</span>
        <span class="tc-user-name">${esc(state.user.username)}</span>
        ${isAdmin ? '<span class="tc-role-dot" title="管理员"></span>' : ''}
      </a>
      <button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" id="tcLogoutBtn">退出</button>`;
  } else {
    userEl.innerHTML = `<button type="button" class="tc-btn tc-btn-sm tc-btn-primary" id="tcLoginBtn">${icon('user')}<span class="tc-hide-sm">登录</span></button>`;
  }
  const loginBtn = document.getElementById('tcLoginBtn');
  if (loginBtn) loginBtn.addEventListener('click', () => openAuth('login'));
  const logoutBtn = document.getElementById('tcLogoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      await logout();
      state.user = null;
      state.adminRole = null;
      renderChrome(currentNavKey);
      toast('已退出登录');
      await renderRoute();
    });
  }
}

let authModeDefault = 'login';
function openAuth(initialMode = 'login') {
  authModeDefault = initialMode;
  const isLocal = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(location.hostname);
  openModal({
    html: `
      <div class="tc-modal-head">
        <div><div class="tc-modal-title">羽一把账号</div><div class="tc-modal-sub">赛事中心与主站共享同一账号与会话，无需重复注册</div></div>
        <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="tc-auth-tabs" role="tablist">
        <button type="button" data-auth-mode="login" class="${authModeDefault === 'login' ? 'is-active' : ''}">登录</button>
        <button type="button" data-auth-mode="signup" class="${authModeDefault === 'signup' ? 'is-active' : ''}">注册</button>
      </div>
      <form id="authForm" autocomplete="off">
        <div class="tc-field">
          <label for="authUser">用户名</label>
          <input class="tc-input" id="authUser" maxlength="16" placeholder="2-16 位中文 / 字母 / 数字 / 下划线" required>
        </div>
        <div class="tc-field">
          <label for="authPass">密码</label>
          <input class="tc-input" id="authPass" type="password" maxlength="64" placeholder="6-64 位" required>
        </div>
        <div class="tc-field" id="authPass2Field" hidden>
          <label for="authPass2">确认密码</label>
          <input class="tc-input" id="authPass2" type="password" maxlength="64">
        </div>
        <div class="tc-form-err" id="authErr"></div>
        <button type="submit" class="tc-btn tc-btn-primary tc-btn-block" id="authSubmit">登录</button>
      </form>
      ${isLocal ? `<div class="tc-demo-hint">
        <span>本地演示账号：<b>demo</b> / <b>demo123456</b>（管理员）；其他玩家 lin / chen / wang / zhao / liu（密码相同）</span>
        <button type="button" id="fillDemo">填入 demo</button>
      </div>` : ''}`,
    onMount(el) {
      let mode = authModeDefault;
      const tabs = el.querySelectorAll('[data-auth-mode]');
      const pass2Field = el.querySelector('#authPass2Field');
      const submit = el.querySelector('#authSubmit');
      const err = el.querySelector('#authErr');
      const form = el.querySelector('#authForm');
      const syncMode = () => {
        tabs.forEach(t => t.classList.toggle('is-active', t.dataset.authMode === mode));
        pass2Field.hidden = mode !== 'signup';
        submit.textContent = mode === 'signup' ? '注册并登录' : '登录';
        err.textContent = '';
      };
      tabs.forEach(t => t.addEventListener('click', () => { mode = t.dataset.authMode; syncMode(); }));
      const fill = el.querySelector('#fillDemo');
      if (fill) fill.addEventListener('click', () => {
        el.querySelector('#authUser').value = 'demo';
        el.querySelector('#authPass').value = 'demo123456';
        el.querySelector('#authUser').focus();
        err.textContent = '';
      });
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const username = el.querySelector('#authUser').value.trim();
        const password = el.querySelector('#authPass').value;
        err.textContent = '';
        if (mode === 'signup') {
          const p2 = el.querySelector('#authPass2').value;
          if (password !== p2) { err.textContent = '两次输入的密码不一致'; return; }
        }
        submit.disabled = true;
        const oldText = submit.textContent;
        submit.textContent = mode === 'signup' ? '注册中…' : '登录中…';
        try {
          const data = mode === 'signup' ? await signup(username, password) : await login(username, password);
          state.user = data.user || { id: null, username };
          const loginName = state.user.username;
          state.adminRole = null;
          closeModal();
          toast((mode === 'signup' ? '注册成功，' : '欢迎回来，') + (loginName || username), 'ok');
          await renderRoute();
          // 管理员角色仅用于头像圆点等细节：后台补齐，不阻塞登录后的页面渲染
          fetchAdminRole().then(role => {
            if (state.user && state.user.username === loginName) { state.adminRole = role; renderChrome(currentNavKey); }
          }).catch(() => {});
        } catch (e) {
          err.textContent = e.message || '操作失败';
          submit.disabled = false;
          submit.textContent = oldText;
        }
      });
      setTimeout(() => { try { el.querySelector('#authUser').focus(); } catch (e) {} }, 40);
    }
  });
}

const ctx = {
  state,
  openAuth,
  async refreshUser() {
    if (!getToken()) {
      clearSession();
      state.user = null;
      state.adminRole = null;
    } else {
      const me = await fetchMe();
      state.user = me;
      state.adminRole = me ? await fetchAdminRole() : null;
    }
    renderChrome(currentNavKey);
  }
};

let routeSeq = 0;
async function renderRoute() {
  const seq = ++routeSeq;
  const route = buildRoute();
  currentNavKey = route.nav || 'pickem';
  renderChrome(currentNavKey);
  appEl.onclick = null;
  window.scrollTo(0, 0);
  const pageCtx = { ...ctx, route, state };
  try {
    let mod;
    if (route.page === 'schedule') {
      mod = await import('./pages/schedule.js'); if (seq !== routeSeq) return;
      return await mod.renderSchedule(appEl, pageCtx);
    }
    if (route.page === 'event') {
      mod = await import('./pages/event.js'); if (seq !== routeSeq) return;
      return await mod.renderEventPage(appEl, pageCtx);
    }
    if (route.page === 'pickemList') {
      mod = await import('./pages/pickem.js'); if (seq !== routeSeq) return;
      return await mod.renderPickemList(appEl, pageCtx);
    }
    if (route.page === 'pickemDetail') {
      mod = await import('./pages/pickem.js'); if (seq !== routeSeq) return;
      return await mod.renderPickemDetail(appEl, pageCtx);
    }
    if (route.page === 'season') {
      mod = await import('./pages/season.js'); if (seq !== routeSeq) return;
      return await mod.renderSeason(appEl, pageCtx);
    }
    if (route.page === 'collection') {
      mod = await import('./pages/collection.js'); if (seq !== routeSeq) return;
      return await mod.renderCollection(appEl, pageCtx);
    }
    if (route.page === 'profile') {
      mod = await import('./pages/profile.js'); if (seq !== routeSeq) return;
      return await mod.renderProfile(appEl, pageCtx, route.profileUsername || null);
    }
    if (route.page === 'admin') {
      mod = await import('./pages/admin.js'); if (seq !== routeSeq) return;
      return await mod.renderAdmin(appEl, pageCtx);
    }
    appEl.innerHTML = `<div class="tc-card tc-empty"><div class="tc-empty-title">页面不存在</div><div class="tc-empty-sub">链接可能已失效或输入有误。</div><a class="tc-btn tc-btn-primary" href="#/">返回羽坛预言</a></div>`;
  } catch (e) {
    if (seq !== routeSeq) return;
    console.error('[tc] render error', e);
    appEl.innerHTML = `<div class="tc-card tc-error-box"><div class="tc-empty-title">页面出错</div><div class="tc-empty-sub">${esc(e && e.message ? e.message : '未知错误')}</div><a class="tc-btn tc-btn-ghost" href="#/">返回羽坛预言</a></div>`;
  }
}

// 导航悬停 / 触摸时预取对应页面模块（不请求接口，只加载 JS 模块）
const PREFETCH_LOADERS = {
  '': () => import('./pages/pickem.js'),
  pickem: () => import('./pages/pickem.js'),
  schedule: () => import('./pages/schedule.js'),
  event: () => import('./pages/event.js'),
  season: () => import('./pages/season.js'),
  collection: () => import('./pages/collection.js'),
  profile: () => import('./pages/profile.js'),
  admin: () => import('./pages/admin.js')
};
const prefetched = new Set();
function prefetchHash(href) {
  if (EMBED_MODE) return; // 嵌入主站我的空间时只展示个人空间，不预取其它页面
  const raw = String(href || '').replace(/^#\/?/, '');
  const head = raw.split('?')[0].split('/').filter(Boolean)[0] || '';
  if (prefetched.has(head)) return;
  const fn = PREFETCH_LOADERS[head] || PREFETCH_LOADERS.pickem;
  prefetched.add(head);
  try { Promise.resolve(fn()).catch(() => {}); } catch (e) {}
}
function bindPrefetchListeners() {
  const onHoverOrTouch = (ev) => {
    const t = ev.target;
    const a = t && t.closest ? t.closest('a[href^="#/"]') : null;
    if (a) prefetchHash(a.getAttribute('href'));
  };
  document.addEventListener('pointerover', onHoverOrTouch, { passive: true });
  document.addEventListener('touchstart', onHoverOrTouch, { passive: true });
  document.addEventListener('focusin', onHoverOrTouch);
}

async function boot() {
  // 先用本地缓存的用户信息立即渲染，不再阻塞等待 /api/me 与管理员 whoami（我的空间/首页加载更快）
  const cached = getCachedUser();
  state.user = getToken() ? (cached || null) : null;
  state.adminRole = null;
  state.booted = true;
  window.addEventListener('hashchange', () => { renderRoute(); });
  bindPrefetchListeners();
  if (EMBED_MODE) {
    // 主站重新打开我的空间时通过 postMessage 刷新当前页，不需要重载整个 iframe/应用
    window.addEventListener('message', (ev) => {
      if (ev.origin !== location.origin) return;
      if (ev.data && ev.data.type === 'fuyiba:space-refresh') { renderRoute(); }
    });
    // 嵌入主站「我的空间」时：站内其它页面在新标签打开；羽坛预言暂未开放只提示
    document.addEventListener('click', (ev) => {
      const a = ev.target.closest && ev.target.closest('a[href^="#/"]');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (href.startsWith('#/profile')) return;
      ev.preventDefault();
      if (href === '#/' || href.startsWith('#/pickem')) { toast('羽坛预言即将上线，敬请期待'); return; }
      window.open('/events/' + href, '_blank', 'noopener');
    }, true);
  }
  await renderRoute();
  // 后台静默校验会话：仅在登录态/用户名发生变化时才重绘（页面自身接口遇到 401 也会触发 refreshUser）
  // 嵌入主站我的空间时已有缓存用户且页面接口会自行处理 401，不再额外请求 /api/me，少一次接口往返
  if (getToken() && (!EMBED_MODE || !state.user)) {
    fetchMe().then((me) => {
      const prevName = state.user && state.user.username;
      const nextName = me && me.username;
      state.user = me;
      if (!me) state.adminRole = null;
      if (prevName !== nextName) { renderChrome(currentNavKey); renderRoute(); }
    }).catch(() => {});
  }
}

boot();
