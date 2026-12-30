// 个人空间（Steam 风格展示页）：等级进度、展示柜、羽一把成就、羽坛预言战绩、纪念币陈列与最近动态
// 数据来源：GET /api/profile/space（主站云端资料 + 赛事中心权威计算）；主题与签名先在本地保存（不上传、不改主站表）
import { api } from '../services/api.js';
import { esc, fmtDateTime, tierBadge, tierLabel, coinPoster, openModal, closeModal, toast } from '../services/ui.js';
import { icon } from '../components/icons.js';
import { resolveCoinEdition, formatSerial } from '../components/coin-designs.js';
import { ALL_ACHIEVEMENTS, MAIN_ACHIEVEMENTS } from '../components/achievements.js';

const TIER_RANK = { bronze: 1, silver: 2, gold: 3, diamond: 4 };
const TIER_TITLES = { diamond: '钻石羽收藏家', gold: '金羽预言家', silver: '银羽预言家', bronze: '铜羽预言家' };
const THEMES = [
  { id: 'crimson', label: '赤金', desc: 'BWF 徽章红 × 暖金' },
  { id: 'graphite', label: '石墨', desc: '低饱和石墨黑 × 银灰' },
  { id: 'ice', label: '冰蓝', desc: '冰蓝 × 钻石高光' },
  { id: 'jade', label: '翠羽', desc: '球场翠绿 × 青铜' }
];

function firstChar(name) {
  const arr = [...String(name || '?')];
  return arr[0] || '?';
}
function prefKey(userId, name) { return `fuyiba_space_${name}_${userId}`; }
function getPref(userId, name, def = '') {
  try { return localStorage.getItem(prefKey(userId, name)) || def; } catch (e) { return def; }
}
function setPref(userId, name, val) {
  try { localStorage.setItem(prefKey(userId, name), val); } catch (e) {}
}
function awardEdition(a) {
  return resolveCoinEdition({
    tournamentName: a.tournamentName,
    discipline: a.discipline,
    year: a.awardedAt ? new Date(a.awardedAt).getFullYear() : 2027
  });
}
function fmtDay(v) {
  if (!v) return '—';
  return String(fmtDateTime(v, { year: true })).slice(0, 10);
}
function fmtNum(n) {
  const x = Number(n) || 0;
  return x.toLocaleString('zh-CN');
}

