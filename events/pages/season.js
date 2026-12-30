// 2027 赛季预热页：重点大赛时间线 + 倒计时 + 开赛预约提醒（账号同步 / 本机兜底）
import { api } from '../services/api.js';
import { esc, toast, coinPoster } from '../services/ui.js';
import { icon } from '../components/icons.js';
import { openPickemTutorial } from '../components/tutorial.js';
import {
  seasonEditions2027, nextSeasonEdition, seasonStatusOf, shortDateRange,
  getLocalReminders, setLocalReminders
} from '../components/season.js';

export async function renderSeason(root, ctx) {
  root.innerHTML = `<div class="tc-page-loading"><span class="tc-spinner"></span>正在加载 2027 赛季预热…</div>`;
  const user = ctx.state.user;
  let reminder = { available: false, counts: {}, mine: [] };
  let practiceId = null;
  const [remRes, pkRes] = await Promise.allSettled([
    api('/api/pickem/reminders', { auth: !!user }),
    api('/api/pickem/events', { auth: !!user })
  ]);
  if (remRes.status === 'fulfilled' && remRes.value) reminder = remRes.value;
  if (pkRes.status === 'fulfilled' && pkRes.value) {
    const sim = (pkRes.value.events || []).find(e => e.simulationMode);
    if (sim) practiceId = sim.id;
  }
  const remoteOk = !!reminder.available;
  const mine = new Set(remoteOk ? (reminder.mine || []) : (user ? getLocalReminders() : []));
  const counts = remoteOk ? (reminder.counts || {}) : {};
  const editions = seasonEditions2027();
  const next = nextSeasonEdition();
  const nextSt = next ? seasonStatusOf(next) : null;

  function countText(id) {
    if (!remoteOk) return mine.has(id) ? '已保存在本机' : '本机提醒（账号同步暂未开启）';
    const c = counts[id] || 0;
    return c > 0 ? `${c} 人已预约` : '成为第一个预约的人';
  }

  function seasonCard(ed) {
    const st = seasonStatusOf(ed);
    const isNext = !!next && ed.id === next.id && st.key !== 'DONE';
    const has = mine.has(ed.id);
    const badge = isNext
      ? '<span class="tc-badge tone-gold">下一站</span>'
      : st.key === 'LIVE' ? '<span class="tc-badge tone-brand">进行中</span>'
        : st.key === 'DONE' ? '<span class="tc-badge tone-muted">已结束</span>' : '';
    return `<article class="tc-card tc-season-card${isNext ? ' is-next' : ''}" data-testid="season-card" data-edition="${esc(ed.id)}">
      <div class="tc-season-card-art">
        <img src="${coinPoster('gold', ed)}" alt="${esc(ed.top)} 金牌纪念币预告" loading="lazy" decoding="async">
      </div>
      <div class="tc-season-card-body">
        <div class="tc-season-card-top">
          <span class="tc-level-badge is-${esc(ed.levelTier)}" data-testid="season-level">${esc(ed.tournamentLevel)}</span>
          ${ed.format === 'group_knockout' ? '<span class="tc-badge tone-info" data-testid="season-format-badge">小组赛制</span>' : ''}
          ${badge}
        </div>
        <h3>${esc(ed.nameCn)} <small>${esc(ed.top)} · ${esc(ed.city || '')}</small></h3>
        <div class="tc-season-meta" data-testid="season-date">${esc(shortDateRange(ed.startDate, ed.endDate))} · ${esc(st.text)}</div>
        <div class="tc-season-card-foot">
          <button type="button" class="tc-btn tc-btn-sm ${has ? 'tc-btn-soft' : 'tc-btn-ghost'}" data-remind-edition="${esc(ed.id)}" aria-pressed="${has ? 'true' : 'false'}" data-testid="season-remind-btn">${has ? icon('check') + '已预约' : icon('bell') + '提醒我'}</button>
          <span class="tc-small tc-dim" data-testid="season-remind-count">${esc(countText(ed.id))}</span>
        </div>
      </div>
    </article>`;
  }

  let heroCount = `<div class="tc-season-count"><div class="tc-season-count-label">赛季预热</div><div class="tc-season-count-big">—<small>待公布</small></div></div>`;
  let heroBtn = '';
  if (next && nextSt) {
    let big, unit;
    if (nextSt.key === 'UPCOMING') {
      big = String(nextSt.daysUntil);
      unit = nextSt.daysUntil === 1 ? '明天开赛' : '天后开赛';
    } else if (nextSt.key === 'LIVE') {
      big = `D${nextSt.dayIndex}`;
      unit = '进行中';
    } else {
      big = '—';
      unit = '已结束';
    }
    const hasNext = mine.has(next.id);
    heroBtn = nextSt.key !== 'DONE'
      ? `<button type="button" class="tc-btn tc-btn-primary tc-btn-lg" data-remind-edition="${esc(next.id)}" data-testid="season-hero-remind">${hasNext ? icon('check') + '已预约首站提醒' : icon('bell') + '预约首站提醒'}</button>`
      : `<a class="tc-btn tc-btn-primary tc-btn-lg" href="#/schedule?year=2027">${icon('calendar')}查看 2027 赛程</a>`;
    heroCount = `<div class="tc-season-count" data-testid="season-countdown">
      <div class="tc-season-count-label"><span>下一站 · ${esc(next.nameCn)}</span><span class="tc-level-badge is-${esc(next.levelTier)}">${esc(next.tournamentLevel)}</span></div>
      <div class="tc-season-count-big">${esc(big)}<small>${esc(unit)}</small></div>
      <div class="tc-season-count-date">${esc(shortDateRange(next.startDate, next.endDate))} · ${esc(next.city || next.country || '')} · ${esc(next.startDate)} 开赛</div>
    </div>`;
  }
  const note = user
    ? `已登录 ${esc(user.username)} · ${remoteOk ? '预约与羽一把账号同步，开赛后会在羽坛预言首页提醒' : '账号预约同步暂未开启，点击会先保存在本机'}`
    : '预约提醒需登录羽一把账号（与主站共用），未登录也可以先逛预热页';

  root.innerHTML = `
    <div data-testid="season-page">
      <a class="tc-back" href="#/">${icon('arrowLeft')}羽坛预言</a>
      <section class="tc-season-hero">
        <div class="tc-season-hero-main">
          <div class="tc-eyebrow">2027 SEASON · 羽坛预言预热</div>
          <h1 class="tc-hall-title">2027 赛季预热</h1>
          <p class="tc-season-hero-sub">1 月到 3 月，五站超级 1000 / 750 / 500 大赛连轴开打；2027 起超级 1000 与世锦赛男单改为小组赛制（48 人 · 16 组 × 3）。预约提醒，开赛不落下；每一站都有专属纪念币。</p>
          <div class="tc-season-hero-actions">
            ${heroBtn}
            <button type="button" class="tc-btn tc-btn-ghost" id="seasonGuideBtn">${icon('info')}3 步上手</button>
            ${practiceId ? `<a class="tc-btn tc-btn-ghost" href="#/pickem/${encodeURIComponent(practiceId)}">${icon('spark')}去新手练习场</a>` : ''}
          </div>
          <div class="tc-season-hero-note">${note}</div>
        </div>
        ${heroCount}
      </section>

      <section class="tc-season-section" data-testid="season-list">
        <div class="tc-pk-section-head">
          <h2>${icon('calendar')}2027 重点大赛</h2>
          <span class="tc-small tc-muted">点「提醒我」预约开赛提醒，可随时取消</span>
        </div>
        <div class="tc-season-grid">
          ${editions.map(seasonCard).join('')}
        </div>
      </section>

      <section class="tc-card tc-season-format-note" data-testid="season-format-note">
        <h2>${icon('info')}2027 新赛制：小组赛 + 淘汰赛</h2>
        <ul>
          <li><b>超级 1000（5 站，每站 11 天）</b>：男单 48 人分 16 组、每组 3 人单循环，小组第一晋级 16 强淘汰赛；双打仍为 32 对单败淘汰。</li>
          <li><b>2027 世锦赛（7 月 14–25 日，加拿大密西沙加）</b>：五个单项都设小组赛；男单 48 人 16 组 × 3（小组第一进 16 强），双打 32 对 8 组 × 4（每组前二进 16 强）。</li>
          <li><b>2027 苏迪曼杯（北京）</b>：24 队分 3 组 × 8，每队联赛 3 场团体对抗（五场三胜），每赢 1 个单项 1 分 + 对抗胜额外 2 分，总排名前 12 进淘汰赛；淘汰赛 16 签 + 4 轮空，五场三胜（男单/女单/男双/女双/混双，先到 3 胜即结束，3-0 后剩余单项不进行）。</li>
          <li><b>羽坛预言</b>：已支持三套签表系统——传统淘汰树、小组赛制（每组只猜 1 名出线者共 16 题 + 淘汰赛按填写顺序逐轮推导，满分 62）、团体赛制（小组只选 12 支出线国家/地区共 12 题 + 淘汰赛逐项填五场三胜，满分 202）；每个阶段猜对一半即过关。</li>
        </ul>
      </section>

      <section class="tc-card tc-season-how">
        <h2>${icon('info')}预约提醒怎么用</h2>
        <p>点「提醒我」预约任意一站。开赛或活动开放后，羽坛预言首页会显示你的预约提醒条；每站签表公布后即可进入预测。预约只做提醒，不扣币、不发奖励，可随时取消。</p>
        <div class="tc-season-links">
          <a class="tc-btn tc-btn-ghost tc-btn-sm" href="#/collection">${icon('coins')}看 2027 纪念币预告</a>
          <a class="tc-btn tc-btn-ghost tc-btn-sm" href="#/schedule?year=2027">${icon('calendar')}2027 赛程</a>
        </div>
      </section>
    </div>`;

  root.querySelector('#seasonGuideBtn')?.addEventListener('click', () => openPickemTutorial());
  root.onclick = async (ev) => {
    const btn = ev.target.closest('[data-remind-edition]');
    if (!btn) return;
    if (!ctx.state.user) { ctx.openAuth(); return; }
    const id = btn.dataset.remindEdition;
    const ed = editions.find(e => e.id === id);
    if (!ed) return;
    const adding = !mine.has(id);
    const action = adding ? 'add' : 'remove';
    const label = ed.nameCn || ed.top;
    btn.disabled = true;
    if (remoteOk) {
      try {
        await api('/api/pickem/reminders', { method: 'POST', body: { editionId: id, action } });
        toast(adding ? `已预约 ${label}，开赛时提醒你` : `已取消 ${label} 的开赛提醒`, 'ok');
        await renderSeason(root, ctx);
      } catch (e) {
        if (e.status === 401) { await ctx.refreshUser(); await renderSeason(root, ctx); return; }
        if (e.code === 'REMINDERS_UNAVAILABLE') {
          const local = new Set(getLocalReminders());
          if (adding) local.add(id); else local.delete(id);
          setLocalReminders([...local]);
          toast(adding ? `已保存在本机：${label} 开赛提醒` : `已取消 ${label} 的提醒`, 'ok');
          await renderSeason(root, ctx);
          return;
        }
        toast(e.message || '操作失败，请稍后再试', 'error');
        btn.disabled = false;
      }
      return;
    }
    const local = new Set(getLocalReminders());
    if (adding) local.add(id); else local.delete(id);
    setLocalReminders([...local]);
    toast(adding ? `已保存在本机：${label} 开赛提醒` : `已取消 ${label} 的提醒`, 'ok');
    await renderSeason(root, ctx);
  };
}
