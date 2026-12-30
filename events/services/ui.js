// 羽一把 · 赛事中心前端 UI 辅助：转义、时间格式、状态徽章、Toast、弹窗
import { icon } from '../components/icons.js';
import { posterAssetFor } from '../components/coin-designs.js';

export function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ---------- 时间（统一按北京时间展示） ----------
function shParts(d) {
  const fmt = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  });
  const m = {};
  for (const p of fmt.formatToParts(d)) m[p.type] = p.value;
  if (m.hour === '24') m.hour = '00';
  return m;
}

export function fmtDateTime(iso, { year = true } = {}) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = shParts(d);
  return (year ? p.year + '-' : '') + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute;
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00+08:00' : iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = shParts(d);
  return p.year + '-' + p.month + '-' + p.day;
}

export function fmtDateRange(start, end) {
  if (!start && !end) return '日期待定';
  if (!end) return fmtDate(start);
  const a = fmtDate(start), b = fmtDate(end);
  if (a.slice(0, 4) === b.slice(0, 4)) return a + ' – ' + b.slice(5);
  return a + ' – ' + b;
}

export function timeAgo(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diff = Date.now() - d.getTime();
  if (diff < 0) return fmtDateTime(iso);
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return min + ' 分钟前';
  const h = Math.floor(min / 60);
  if (h < 24) return h + ' 小时前';
  const days = Math.floor(h / 24);
  if (days < 7) return days + ' 天前';
  return fmtDateTime(iso, { year: true });
}

export function countdown(iso, nowMs = Date.now()) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const diff = t - nowMs;
  if (diff <= 0) return '已截止';
  const totalMin = Math.floor(diff / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return '还有 ' + days + ' 天 ' + hours + ' 小时';
  if (hours > 0) return '还有 ' + hours + ' 小时 ' + mins + ' 分';
  return '还有 ' + Math.max(mins, 1) + ' 分钟';
}

export function shortHash(h) {
  if (!h) return '—';
  return String(h).slice(0, 12);
}

// ---------- 文案与徽章 ----------
export const TIER_LABELS = { bronze: '铜', silver: '银', gold: '金', diamond: '钻石', beta: 'Beta' };

export function tierLabel(tier) {
  return tier ? (TIER_LABELS[tier] || tier) : '无等级';
}

export function coinPoster(tier, editionOrId) {
  return './assets/coins/' + posterAssetFor(editionOrId || null, tier || 'bronze');
}

export function sourceLabel(provider) {
  return ({ mock: '模拟数据源（演示）', badmintoncn: '中羽在线（badmintoncn）', bwf: 'BWF 世界羽联' })[provider] || provider || '未知来源';
}

export function tournamentBadge(status, label) {
  const tone = { IN_PROGRESS: 'tone-brand', SCHEDULED: 'tone-info', COMPLETED: 'tone-muted', CANCELLED: 'tone-muted' }[status] || 'tone-muted';
  return `<span class="tc-badge ${tone}">${esc(label || status)}</span>`;
}

export function dataBadge(status, label) {
  const tone = { demo: 'tone-warn', provisional: 'tone-info', verified: 'tone-ok' }[status] || 'tone-muted';
  return `<span class="tc-badge ${tone}">${esc(label || status)}</span>`;
}

export function pickemBadge(status, label) {
  const tone = { OPEN: 'tone-ok', READY: 'tone-info', LOCKED: 'tone-warn', SETTLING: 'tone-warn', SETTLED: 'tone-muted', SUSPENDED: 'tone-brand', CANCELLED: 'tone-muted' }[status] || 'tone-muted';
  return `<span class="tc-badge ${tone}">${esc(label || status)}</span>`;
}

export function matchBadge(status, label) {
  const tone = { FINAL: 'tone-ok', REVISED: 'tone-info', RESULT_PENDING: 'tone-warn', LIVE: 'tone-brand', VOID: 'tone-muted', BYE: 'tone-muted', SCHEDULED: 'tone-muted' }[status] || 'tone-muted';
  return `<span class="tc-badge ${tone}">${esc(label || status)}</span>`;
}

export function tierBadge(tier, label) {
  if (!tier) return `<span class="tc-badge tone-muted no-dot">无等级</span>`;
  return `<span class="tc-badge no-dot tier-${esc(tier)}">${esc(label || tierLabel(tier))}</span>`;
}

// ---------- Toast ----------
let toastTimer = null;
export function toast(message, type = 'info') {
  const el = document.getElementById('tcToast');
  if (!el) return;
  el.textContent = message;
  el.className = 'tc-toast is-show' + (type === 'error' ? ' is-error' : type === 'ok' ? ' is-ok' : '');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove('is-show'); }, 3000);
}