export async function renderProfile(root, ctx, usernameParam = null) {
  const viewingOther = !!usernameParam;
  if (!ctx.state.user && !viewingOther) {
    renderLoginGate(root, ctx);
    return;
  }
  root.innerHTML = `<div class="tc-page-loading"><span class="tc-spinner"></span>正在读取个人空间…</div>`;
  let space;
  try {
    const path = viewingOther ? '/api/profile/space?u=' + encodeURIComponent(usernameParam) : '/api/profile/space';
    const data = await api(path, { auth: !viewingOther });
    space = data.space;
  } catch (e) {
    if (e.status === 401) {
      await ctx.refreshUser();
      if (!ctx.state.user) { renderLoginGate(root, ctx); return; }
    }
    const title = e.status === 404 ? '没有找到这位玩家' : '加载个人空间失败';
    const sub = e.status === 404 ? `用户名「${usernameParam}」不存在，或尚未注册羽一把。` : (e.message || '请稍后再试');
    root.innerHTML = `<div class="tc-error-box tc-card"><div class="tc-empty-title">${esc(title)}</div><div class="tc-empty-sub">${esc(sub)}</div>
      <a class="tc-btn tc-btn-primary" href="#/">返回羽坛预言</a></div>`;
    return;
  }

  const user = space.user || {};
  const p = space.profile || {};
  const tc = space.tc || {};
  const awards = tc.awards || [];
  const scores = tc.scores || [];
  const isSelf = !!space.isSelf;
  const mainAchMap = (p.achievements && typeof p.achievements === 'object') ? p.achievements : {};
  const tcAchMap = new Map((tc.tcAchievements || []).map(a => [a.id, a.unlockedAt]));

  const achList = ALL_ACHIEVEMENTS.map(a => {
    const unlockedAt = a.source === 'tc' ? (tcAchMap.get(a.id) || null) : (mainAchMap[a.id] || null);
    return { ...a, unlockedAt };
  });
  const unlockedAch = achList.filter(a => a.unlockedAt).sort((a, b) => Number(b.unlockedAt) - Number(a.unlockedAt));
  const unlockedCount = unlockedAch.length;
  const tcAchTotal = achList.filter(a => a.source === 'tc').length;
  const mainAchTotal = achList.length - tcAchTotal;

  const played = p.totalPlayed || 0;
  const wins = p.totalWins || 0;
  const winRate = played > 0 ? Math.round((wins / played) * 100) : 0;
  const bestRatePct = Math.round((tc.bestRate || 0) * 100);
  const xp = (p.pts || 0) + played * 4 + wins * 6 + awards.length * 150 + unlockedCount * 40 + (p.gachaCount || 0) * 3 + (tc.predictions || 0) * 2;
  const level = Math.floor(xp / 300) + 1;
  const lvlFloor = (level - 1) * 300;
  const lvlNext = level * 300;
  const lvlPct = Math.max(0, Math.min(100, Math.round(((xp - lvlFloor) / 300) * 100)));

  const highestTier = awards.reduce((best, a) => ((TIER_RANK[a.tier] || 0) > (TIER_RANK[best] || 0) ? a.tier : best), null);
  const rankTitle = highestTier ? TIER_TITLES[highestTier]
    : (p.pts >= 1800 ? '世界冠军段位' : p.pts >= 1500 ? '超级1000段位' : p.pts >= 900 ? '超级500段位' : p.pts >= 300 ? '挑战赛段位' : '羽坛新秀');
  const bestAward = awards.slice().sort((a, b) => ((TIER_RANK[b.tier] || 0) - (TIER_RANK[a.tier] || 0)) || String(b.awardedAt).localeCompare(String(a.awardedAt)))[0] || null;

  const theme = isSelf ? getPref(user.id, 'theme', 'crimson') : 'crimson';
  const safeTheme = THEMES.some(t => t.id === theme) ? theme : 'crimson';
  const bio = isSelf ? getPref(user.id, 'bio', '') : '';

  // ---- 最近动态：赛事中心纪念币/结算 + 主站成就解锁 ----
  const mainDefById = new Map(MAIN_ACHIEVEMENTS.map(a => [a.id, a]));
  const acts = [...(space.timeline || [])];
  for (const [id, ts] of Object.entries(mainAchMap)) {
    const def = mainDefById.get(id);
    if (!def) continue;
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) continue;
    acts.push({
      type: 'achievement', date: new Date(n).toISOString(),
      title: `解锁成就「${def.name}」`, detail: `${def.cat} · ${def.emoji} ${def.desc}`
    });
  }
  acts.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const recentActs = acts.slice(0, 10);

  const actEmoji = (a) => a.type === 'award' ? (a.tier === 'diamond' ? '💎' : a.tier === 'gold' ? '🥇' : a.tier === 'silver' ? '🥈' : '🥉')
    : a.type === 'achievement' ? '🎖' : '🔮';

  root.innerHTML = `
    <section class="tc-space-hero theme-${safeTheme}" data-testid="space-hero">
      <div class="tc-space-hero-deco" aria-hidden="true"></div>
      <div class="tc-space-hero-top">
        <div class="tc-space-avatar" aria-hidden="true">${esc(firstChar(user.username))}</div>
        <div class="tc-space-id">
          <div class="tc-space-name-row">
            <h1 class="tc-space-name">${esc(user.username)}</h1>
            ${highestTier ? tierBadge(highestTier, TIER_TITLES[highestTier]) : `<span class="tc-tag">${esc(rankTitle)}</span>`}
            ${isSelf ? '<span class="tc-space-self-tag">我的空间</span>' : ''}
          </div>
          <div class="tc-space-meta">Lv.${level} · ${esc(rankTitle)} · 加入于 ${esc(fmtDay(user.createdAt))}</div>
          <p class="tc-space-bio ${bio ? '' : 'is-empty'}">${bio ? esc(bio) : (isSelf ? '还没有个性签名，点「编辑名片」写一句吧。' : '这位玩家还没有留下签名。')}</p>
        </div>
        <div class="tc-space-actions">
          ${isSelf ? `<button type="button" class="tc-btn tc-btn-sm tc-btn-soft" id="spaceEdit">编辑名片</button>` : ''}
        </div>
      </div>
      <div class="tc-space-level">
        <div class="tc-space-level-row"><span>空间等级 <b>Lv.${level}</b></span><span class="tc-dim">${fmtNum(xp)} / ${fmtNum(lvlNext)} XP</span></div>
        <div class="tc-space-bar" role="progressbar" aria-valuenow="${lvlPct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${lvlPct}%"></i></div>
      </div>
      <div class="tc-space-chips">
        <span class="tc-space-chip">🏸 ${esc(rankTitle)}</span>
        <span class="tc-space-chip">🎖 成就 ${unlockedCount}/${achList.length}</span>
        <span class="tc-space-chip">🪙 纪念币 ${awards.length}</span>
        <span class="tc-space-chip">🔮 羽坛预言结算 ${tc.settledEvents || 0} 场</span>
        ${p.gachaCount ? `<span class="tc-space-chip">📇 图鉴 ${p.gachaCount} 人</span>` : ''}
      </div>
    </section>

    <section class="tc-space-showcase" aria-label="展示柜">
      <div class="tc-space-show-card tc-space-best">
        <div class="tc-eyebrow">SHOWCASE · 最佳纪念币</div>
        ${bestAward ? `
          <div class="tc-space-best-row">
            <img src="${coinPoster(bestAward.tier, awardEdition(bestAward))}" alt="" class="tc-space-best-img" loading="lazy">
            <div class="tc-space-best-info">
              <div class="tc-space-best-name">${esc(bestAward.name || (tierLabel(bestAward.tier) + '纪念币'))}</div>
              <div class="tc-small tc-muted">${esc(bestAward.tournamentName || '赛事')}</div>
              <div class="tc-space-best-meta">
                ${tierBadge(bestAward.tier, tierLabel(bestAward.tier) + '牌')}
                <span class="tc-mono">${esc(bestAward.score)}/${esc(bestAward.maxScore)} 分</span>
              </div>
              <div class="tc-small tc-dim">${bestAward.serial != null ? esc(formatSerial(bestAward.serial)) + ' · ' : ''}${esc(fmtDay(bestAward.awardedAt))} 授予</div>
            </div>
          </div>
          <a class="tc-space-show-link" href="#/collection?award=${esc(bestAward.awardId)}">查看纪念币详情 ›</a>
        ` : `<div class="tc-space-empty-mini">还没有纪念币，去羽坛预言完成一次预测吧。</div>`}
      </div>
      <div class="tc-space-show-card">
        <div class="tc-eyebrow">PREDICTION · 羽坛预言战绩</div>
        ${(tc.settledEvents || 0) > 0 ? `
          <div class="tc-space-show-big">${bestRatePct}%<small>单场最高得分率</small></div>
          <div class="tc-space-show-kv">
            <span>最佳 <b>${esc(tc.bestScore)}/${esc(tc.finalMaxScore)}</b> 分</span>
            <span>结算 <b>${esc(tc.settledEvents)}</b> 场</span>
            <span>累计预测 <b>${esc(tc.predictions || 0)}</b> 次</span>
          </div>
        ` : `<div class="tc-space-empty-mini">${(tc.predictions || 0) > 0 ? `已提交 ${esc(tc.predictions)} 次预测，等待赛事结算。` : '还没有羽坛预言记录，去预测一场赛事吧。'}</div>`}
        <a class="tc-space-show-link" href="#/pickem">前往羽坛预言 ›</a>
      </div>
      <div class="tc-space-show-card">
        <div class="tc-eyebrow">ACHIEVEMENTS · 成就进度</div>
        <div class="tc-space-show-big">${Math.round((unlockedCount / Math.max(1, achList.length)) * 100)}%<small>${unlockedCount} / ${achList.length} 项成就已解锁</small></div>
        <div class="tc-space-bar"><i style="width:${Math.round((unlockedCount / Math.max(1, achList.length)) * 100)}%"></i></div>
        <div class="tc-space-ach-preview">
          ${unlockedAch.slice(0, 6).map(a => `<span class="tc-space-ach-pill" title="${esc(a.name)}：${esc(a.desc)}">${a.emoji}</span>`).join('') || '<span class="tc-small tc-dim">暂无已解锁成就</span>'}
        </div>
      </div>
    </section>

    <section class="tc-space-stats" aria-label="数据统计">
      <div class="tc-stat-card"><span class="tc-stat-ico">🏆</span><b>${fmtNum(p.pts)}</b><small>答题积分</small></div>
      <div class="tc-stat-card"><span class="tc-stat-ico">🎯</span><b>${fmtNum(played)}</b><small>对局场次</small></div>
      <div class="tc-stat-card"><span class="tc-stat-ico">📈</span><b>${winRate}%</b><small>对局胜率（${fmtNum(wins)} 胜）</small></div>
      <div class="tc-stat-card"><span class="tc-stat-ico">🔥</span><b>${fmtNum(p.bestStreak)}</b><small>最高连胜</small></div>
      <div class="tc-stat-card"><span class="tc-stat-ico">📇</span><b>${fmtNum(p.gachaCount)}</b><small>图鉴收集 / ${fmtNum(p.gachaTotal)} 抽</small></div>
      <div class="tc-stat-card"><span class="tc-stat-ico">📅</span><b>${fmtNum(p.dailyDays)}</b><small>每日打卡（${fmtNum(p.dailyCount)} 天记录）</small></div>
      <div class="tc-stat-card"><span class="tc-stat-ico">🪙</span><b>${fmtNum(p.coins)}</b><small>羽球币余额</small></div>
      <div class="tc-stat-card"><span class="tc-stat-ico">⚡</span><b>${fmtNum(p.ptsRt)}</b><small>实时对战积分（${fmtNum(p.rtWins)} 胜）</small></div>
    </section>

    <div class="tc-space-columns">
      <section class="tc-card tc-space-panel" aria-label="纪念币陈列柜">
        <div class="tc-board-head" style="margin-bottom:10px">
          <h2 class="tc-section-title">🪙 纪念币陈列柜</h2>
          <a class="tc-small tc-link" href="#/collection">进入收藏室 ›</a>
        </div>
        ${awards.length ? `<div class="tc-space-cabinet">
          ${awards.map(a => {
            const ed = awardEdition(a);
            return `<a class="tc-space-coin" href="#/collection?award=${esc(a.awardId)}" aria-label="查看 ${esc(a.name || '纪念币')}">
              <img src="${coinPoster(a.tier, ed)}" alt="" loading="lazy">
              <span class="tc-space-coin-name">${esc(a.name || (tierLabel(a.tier) + '纪念币'))}</span>
              <span class="tc-space-coin-meta">${esc(a.tournamentName || '赛事')}</span>
              <span class="tc-space-coin-meta">${esc(a.score)}/${esc(a.maxScore)} 分${a.serial != null ? ' · ' + esc(formatSerial(a.serial)) : ''}</span>
            </a>`;
          }).join('')}
        </div>` : `<div class="tc-empty-mini">收藏柜还是空的。参与羽坛预言并在结算后达到等级门槛，就能获得永久纪念币。</div>`}
      </section>

      <section class="tc-card tc-space-panel" aria-label="最近动态">
        <div class="tc-board-head" style="margin-bottom:10px">
          <h2 class="tc-section-title">📜 最近动态</h2>
        </div>
        ${recentActs.length ? `<ol class="tc-space-timeline">
          ${recentActs.map(a => `<li class="tc-space-act">
            <span class="tc-space-act-dot">${actEmoji(a)}</span>
            <div class="tc-space-act-body">
              <div class="tc-space-act-title">${esc(a.title)}</div>
              <div class="tc-space-act-detail">${esc(a.detail || '')}</div>
            </div>
            <span class="tc-space-act-date">${esc(fmtDay(a.date))}</span>
          </li>`).join('')}
        </ol>` : `<div class="tc-empty-mini">还没有动态。完成预测、解锁成就或获得纪念币后会出现在这里。</div>`}
      </section>
    </div>

    <section class="tc-card tc-space-panel tc-space-ach-panel" aria-label="羽一把成就">
      <div class="tc-board-head" style="margin-bottom:10px">
        <h2 class="tc-section-title">🎖 羽一把成就展柜</h2>
        <span class="tc-small tc-muted">已解锁 <b>${unlockedCount}</b> / ${achList.length} · 仅展示已解锁成就</span>
      </div>
      ${unlockedAch.length ? `<div class="tc-ach-grid" id="spaceAchGrid">
        ${unlockedAch.map(a => `<div class="tc-ach-card is-unlocked" data-source="${esc(a.source)}" data-cat="${esc(a.cat)}" data-id="${esc(a.id)}">
          <div class="tc-ach-medal" aria-hidden="true">${a.emoji}</div>
          <div class="tc-ach-info">
            <div class="tc-ach-name">${esc(a.name)}${a.source === 'tc' ? '<span class="tc-ach-src">赛事中心</span>' : ''}</div>
            <div class="tc-ach-desc">${esc(a.desc)}</div>
            <div class="tc-ach-meta">${esc(a.cat)} · ${esc(fmtDay(a.unlockedAt))} 解锁</div>
          </div>
        </div>`).join('')}
      </div>` : `<div class="tc-empty-mini">还没有解锁成就。去羽坛预言提交一次预测，或到主站玩一局，解锁后的成就会展示在这里。</div>`}
    </section>
    <div class="tc-small tc-dim" style="margin-top:4px">个人空间仅展示公开战绩与荣誉，不展示密码、会话或未公开数据；纪念币奖励判定以服务端结算与发放记录为准。</div>
  `;

  // ---- 编辑名片（本地主题 + 签名；不修改主站数据）----
  const editBtn = root.querySelector('#spaceEdit');
  if (editBtn) {
    editBtn.addEventListener('click', () => {
      let picked = safeTheme;
      openModal({
        html: `
          <div class="tc-modal-head">
            <div><div class="tc-modal-title">编辑个人名片</div><div class="tc-modal-sub">仅保存在当前浏览器，不会修改主站账号资料</div></div>
            <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
          </div>
          <form id="spaceEditForm" autocomplete="off">
            <div class="tc-field">
              <label>名片主题</label>
              <div class="tc-space-theme-grid">
                ${THEMES.map(t => `<button type="button" class="tc-space-theme-opt theme-${t.id} ${t.id === safeTheme ? 'is-active' : ''}" data-theme="${t.id}">
                  <span class="tc-space-theme-swatch"></span>
                  <b>${esc(t.label)}</b><small>${esc(t.desc)}</small>
                </button>`).join('')}
              </div>
            </div>
            <div class="tc-field">
              <label for="spaceBioInput">个性签名（最多 80 字）</label>
              <textarea class="tc-input tc-textarea" id="spaceBioInput" maxlength="80" rows="3" placeholder="例如：野球场十级选手，世界羽坛云教练">${esc(bio)}</textarea>
            </div>
            <button type="submit" class="tc-btn tc-btn-primary tc-btn-block">保存名片</button>
          </form>`,
        onMount(el) {
          el.querySelectorAll('[data-theme]').forEach(btn => {
            btn.addEventListener('click', () => {
              picked = btn.dataset.theme;
              el.querySelectorAll('[data-theme]').forEach(b => b.classList.toggle('is-active', b === btn));
            });
          });
          el.querySelector('#spaceEditForm').addEventListener('submit', (ev) => {
            ev.preventDefault();
            const nextBio = el.querySelector('#spaceBioInput').value.trim().slice(0, 80);
            setPref(user.id, 'theme', picked);
            setPref(user.id, 'bio', nextBio);
            closeModal();
            toast('名片已更新', 'ok');
            renderProfile(root, ctx, usernameParam);
          });
        }
      });
    });
  }
}

