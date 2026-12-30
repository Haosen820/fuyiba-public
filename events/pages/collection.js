// 荣誉收藏室：我的永久纪念币（静态海报详情）+ 等级图鉴（通用示例币 3D 预览）+ 未启用挑战说明
// 收藏柜获奖纪念币、等级图鉴与赛事版本均支持 3D 模型展示（各版本都有对应 GLB，WebGL 不可用时回退静态海报）。
import { api } from '../services/api.js';
import {
  esc, fmtDateTime, tierBadge, tierLabel, coinPoster, openModal, toast
} from '../services/ui.js';
import { icon } from '../components/icons.js';
import { COIN_EDITIONS, COIN_ARTWORKS, FEATURED_EDITION_ID, GENERIC_EDITION, BETA_EDITION, UPCOMING_EDITIONS_2027, resolveCoinEdition, formatSerial } from '../components/coin-designs.js';

function levelClass(level) {
  const s = String(level || '');
  if (/1000/.test(s)) return '1000';
  if (/750/.test(s)) return '750';
  if (/500/.test(s)) return '500';
  if (/300/.test(s)) return '300';
  if (/100/.test(s)) return '100';
  return 'other';
}

export async function renderCollection(root, ctx) {
  const user = ctx.state.user;
  root.innerHTML = `<div class="tc-page-loading"><span class="tc-spinner"></span>正在加载收藏室…</div>`;
  let gallery, mine = null, betaClaim = null;
  try {
    // 图鉴定义、Beta 币领取窗口与我的收藏并行请求，登录用户少等一轮接口
    const reqs = [api('/api/coins/gallery', { auth: false }), api('/api/coins/beta-claim', { auth: false })];
    if (user) reqs.push(api('/api/coins/mine'));
    const res = await Promise.all(reqs);
    gallery = res[0];
    betaClaim = res[1] || null;
    mine = user ? res[2] : null;
  } catch (e) {
    if (user && e && e.status === 401) {
      await ctx.refreshUser();
      renderCollection(root, ctx);
      return;
    }
    root.innerHTML = `<div class="tc-error-box tc-card"><div class="tc-empty-title">加载收藏室失败</div><div class="tc-empty-sub">${esc(e.message)}</div><button type="button" class="tc-btn tc-btn-ghost" id="colRetry">${icon('refresh')}重试</button></div>`;
    root.querySelector('#colRetry')?.addEventListener('click', () => renderCollection(root, ctx));
    return;
  }

  const defs = gallery.definitions || [];
  const guide = gallery.tierGuide || [];
  const pending = gallery.pendingChallenges || [];
  const awards = mine ? (mine.awards || []) : [];
  const betaAward = awards.find(a => a.tier === 'beta' || a.challengeType === 'BETA_TEST') || null;
  const tierCounts = { bronze: 0, silver: 0, gold: 0, diamond: 0 };
  for (const a of awards) if (tierCounts[a.tier] != null) tierCounts[a.tier]++;
  // 每枚获奖纪念币对应的赛事版本（决定 3D 模型主题与静态海报）；Beta 币固定黑红限定版
  const awardEditionById = new Map(awards.map(a => [a.awardId, (a.tier === 'beta' || a.challengeType === 'BETA_TEST') ? BETA_EDITION : resolveCoinEdition({
    tournamentName: a.tournamentName,
    discipline: a.discipline,
    year: a.awardedAt ? new Date(a.awardedAt).getFullYear() : 2027
  })]));

  const hero = `
    <section class="tc-collection-hero">
      <div style="max-width:660px">
        <div class="tc-eyebrow">COLLECTION · 永久荣誉资产</div>
        <h1 class="tc-page-title" style="margin-top:6px">荣誉收藏室</h1>
        <p class="tc-page-sub">纪念币记录你在「羽坛预言」单项预测中达到的成绩等级，是永久荣誉资产，与可消费羽球币完全分离：不可通过消费接口伪造，不随赛季回收。是否获得只由服务端结算与数据库唯一发放键决定。</p>
      </div>
      <div>
        ${user ? `<div class="tc-collection-stats">
            <span class="tc-chip">收藏 <b>${awards.length}</b> 枚</span>
            ${awards.some(a => a.tier === 'beta') ? `<span class="tc-chip">Beta <b>${awards.filter(a => a.tier === 'beta').length}</b></span>` : ''}
            ${['diamond', 'gold', 'silver', 'bronze'].map(t => `<span class="tc-chip">${tierLabel(t)} <b>${tierCounts[t]}</b></span>`).join('')}
          </div>
          <div class="tc-small tc-muted" style="margin-top:10px">${esc(user.username)} · 赛事中心与主站共享同一账号</div>`
          : `<button type="button" class="tc-btn tc-btn-primary tc-btn-lg" id="colLogin">${icon('user')}登录查看我的收藏</button>
             <div class="tc-small tc-muted" style="margin-top:10px">与主站同一账号，无需重复注册</div>`}
      </div>
    </section>`;

  const betaBanner = `<section class="tc-beta-banner" data-testid="beta-coin-banner">
      <img class="tc-beta-poster" src="./assets/coins/coin-generic-beta.svg" alt="Beta 测试纪念币（黑红模板）" loading="lazy" decoding="async">
      <div class="tc-beta-info">
        <div class="tc-beta-kicker">BETA TESTER EXCLUSIVE · 黑红限定</div>
        <h3>Beta 测试纪念币</h3>
        <p>${esc((betaClaim && betaClaim.description) || '2026-12-25 参与羽一把 Beta 测试的限定纪念币（黑红模板，每账号限一枚）')}</p>
        <div class="tc-beta-tags">
          <span class="tc-badge no-dot tier-beta">Beta 币</span>
          <span class="tc-badge tone-muted no-dot">每账号限 1 枚</span>
          ${betaClaim && betaClaim.deadlineLabel ? `<span class="tc-chip">领取截至 ${esc(betaClaim.deadlineLabel)}</span>` : ''}
        </div>
      </div>
      <div class="tc-beta-action">
        ${!user ? `<button type="button" class="tc-btn tc-btn-primary" id="betaLoginBtn">${icon('user')}登录后领取</button>`
          : betaAward ? `<span class="tc-beta-claimed">${icon('check')} 已领取 · 已入收藏柜</span><button type="button" class="tc-btn tc-btn-soft tc-btn-sm" id="betaViewBtn">${icon('coins')}查看 3D 纪念币</button>`
          : (betaClaim && betaClaim.open) ? `<button type="button" class="tc-btn tc-btn-primary" id="betaClaimBtn">${icon('spark')}领取 Beta 币</button>`
          : '<span class="tc-beta-claimed is-closed">领取已结束</span>'}
      </div>
    </section>`;

  let cabinet;
  if (!user) {
    cabinet = `<section class="tc-card tc-info-card" style="margin-bottom:24px">
      <div class="tc-row" style="gap:18px;align-items:center;flex-wrap:wrap">
        <div class="tc-row" style="gap:10px">
          ${['bronze', 'silver', 'gold', 'diamond'].map(t => `<img src="${coinPoster(t)}" alt="${tierLabel(t)}羽纪念币" loading="lazy" decoding="async" style="width:74px;height:74px;filter:drop-shadow(0 8px 14px rgba(0,0,0,.45))">`).join('')}
        </div>
        <div style="flex:1;min-width:220px">
          <div class="tc-empty-title" style="margin-bottom:4px">登录后查看你的收藏柜</div>
          <div class="tc-small tc-muted">每枚纪念币都会显示赛事、成绩、规则版本与获得依据；点击可查看 3D 硬币详情。</div>
        </div>
        <button type="button" class="tc-btn tc-btn-primary" id="colLogin2">${icon('user')}登录 / 注册</button>
      </div>
    </section>`;
  } else if (!awards.length) {
    cabinet = `<section class="tc-card" style="margin-bottom:24px">
      <div class="tc-empty">
        <img src="${coinPoster('bronze')}" alt="纪念币" loading="lazy" decoding="async" style="width:96px;height:96px;margin:0 auto 10px;opacity:.75">
        <div class="tc-empty-title">收藏柜还是空的</div>
        <div class="tc-empty-sub">参加「羽坛预言」并完成竞猜即可获得铜羽纪念币；阶段过关越多，银 / 金 / 钻石羽等级越高。赛事结束后由服务端自动结算发放。</div>
        <a class="tc-btn tc-btn-primary" href="#/pickem">${icon('pickem')}去羽坛预言</a>
      </div>
    </section>`;
  } else {
    cabinet = `<section style="margin-bottom:24px">
      <div class="tc-board-head" style="margin-bottom:12px">
        <h2 class="tc-section-title">${icon('coins')}我的收藏柜</h2>
        <span class="tc-small tc-muted">点击任意纪念币查看 3D 模型与获得依据</span>
      </div>
      <div class="tc-coin-grid">
        ${awards.map(a => `<button type="button" class="tc-coin-card" data-award-id="${esc(a.awardId)}" aria-label="查看 ${esc(a.name)} 详情">
          <img src="${coinPoster(a.tier, awardEditionById.get(a.awardId))}" alt="${esc(a.name)}" loading="lazy" decoding="async">
          <span class="tc-coin-name">${esc(a.name)}</span>
          <span class="tc-coin-event">${esc(a.tournamentName)}</span>
          <span class="tc-coin-meta">${tierBadge(a.tier, a.tier === 'beta' ? 'Beta 币' : a.tierLabel)}<span class="tc-mono">${a.tier === 'beta' ? 'Beta 测试限定' : `${esc(a.score)}/${esc(a.maxScore)} 分`}</span></span>
          <span class="tc-coin-meta">${esc(fmtDateTime(a.awardedAt, { year: true }).slice(0, 10))} 授予</span>
          <span class="tc-coin-view">${icon('coins')}查看详情</span>
        </button>`).join('')}
      </div>
    </section>`;
  }

  const guideByTier = new Map(guide.map(g => [g.tier, g]));
  // 等级图鉴使用通用示例币（GENERIC_EDITION），不展示也不透露任何真实赛事
  const guideCards = ['bronze', 'silver', 'gold', 'diamond'].map(tier => {
    const def = defs.find(d => d.tier === tier) || {};
    const g = guideByTier.get(tier) || {};
    return `<div class="tc-tier-card">
      <img src="${coinPoster(tier, GENERIC_EDITION)}" alt="${tierLabel(tier)}羽纪念币 通用图鉴示例" loading="lazy" decoding="async">
      <h4>${esc(def.name || tierLabel(tier) + '羽纪念币')}</h4>
      <span class="tc-tier-min">${esc(g.rule || (g.min != null ? '≥ ' + g.min + ' 分' : '—'))}</span>
      <p>${esc(g.rule ? '完成竞猜或通过阶段后由服务端结算发放的永久荣誉纪念币。' : (def.description || '单项羽坛预言预测成绩达到规则版本定义的等级门槛'))}</p>
      <button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" data-preview-tier="${esc(tier)}">${icon('spark')}3D 预览</button>
    </div>`;
  }).join('');

  const pendingCards = pending.map(p => `<div class="tc-tier-card is-pending">
      <div class="tc-badge tone-muted no-dot">${esc(p.label)}</div>
      <span class="tc-tier-min">${esc(p.status === 'PENDING_DECISION' ? '待负责人确认' : p.status)}</span>
      <p>${esc(p.note || '规则尚未启用')}</p>
    </div>`).join('');

  // 2027 赛季重点大赛（超级 1000 / 750 / 500，做到 3 月全英；挑战赛与国内赛事不制作）
  // 预告区只做信息展示：不渲染硬币缩略图、不绑定点击 / 3D 预览，仅保留一个静态图标
  const upcomingEditions = UPCOMING_EDITIONS_2027.map(id => COIN_EDITIONS[id]).filter(Boolean);
  const upcomingCards = upcomingEditions.map(ed => `<div class="tc-tier-card tc-upcoming-card is-static">
      <div class="tc-upcoming-icon" aria-hidden="true">${icon('coins')}</div>
      <div class="tc-row" style="gap:6px;justify-content:center;flex-wrap:wrap">
        <span class="tc-level-badge is-${levelClass(ed.tournamentLevel)}">${esc(ed.tournamentLevel || '')} · ${esc(ed.levelEn || '')}</span>
        ${ed.format === 'group_knockout' ? '<span class="tc-badge tone-info" style="height:20px">小组赛制</span>' : ''}
      </div>
      <h4>${esc(ed.nameCn || ed.top)} <span class="tc-dim" style="font-weight:600;font-size:12px">${esc(ed.top)} · ${esc(ed.year || '')}</span></h4>
      <span class="tc-tier-min">${esc(ed.startDate || '')} ~ ${esc(ed.endDate || '')}</span>
      <p>${esc(ed.city || ed.country || '')} · ${esc((COIN_ARTWORKS[ed.artwork] || {}).label || '赛事主题')}</p>
    </div>`).join('');

  root.innerHTML = `
    ${hero}
    ${betaBanner}
    ${cabinet}
    <section style="margin-bottom:24px">
      <div class="tc-board-head" style="margin-bottom:12px">
        <h2 class="tc-section-title">${icon('shield')}等级图鉴</h2>
        <span class="tc-small tc-muted">${esc(gallery.tierGuideNote || '示例门槛，以活动冻结规则为准')}</span>
      </div>
      <div class="tc-tier-guide">${guideCards}</div>
    </section>
    <section style="margin-bottom:24px" data-testid="upcoming-editions">
      <div class="tc-board-head" style="margin-bottom:12px">
        <h2 class="tc-section-title">${icon('coins')}2027 大赛纪念币（预告）</h2>
        <span class="tc-small tc-muted">超级 1000 / 750 / 500 重点赛事 · 先做到 3 月 · 挑战赛与国内赛事不制作</span>
      </div>
      <div class="tc-tier-guide" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">${upcomingCards}</div>
    </section>
    ${pending ? `<section style="margin-bottom:24px">
      <div class="tc-board-head" style="margin-bottom:12px">
        <h2 class="tc-section-title">${icon('info')}挑战币（待确认）</h2>
        <span class="tc-small tc-muted">黑红挑战币与单项成绩币是不同挑战，规则未确认前不启用、不发放</span>
      </div>
      <div class="tc-tier-guide" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">${pendingCards}</div>
    </section>` : ''}
    <div class="tc-small tc-dim">说明：3D 展示仅开放于等级图鉴的通用示例币，不代表资产真实性或奖励判定来源；赛事纪念币以静态海报展示，奖励结果以服务端结算记录与数据库发放记录为准。</div>
  `;

  const openLogin = () => ctx.openAuth();
  root.querySelector('#colLogin')?.addEventListener('click', openLogin);
  root.querySelector('#colLogin2')?.addEventListener('click', openLogin);
  root.querySelector('#betaLoginBtn')?.addEventListener('click', openLogin);
  root.querySelector('#betaClaimBtn')?.addEventListener('click', async (evt) => {
    const btn = evt.currentTarget;
    btn.disabled = true;
    try {
      await api('/api/coins/beta-claim', { method: 'POST' });
      toast('Beta 测试纪念币已领取，已放入你的收藏柜', 'ok');
      await renderCollection(root, ctx);
    } catch (err) {
      toast(err && err.message ? err.message : '领取失败，请稍后再试', 'error');
      btn.disabled = false;
    }
  });
  root.querySelector('#betaViewBtn')?.addEventListener('click', () => {
    if (betaAward) openCoinDetail({ tier: 'beta', award: betaAward, gallery, editionOverride: BETA_EDITION });
  });

  root.querySelectorAll('[data-award-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.awardId);
      const award = awards.find(a => a.awardId === id);
      if (award) openCoinDetail({ tier: award.tier, award, gallery, editionOverride: awardEditionById.get(id) });
    });
  });
  root.querySelectorAll('.tc-tier-guide [data-preview-tier]').forEach(btn => {
    btn.addEventListener('click', () => openCoinDetail({ tier: btn.dataset.previewTier, award: null, gallery, editionOverride: GENERIC_EDITION }));
  });
  // 深链：从个人空间展柜点击某枚纪念币 → 自动打开该枚详情（静态海报）
  const wantAwardId = Number(ctx.route && ctx.route.query ? ctx.route.query.get('award') : 0);
  if (wantAwardId) {
    const aw = awards.find(a => a.awardId === wantAwardId);
    if (aw) openCoinDetail({ tier: aw.tier, award: aw, gallery, editionOverride: awardEditionById.get(wantAwardId) });
  }
}