// ---------- 弹窗 ----------
let currentModal = null;

export function openModal({ html, className = '', onMount, onClose, dismissible = true }) {
  if (currentModal) closeModal();
  const root = document.getElementById('tcModalRoot');
  if (!root) return null;
  root.innerHTML = `<div class="tc-modal ${className}" role="dialog" aria-modal="true">${html}</div>`;
  root.hidden = false;
  document.body.style.overflow = 'hidden';

  const onKey = (e) => { if (e.key === 'Escape' && dismissible) closeModal(); };
  const onClick = (e) => {
    if (e.target === root && dismissible) closeModal();
    const closer = e.target.closest && e.target.closest('[data-modal-close]');
    if (closer) closeModal();
  };
  document.addEventListener('keydown', onKey);
  root.addEventListener('click', onClick);

  const modal = {
    el: root.firstElementChild, root, dismissible,
    onClose: typeof onClose === 'function' ? onClose : null,
    close() { closeModal(); },
    setDismissible(v) { this.dismissible = !!v; }
  };
  currentModal = { modal, root, onKey, onClick, onClose: modal.onClose, get dismissible() { return modal.dismissible; } };
  if (typeof onMount === 'function') {
    try { onMount(modal.el, modal); } catch (e) { console.error('[modal] onMount error', e); }
  }
  return modal;
}

export function closeModal() {
  const c = currentModal;
  if (!c) return;
  currentModal = null;
  document.removeEventListener('keydown', c.onKey);
  c.root.removeEventListener('click', c.onClick);
  c.root.hidden = true;
  c.root.innerHTML = '';
  document.body.style.overflow = '';
  if (c.onClose) {
    try { c.onClose(); } catch (e) { console.error('[modal] onClose error', e); }
  }
}

// 管理员操作原因弹窗：返回 reason 字符串，取消返回 null
export function reasonDialog({ title, sub = '', confirmText = '确认执行', reasonLabel = '操作原因', placeholder = '请填写本次操作原因（必填，将写入审计日志）', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      closeModal();
      resolve(value);
    };
    openModal({
      html: `
        <div class="tc-modal-head">
          <div><div class="tc-modal-title">${esc(title)}</div>${sub ? `<div class="tc-modal-sub">${esc(sub)}</div>` : ''}</div>
          <button type="button" class="tc-modal-x" data-modal-close aria-label="关闭">${icon('x')}</button>
        </div>
        <form id="tcReasonForm" autocomplete="off">
          <div class="tc-field">
            <label for="tcReasonInput">${esc(reasonLabel)}</label>
            <textarea class="tc-textarea" id="tcReasonInput" maxlength="500" placeholder="${esc(placeholder)}" required></textarea>
          </div>
          <div class="tc-form-err" id="tcReasonErr"></div>
          <div class="tc-modal-actions">
            <button type="button" class="tc-btn tc-btn-ghost" data-modal-close>取消</button>
            <button type="submit" class="tc-btn ${danger ? 'tc-btn-danger' : 'tc-btn-primary'}">${esc(confirmText)}</button>
          </div>
        </form>`,
      onMount(el) {
        const form = el.querySelector('#tcReasonForm');
        const input = el.querySelector('#tcReasonInput');
        const err = el.querySelector('#tcReasonErr');
        setTimeout(() => input.focus(), 30);
        form.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const v = input.value.trim();
          if (!v) { err.textContent = '请填写操作原因'; input.focus(); return; }
          finish(v);
        });
      },
      onClose() {
        if (!settled) { settled = true; resolve(null); }
      }
    });
  });
}

// 通用错误展示
export function errorBox(message, { retryLabel = '重试', onRetryId = 'tcRetry' } = {}) {
  return `<div class="tc-card tc-error-box">
    <div class="tc-empty-title">${esc(message || '加载失败')}</div>
    <div class="tc-empty-sub">请稍后重试；若问题持续存在，请确认本地服务或网络连接正常。</div>
    <button type="button" class="tc-btn tc-btn-ghost" id="${onRetryId}">${icon('refresh')}${esc(retryLabel)}</button>
  </div>`;
}

export function emptyBox(title, sub = '', actionHtml = '') {
  return `<div class="tc-empty"><div class="tc-empty-title">${esc(title)}</div>${sub ? `<div class="tc-empty-sub">${esc(sub)}</div>` : ''}${actionHtml}</div>`;
}