function renderLoginGate(root, ctx) {
  root.innerHTML = `
    <section class="tc-space-hero theme-crimson tc-space-gate" data-testid="space-gate">
      <div class="tc-space-hero-deco" aria-hidden="true"></div>
      <div class="tc-space-hero-top">
        <div class="tc-space-avatar" aria-hidden="true">羽</div>
        <div class="tc-space-id">
          <div class="tc-space-name-row"><h1 class="tc-space-name">你的个人空间</h1><span class="tc-space-self-tag">Steam 风格展示页</span></div>
          <div class="tc-space-meta">登录后查看你的羽一把成就、羽坛预言战绩、等级进度与纪念币陈列</div>
          <p class="tc-space-bio is-empty">就像 Steam 个人空间一样，把你在羽一把的每一次预测、每一枚纪念币和每一项成就集中展示出来。</p>
        </div>
        <div class="tc-space-actions">
          <button type="button" class="tc-btn tc-btn-primary" id="spaceLogin">${icon('user')}登录查看我的空间</button>
        </div>
      </div>
      <div class="tc-space-chips">
        <span class="tc-space-chip">🎖 ${ALL_ACHIEVEMENTS.length} 项成就（主站 + 赛事中心）</span>
        <span class="tc-space-chip">🪙 纪念币陈列柜</span>
        <span class="tc-space-chip">🔮 羽坛预言战绩</span>
        <span class="tc-space-chip">📇 展示柜与等级进度</span>
      </div>
      <div class="tc-space-gate-coins" aria-hidden="true">
        ${['bronze', 'silver', 'gold', 'diamond'].map(t => `<img src="${coinPoster(t)}" alt="${esc(tierLabel(t))}纪念币通用示例" loading="lazy">`).join('')}
      </div>
    </section>
    <div class="tc-small tc-dim" style="margin-top:10px">与主站同一账号，登录后自动同步；主题与个性签名保存在本机浏览器。</div>`;
  const btn = root.querySelector('#spaceLogin');
  if (btn) btn.addEventListener('click', () => ctx.openAuth());
}
