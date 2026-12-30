// 羽坛预言 · 简洁文字教程（首次引导 / 规则速查，不废话）
import { openModal } from '../services/ui.js';
import { icon } from './icons.js';

export const PICKEM_GUIDE_STEPS = [
  { no: '01', title: '选一场活动', short: '进入开放中的赛事', desc: '在「羽坛预言」选择开放中的赛事；第一次玩可以先进新手练习场。' },
  { no: '02', title: '一次性填完整张签表', short: '填完点保存全部修改', desc: '小组赛制：先每组选 1 名出线者（共 16 题），再按你的选择逐轮点选 16 强起的淘汰赛胜者（胜者自动晋级下一轮）；团体赛：小组赛只选 12 支出线国家/地区，淘汰赛逐项点选五场三胜，3-0 后剩余单项自动不用填。填完整张签表后点「保存全部修改」；传统签表直接逐轮点选即可。' },
  { no: '03', title: '等结算领纪念币', short: '阶段过关拿更高等级', desc: '截止后自动锁定；赛果确认后，完成竞猜即得铜羽。每个阶段猜对一半即过关（小组赛 16 题对 8 题、16 强 8 题对 4 题、8 强/4 强/决赛 7 题对 4 题），过 1/2/3 个阶段依次得银/金/钻石羽。' }
];

export const PICKEM_GUIDE_FACTS = [
  { k: '赛制', v: '支持传统单败淘汰、2027 小组赛制（48 人 · 16 组 × 3 人）与团体赛制（24 队 · 3 组 × 8 · 联赛 + 淘汰赛）三套签表。' },
  { k: '计分', v: '排行榜按 命中题数 × 阶段权重 排名；纪念币不看加权分，每个阶段猜对一半即过关（小组赛 16 题对 8 题）。' },
  { k: '截止', v: '每阶段独立截止，以服务端时间为准，截止后只读。' },
  { k: '修改', v: '截止前可反复修改并重新保存，服务端保留修订记录。' },
  { k: '纪念币', v: '完成竞猜得铜羽；过 1 阶段银羽、过 2 阶段金羽、3 阶段全过钻石羽，永久陈列在收藏室。' }
];

export function openPickemTutorial() {
  openModal({
    className: 'tc-guide-modal',
    html: `
      <div class="tc-modal-head">
        <div>
          <div class="tc-modal-title">3 步上手羽坛预言</div>
          <div class="tc-modal-sub">看这一页就够了，不用记规则。</div>
        </div>
        <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
      </div>
      <ol class="tc-guide-steps">
        ${PICKEM_GUIDE_STEPS.map(s => `<li>
          <span class="tc-guide-no">${s.no}</span>
          <div><b>${s.title}</b><p>${s.desc}</p></div>
        </li>`).join('')}
      </ol>
      <dl class="tc-guide-facts">
        ${PICKEM_GUIDE_FACTS.map(f => `<div><dt>${f.k}</dt><dd>${f.v}</dd></div>`).join('')}
      </dl>
      <div class="tc-modal-actions">
        <button type="button" class="tc-btn tc-btn-primary tc-btn-block" data-modal-close>知道了</button>
      </div>`
  });
}