function openCoinDetail({ tier, award, gallery, editionOverride = null }) {
  const def = (gallery.definitions || []).find(d => d.tier === tier) || {};
  const guide = (gallery.tierGuide || []).find(g => g.tier === tier) || {};
  const isBetaTier = tier === 'beta' || (award && (award.tier === 'beta' || award.challengeType === 'BETA_TEST'));
  const name = award ? award.name : (isBetaTier ? 'Beta 测试纪念币' : (def.name || (tierLabel(tier) + '羽纪念币')));
  const thresholds = (gallery.tierGuide || []).map(t => `<span class="tc-threshold">${esc(t.label)} <b>${esc(t.rule || (t.min != null ? ('≥ ' + t.min) : '—'))}</b></span>`).join('');
  // 纪念币赛事版本：获奖按赛事名/项目解析；Beta 币固定黑红限定版；图鉴预览默认使用通用示例币（不绑定、不透露任何赛事）
  const edition = isBetaTier
    ? BETA_EDITION
    : (award
      ? resolveCoinEdition({
        tournamentName: award.tournamentName,
        discipline: award.discipline,
        year: award.awardedAt ? new Date(award.awardedAt).getFullYear() : 2026
      })
      : (editionOverride || GENERIC_EDITION));
  const isUpcoming = !award && !!editionOverride && editionOverride.id !== GENERIC_EDITION.id;
  const isGeneric = !award && edition.id === GENERIC_EDITION.id;
  // 获奖币（我的收藏柜）与图鉴示例币都可展示 3D 模型：通用币与各赛事币都有对应主题 GLB
  const allow3d = true;
  // 授予编号：同一场赛事内按首次提交预测的时间先后编号（后端 serial 已按此排序）
  const serial = award ? formatSerial(award.serial != null ? award.serial : award.awardId) : null;

  // 面向用户只展示「类型 / 活动 / 授予编号 / 领取时间」；Beta 币为测试限定，不显示分数
  const rows = award ? (isBetaTier ? [
    ['类型', 'Beta 测试限定纪念币（黑红模板）'],
    ['活动', '2026-12-25 羽一把 Beta 测试'],
    ['领取说明', '参与测试的账号可领取 1 枚，每账号限一枚'],
    ['领取时间', fmtDateTime(award.awardedAt)],
    ['授予编号', serial || '—']
  ] : [
    ['赛事', `${award.tournamentName}${award.discipline ? ' · ' + (award.discipline === 'MS' ? '男单' : award.discipline) : ''}`],
    ['成绩', `${award.score} / ${award.maxScore} 分${award.correctCount != null ? `（命中 ${award.correctCount} 题）` : ''}`],
    ['授予编号', serial ? `${serial}（按预测提交顺序）` : '—'],
    ['授予时间', fmtDateTime(award.awardedAt)]
  ]) : isUpcoming ? [
    ['类型', '2027 大赛纪念币预告（尚未开放奖励）'],
    ['赛事', `${edition.top}${edition.city ? ' · ' + edition.city : ''}`],
    ['赛事级别', `${edition.tournamentLevel || '—'}${edition.levelEn ? ' · ' + edition.levelEn : ''}`],
    ['当前等级', `${tierLabel(tier)}牌（可切换查看全部等级）`],
    ['赛期', `${edition.startDate || ''} ~ ${edition.endDate || ''}`],
    ['说明', '待该站签表发布并冻结规则版本后开放预测与发放']
  ] : [
    ['类型', '等级图鉴预览（通用示例币 · 不绑定任何赛事）'],
    ['纪念币条件', guide.rule || (guide.min != null ? `≥ ${guide.min} 分（32 签示例值）` : '以活动冻结规则为准')],
    ['计分方式', '各阶段命中题数 × 该阶段权重之和']
  ];
  const techRows = award ? (isBetaTier ? [
    ['纪念币版本', `${edition.top} · ${edition.bottom}（${COIN_ARTWORKS[edition.artwork]?.label || '通用浮雕底模'} · 黑红金属）`],
    ['领取条件', '2026-12-25 羽一把 Beta 测试参与限定 · 每账号限 1 枚'],
    ['发放键', award.awardKey || '—']
  ] : [
    ['纪念币版本', `${edition.top} · ${edition.bottom}`],
    ['规则版本', award.rulesetVersion],
    ['结算 run', '#' + award.settlementRunId],
    ['发放键', award.awardKey || '—']
  ]) : isGeneric ? [
    ['赛事版本', '通用荣誉图鉴版（不绑定赛事）'],
    ['正面铭文', `${edition.top} / ${edition.bottom}`],
    ['内圈主题', (COIN_ARTWORKS[edition.artwork] || {}).label || '通用主题']
  ] : [
    ['赛事版本', `${edition.top} · ${edition.bottom}`],
    ['内圈主题', (COIN_ARTWORKS[edition.artwork] || {}).label || '赛事主题']
  ];

  let viewer = null;
  let closed = false;
  let resetBound = false;

  openModal({
    className: 'is-coin',
    html: `
      <div class="tc-modal-head">
        <div>
          <div class="tc-modal-title">${esc(name)}</div>
          <div class="tc-modal-sub">${award ? esc(award.eventTitle || award.tournamentName) : (isUpcoming ? `2027 大赛纪念币 · ${edition.top}` : '荣誉纪念币 · 通用图鉴示例')}</div>
        </div>
        <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="tc-coin-modal-grid">
        <div class="tc-coin-stage-wrap">
          <div class="tc-coin-stage" id="coinStage">
            ${allow3d
              ? `<div class="tc-coin-stage-loading"><span class="tc-spinner"></span>正在加载 3D 硬币模型…</div>`
              : `<div class="tc-coin-stage-fallback"><img src="${coinPoster(tier, edition)}" alt="${esc(name)} 纪念币海报" decoding="async"><span>纪念币海报展示</span></div>`}
          </div>
          ${allow3d ? `<div class="tc-coin-controls">
            <span class="tc-coin-hint">${icon('move')}拖动旋转 · 滚轮缩放 · 可翻转查看正反面与齿边</span>
            <span class="tc-row" style="gap:6px">
              <button type="button" class="tc-btn tc-btn-sm tc-btn-soft" id="coinFlip" hidden>${icon('rotate')}翻转看背面</button>
              <button type="button" class="tc-btn tc-btn-sm tc-btn-ghost" id="coinReset" hidden>${icon('refresh')}重置视角</button>
            </span>
          </div>` : ''}
        </div>
        <div class="tc-coin-detail">
          ${!award ? `<div class="tc-coin-tiers" role="tablist" aria-label="切换纪念币等级">
            ${['bronze', 'silver', 'gold', 'diamond'].map(t => `<button type="button" class="tc-coin-tier-pill is-${t} ${t === tier ? 'is-active' : ''}" data-coin-tier="${t}" role="tab" aria-selected="${t === tier}">${tierLabel(t)}牌</button>`).join('')}
          </div>` : ''}
          <h3>${esc(name)}</h3>
          <div class="tc-coin-detail-sub">${tierBadge(tier, isBetaTier ? 'Beta 币' : tierLabel(tier) + '牌')} ${award ? `<span class="tc-tag" style="margin-left:6px">${isBetaTier ? 'Beta 测试限定' : '永久荣誉资产'}</span>` : `<span class="tc-tag" style="margin-left:6px">${isUpcoming ? '2027 预告' : '图鉴预览'}</span>`}</div>
          ${award && award.description ? `<p class="tc-small tc-muted" style="margin-bottom:10px">${esc(award.description)}</p>` : ''}
          <dl class="tc-kv">
            ${rows.map(([k, v]) => `<div class="tc-kv-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
          </dl>
          <details class="tc-coin-tech">
            <summary>技术明细（版本 / 规则 / 审计字段）</summary>
            <dl class="tc-kv">
              ${techRows.map(([k, v]) => `<div class="tc-kv-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
            </dl>
            <p class="tc-small tc-muted" style="margin-top:8px">${award
              ? (isBetaTier
                ? '该纪念币为 2026-12-25 羽一把 Beta 测试限定奖励（黑红模板），发放记录受唯一发放键保护，每账号限一枚，不会重复发放。'
                : `该纪念币由结算 run #${esc(award.settlementRunId)} 依据规则版本 ${esc(award.rulesetVersion)} 发放；单项预测成绩 ${esc(award.score)} / ${esc(award.maxScore)} 分。发放记录受唯一发放键保护，重复结算或修订不会重复发放。`)
              : isGeneric
                ? `通用图鉴示例币不绑定任何赛事、不参与发放；实际活动以发布时冻结的规则版本为准。`
                : `实际活动以发布时冻结的规则版本为准；图鉴仅作展览，不作为资产判定依据。`}</p>
          </details>
          <div class="tc-banner" style="margin-top:12px">${icon('info')}<div>${award
            ? (isBetaTier
              ? '获得依据：2026-12-25 羽一把 Beta 测试参与者限定纪念币（黑红模板），每账号限一枚。'
              : `获得依据：${esc(tierLabel(tier))}羽纪念币，由服务端结算发放；发放记录受唯一发放键保护，修订不会重复发放。`)
            : isUpcoming
              ? `预告：该站属于 2027 赛季 ${esc(edition.tournamentLevel || '')} 重点赛事，内圈主题与铭文已准备完毕；签表发布并冻结规则版本后开放预测与纪念币发放。`
              : `图鉴预览：使用通用荣誉示例币，${esc(tierLabel(tier))}羽条件为「${esc(guide.rule || '按活动冻结规则')}」。`}</div></div>
          <div style="margin-top:12px">
            <div class="tc-eyebrow" style="margin-bottom:6px">${isBetaTier ? 'Beta 测试限定 · 黑红模板' : '纪念币等级规则（CS 式阶段过关）'}</div>
            <div class="tc-threshold-row">${isBetaTier ? '<span class="tc-threshold">Beta 币 <b>2026-12-25 测试参与者限定</b></span><span class="tc-threshold">每账号 <b>限领 1 枚</b></span>' : thresholds}</div>
          </div>
        </div>
      </div>`,
    onMount(el) {
      const stageEl = el.querySelector('#coinStage');
      const resetBtn = el.querySelector('#coinReset');
      const flipBtn = el.querySelector('#coinFlip');
      const loadingEl = el.querySelector('.tc-coin-stage-loading');
      // 预告 / 图鉴预览：切换等级（openModal 会自动关闭旧弹窗并触发 onClose 释放旧 viewer）
      el.querySelectorAll('[data-coin-tier]').forEach(btn => {
        btn.addEventListener('click', () => {
          const nextTier = btn.dataset.coinTier;
          if (!nextTier || nextTier === tier) return;
          openCoinDetail({ tier: nextTier, award: null, gallery, editionOverride });
        });
      });
      // 3D 不可用或加载失败时回退静态海报
      if (!allow3d) return;

      const showFallback = (note) => {
        if (closed) return;
        stageEl.innerHTML = `<div class="tc-coin-stage-fallback"><img src="${coinPoster(tier, edition)}" alt="${esc(name)} 静态海报" decoding="async"><span>${esc(note)}</span></div>`;
      };

      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce) {
        showFallback('系统已开启“减少动效”，当前使用静态海报展示；硬币数据与获得依据仍完整可读。');
        return;
      }
      import('../components/coin3d.js').then(async (mod) => {
        if (closed) return;
        try {
          viewer = await mod.mountCoinViewer(stageEl, tier, { edition, serial });
          if (closed) { viewer.dispose(); viewer = null; return; }
          if (loadingEl && loadingEl.parentNode) loadingEl.remove();
          if (resetBtn && !resetBound) {
            resetBound = true;
            resetBtn.hidden = false;
            if (flipBtn) flipBtn.hidden = false;
            resetBtn.addEventListener('click', () => { if (viewer) viewer.reset(); });
            if (flipBtn) flipBtn.addEventListener('click', () => { if (viewer) viewer.flip(); });
          }
        } catch (e) {
          showFallback('当前环境无法启用 WebGL 3D，已切换为静态海报展示（数据仍完整可读）。');
        }
      }).catch(() => {
        showFallback('3D 资源加载失败，已切换为静态海报展示。');
      });
    },
    onClose() {
      closed = true;
      if (viewer) { viewer.dispose(); viewer = null; }
    }
  });
}
