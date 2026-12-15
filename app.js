/* 元件库存 · 页面逻辑（原生 JS，只读展示 data/parts.json） */
(() => {
  'use strict';

  const DATA_URL = './data/parts.json';
  const ALL = '__all__';
  const LOW_STOCK_THRESHOLD = 10;
  const SORT_DEFAULTS = { name: 'asc', qty: 'asc', price: 'asc', date: 'desc' };
  const NAME_COLLATOR = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });

  const COMPARATORS = {
    name: (a, b) => NAME_COLLATOR.compare(a.name, b.name),
    qty: (a, b) => a.remaining - b.remaining,
    price: (a, b) => a.unit_price - b.unit_price,
    date: (a, b) => a.order_date.localeCompare(b.order_date),
  };

  const state = {
    parts: [],
    updatedAt: '',
    loading: true,
    error: '',
    query: '',
    category: ALL,
    pkg: ALL,
    sort: 'name',
    dir: SORT_DEFAULTS.name,
    expanded: new Set(),
  };

  const els = {};
  let toastTimer = 0;

  // ---------- 图标与模板 ----------

  const ICON = {
    chevron:
      '<svg class="chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    copy:
      '<svg class="icon icon-copy" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false"><rect x="5.5" y="5.5" width="8" height="8" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 5.5V4.3c0-1-.8-1.8-1.8-1.8H4.3c-1 0-1.8.8-1.8 1.8v4.4c0 1 .8 1.8 1.8 1.8h1.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    check:
      '<svg class="icon icon-check" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false"><path d="m3 8.5 3.5 3.5L13 4.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    empty:
      '<svg class="state-icon" viewBox="0 0 48 48" width="40" height="40" aria-hidden="true" focusable="false"><circle cx="21" cy="21" r="12" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="m30 30 9 9" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/><path d="M17 21h8" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
    error:
      '<svg class="state-icon" viewBox="0 0 48 48" width="40" height="40" aria-hidden="true" focusable="false"><path d="M24 6 44 41H4L24 6Z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/><path d="M24 19v11" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/><circle cx="24" cy="35" r="1.8" fill="currentColor"/></svg>',
  };

  // ---------- 通用工具 ----------

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);

  const text = (value) => (value == null ? '' : String(value).trim());

  const num = (value) => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
  };

  const sum = (list, getter) => list.reduce((acc, item) => acc + getter(item), 0);

  const domSafeId = (value) => String(value).replace(/[^A-Za-z0-9_-]/g, '_');

  function formatCount(value) {
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
  }

  // 单价：保留 2~5 位小数，去掉末尾多余的 0
  function formatUnitPrice(value) {
    const fixed = value.toFixed(5).replace(/(\.\d{2}\d*?)0+$/, '$1');
    return `¥${fixed}`;
  }

  function formatMoney(value) {
    return `¥${value.toFixed(2)}`;
  }

  function normalizeParts(rawParts) {
    const seenIds = new Set();

    return rawParts
      .filter((item) => item && typeof item === 'object')
      .map((raw, index) => {
        let id = text(raw.id) || `part-${index + 1}`;
        if (seenIds.has(id)) id = `${id}-${index + 1}`;
        seenIds.add(id);

        const qty = num(raw.qty);
        const used = num(raw.used);
        const part = {
          id,
          lcsc: text(raw.lcsc),
          brand: text(raw.brand),
          mpn: text(raw.mpn),
          package: text(raw.package) || '未标注',
          name: text(raw.name) || '未命名元件',
          category: text(raw.category) || '未分类',
          qty,
          used,
          remaining: qty - used,
          unit_price: num(raw.unit_price),
          paid_unit: num(raw.paid_unit),
          paid_total: num(raw.paid_total),
          location: text(raw.location),
          order_no: text(raw.order_no),
          order_date: text(raw.order_date),
          notes: text(raw.notes),
        };
        // 搜索只匹配：名称 / MPN / LCSC / 封装 / 品牌 / 备注
        part.searchText = [part.name, part.mpn, part.lcsc, part.package, part.brand, part.notes]
          .join('\n')
          .toLowerCase();
        return part;
      });
  }

  // ---------- DOM 引用 ----------

  function cacheEls() {
    els.updatedAt = document.getElementById('updated-at');
    els.kinds = document.getElementById('stat-kinds');
    els.kindsSub = document.getElementById('stat-kinds-sub');
    els.qty = document.getElementById('stat-qty');
    els.qtySub = document.getElementById('stat-qty-sub');
    els.used = document.getElementById('stat-used');
    els.usedSub = document.getElementById('stat-used-sub');
    els.cost = document.getElementById('stat-cost');
    els.controls = document.getElementById('controls');
    els.search = document.getElementById('search');
    els.clearSearch = document.getElementById('clear-search');
    els.chips = document.getElementById('category-chips');
    els.pkgFilter = document.getElementById('package-filter');
    els.sortField = document.getElementById('sort-field');
    els.sortDir = document.getElementById('sort-dir');
    els.resultCount = document.getElementById('result-count');
    els.resetFilters = document.getElementById('reset-filters');
    els.content = document.getElementById('content');
    els.toast = document.getElementById('toast');
  }

  // ---------- 数据加载 ----------

  async function loadData() {
    state.loading = true;
    state.error = '';
    state.expanded.clear();
    els.controls.hidden = true;
    resetSummary();
    renderContent();

    try {
      const response = await fetch(DATA_URL, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const data = await response.json();
      if (!data || !Array.isArray(data.parts)) throw new Error('数据格式不正确');

      state.parts = normalizeParts(data.parts);
      state.updatedAt = text(data.updated_at);
      state.query = '';
      state.category = ALL;
      state.pkg = ALL;
      state.loading = false;
      state.error = '';

      els.search.value = '';
      updateClearButton();
      renderSummary();
      renderCategoryChips();
      renderPackageOptions();
      els.controls.hidden = false;
      renderList();
    } catch (err) {
      state.loading = false;
      state.parts = [];
      state.error = err && err.message ? err.message : '未知错误';
      renderContent();
    }
  }

  // ---------- 顶部汇总 ----------

  function resetSummary() {
    els.updatedAt.textContent = '—';
    els.updatedAt.removeAttribute('datetime');
    [els.kinds, els.kindsSub, els.qty, els.qtySub, els.used, els.usedSub, els.cost].forEach((el) => {
      el.textContent = '—';
    });
  }

  function renderSummary() {
    const parts = state.parts;
    const totalQty = sum(parts, (p) => p.qty);
    const usedQty = sum(parts, (p) => p.used);
    const remainingQty = totalQty - usedQty;
    const totalCost = sum(parts, (p) => p.paid_total);
    const orderCount = new Set(parts.map((p) => p.order_no).filter(Boolean)).size;
    const usedPct = totalQty > 0 ? Number(((usedQty / totalQty) * 100).toFixed(1)) : 0;

    els.kinds.textContent = formatCount(parts.length);
    els.kindsSub.textContent = orderCount > 0 ? `来自 ${orderCount} 个订单` : '暂无订单信息';
    els.qty.textContent = formatCount(totalQty);
    els.qtySub.textContent = `剩余 ${formatCount(remainingQty)} 个`;
    els.used.textContent = formatCount(usedQty);
    els.usedSub.textContent = `占总数量 ${usedPct}%`;
    els.cost.textContent = formatMoney(totalCost);

    if (state.updatedAt) {
      els.updatedAt.textContent = state.updatedAt;
      els.updatedAt.setAttribute('datetime', state.updatedAt);
    } else {
      els.updatedAt.textContent = '未标注';
      els.updatedAt.removeAttribute('datetime');
    }
  }

  // ---------- 筛选控件 ----------

  function renderCategoryChips() {
    const counts = new Map();
    for (const part of state.parts) {
      counts.set(part.category, (counts.get(part.category) || 0) + 1);
    }
    const categories = [...counts.entries()].sort(
      (a, b) => b[1] - a[1] || NAME_COLLATOR.compare(a[0], b[0])
    );

    if (state.category !== ALL && !counts.has(state.category)) state.category = ALL;

    const chip = (value, label, count) => `
      <button type="button" class="chip" data-category="${esc(value)}" aria-pressed="${state.category === value}">
        ${esc(label)}<span class="chip-count">${count}</span>
      </button>`;

    els.chips.innerHTML = [
      chip(ALL, '全部', state.parts.length),
      ...categories.map(([name, count]) => chip(name, name, count)),
    ].join('');
  }

  function renderPackageOptions() {
    const counts = new Map();
    for (const part of state.parts) {
      counts.set(part.package, (counts.get(part.package) || 0) + 1);
    }
    const packages = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || NAME_COLLATOR.compare(a[0], b[0]))
      .map(([name]) => name);

    if (state.pkg !== ALL && !counts.has(state.pkg)) state.pkg = ALL;

    els.pkgFilter.innerHTML = [
      `<option value="${ALL}">全部封装（${state.parts.length}）</option>`,
      ...packages.map(
        (name) => `<option value="${esc(name)}">${esc(name)}（${counts.get(name)}）</option>`
      ),
    ].join('');
    els.pkgFilter.value = state.pkg;
  }

  function updateDirButton() {
    const asc = state.dir === 'asc';
    els.sortDir.textContent = asc ? '↑ 升序' : '↓ 降序';
    els.sortDir.setAttribute('aria-label', asc ? '当前升序，点击切换为降序' : '当前降序，点击切换为升序');
    els.sortDir.title = asc ? '切换为降序' : '切换为升序';
  }

  function updateClearButton() {
    els.clearSearch.hidden = els.search.value.length === 0;
  }

  function setCategory(category) {
    state.category = category;
    for (const chip of els.chips.querySelectorAll('.chip')) {
      chip.setAttribute('aria-pressed', String(chip.dataset.category === category));
    }
    renderList();
  }

  function resetFilters() {
    state.query = '';
    state.category = ALL;
    state.pkg = ALL;
    els.search.value = '';
    els.pkgFilter.value = ALL;
    updateClearButton();
    for (const chip of els.chips.querySelectorAll('.chip')) {
      chip.setAttribute('aria-pressed', String(chip.dataset.category === ALL));
    }
    renderList();
  }

  // ---------- 筛选与排序 ----------

  function hasActiveFilters() {
    return state.query.trim() !== '' || state.category !== ALL || state.pkg !== ALL;
  }

  function getVisibleParts() {
    const terms = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);

    const visible = state.parts.filter((part) => {
      if (state.category !== ALL && part.category !== state.category) return false;
      if (state.pkg !== ALL && part.package !== state.pkg) return false;
      return terms.every((term) => part.searchText.includes(term));
    });

    const compare = COMPARATORS[state.sort] || COMPARATORS.name;
    const tieBreak = (a, b) => NAME_COLLATOR.compare(a.name, b.name) || NAME_COLLATOR.compare(a.id, b.id);
    const direction = state.dir === 'asc' ? 1 : -1;
    visible.sort((a, b) => direction * (compare(a, b) || tieBreak(a, b)));
    return visible;
  }

  // ---------- 列表渲染 ----------

  function updateResultBar(visible) {
    const total = state.parts.length;
    const remaining = sum(visible, (p) => p.remaining);

    if (state.loading || state.error) {
      els.resultCount.textContent = '';
    } else if (hasActiveFilters()) {
      els.resultCount.textContent = `筛选出 ${visible.length} / ${total} 种元件 · 剩余 ${formatCount(remaining)} 个`;
    } else {
      els.resultCount.textContent = `共 ${total} 种元件 · 剩余 ${formatCount(remaining)} 个`;
    }
    els.resetFilters.hidden = !hasActiveFilters();
  }

  function renderContent() {
    if (state.loading) {
      els.content.innerHTML = loadingTemplate();
      return;
    }
    if (state.error) {
      els.content.innerHTML = errorTemplate(state.error);
      return;
    }
    renderList();
  }

  function renderList() {
    const visible = getVisibleParts();
    updateResultBar(visible);

    if (state.parts.length === 0) {
      els.content.innerHTML = noDataTemplate();
      return;
    }
    if (visible.length === 0) {
      els.content.innerHTML = noMatchTemplate();
      return;
    }
    els.content.innerHTML = tableTemplate(visible);
  }

  function loadingTemplate() {
    return `<div class="state state--loading" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <p class="state-title">正在加载库存数据…</p>
    </div>`;
  }

  function errorTemplate(detail) {
    return `<div class="state state--error" role="alert">
      ${ICON.error}
      <p class="state-title">库存数据加载失败</p>
      <p class="state-hint">请确认 <code>data/parts.json</code> 存在且可访问（${esc(detail)}）。请通过本地服务器或 Vercel 打开页面，直接双击 HTML 文件会被浏览器拦截。</p>
      <button type="button" class="btn-primary" data-action="retry">重新加载</button>
    </div>`;
  }

  function noDataTemplate() {
    return `<div class="state state--empty" role="status">
      ${ICON.empty}
      <p class="state-title">暂无库存数据</p>
      <p class="state-hint"><code>data/parts.json</code> 中的 <code>parts</code> 为空，添加元件后刷新页面即可。</p>
    </div>`;
  }

  function noMatchTemplate() {
    return `<div class="state state--empty" role="status">
      ${ICON.empty}
      <p class="state-title">没有匹配的元件</p>
      <p class="state-hint">试试更换关键词，或清空分类、封装筛选。</p>
      <button type="button" class="btn-primary" data-action="reset">清空筛选</button>
    </div>`;
  }

  function detailItem(label, value, options = {}) {
    const { mono = false, fallback = '—', mutedOnEmpty = true, full = false, extraClass = '' } = options;
    const isEmpty = value === '' || value == null;
    const display = isEmpty ? fallback : String(value);
    const classes = [mono ? 'mono' : '', isEmpty && mutedOnEmpty ? 'muted' : '', extraClass]
      .filter(Boolean)
      .join(' ');

    return `<div class="detail-item${full ? ' detail-item--full' : ''}">
      <dt>${esc(label)}</dt>
      <dd${classes ? ` class="${esc(classes)}"` : ''}>${esc(display)}</dd>
    </div>`;
  }

  function partRowsTemplate(part) {
    const isOpen = state.expanded.has(part.id);
    const isLow = part.remaining < LOW_STOCK_THRESHOLD;
    const detailId = `detail-${domSafeId(part.id)}`;

    const lcscHtml = part.lcsc
      ? `<span class="lcsc-code">${esc(part.lcsc)}</span>
         <button type="button" class="copy-btn" data-action="copy" data-copy="${esc(part.lcsc)}" aria-label="复制 LCSC 编号 ${esc(part.lcsc)}" title="复制 LCSC 编号">${ICON.copy}${ICON.check}</button>`
      : '<span class="lcsc-code muted">—</span>';

    const locationHtml = part.location
      ? `<span class="loc-chip">${esc(part.location)}</span>`
      : '<span class="loc-empty">未分配</span>';

    const qtyHtml = `<span class="qty-group"><span class="qty-value${isLow ? ' is-low' : ''}">${esc(formatCount(part.remaining))}</span>${isLow ? '<span class="badge-low">低库存</span>' : ''}</span>`;

    const detailHtml = [
      detailItem('品牌', part.brand),
      detailItem('MPN', part.mpn, { mono: true }),
      detailItem('分类', part.category),
      detailItem('位置', part.location, { fallback: '未分配' }),
      detailItem('订单号', part.order_no, { mono: true }),
      detailItem('订单日期', part.order_date, { mono: true }),
      detailItem('总数', formatCount(part.qty), { mono: true }),
      detailItem('已用', formatCount(part.used), { mono: true }),
      detailItem('剩余', formatCount(part.remaining), { mono: true, extraClass: isLow ? 'is-low' : '' }),
      detailItem('目录单价', formatUnitPrice(part.unit_price), { mono: true }),
      detailItem('实付单价', formatUnitPrice(part.paid_unit), { mono: true }),
      detailItem('实付小计', formatMoney(part.paid_total), { mono: true }),
      detailItem('备注', part.notes, { fallback: '无备注', extraClass: 'detail-notes', full: true }),
    ].join('');

    return `<tr class="part-row" data-id="${esc(part.id)}" tabindex="0" aria-expanded="${isOpen}" aria-controls="${esc(detailId)}">
      <td data-label="LCSC 编号" class="cell-lcsc">
        <span class="lcsc-group">${ICON.chevron}${lcscHtml}</span>
      </td>
      <td data-label="名称" class="cell-name"><span class="name-text">${esc(part.name)}</span></td>
      <td data-label="封装" class="cell-pkg"><span class="pkg">${esc(part.package)}</span></td>
      <td data-label="数量（剩余）" class="num cell-qty">${qtyHtml}</td>
      <td data-label="位置" class="cell-loc">${locationHtml}</td>
      <td data-label="单价" class="num cell-price"><span class="mono">${esc(formatUnitPrice(part.unit_price))}</span></td>
      <td data-label="订单日期" class="cell-date"><span class="mono">${esc(part.order_date || '—')}</span></td>
    </tr>
    <tr class="detail-row" id="${esc(detailId)}" data-id="${esc(part.id)}"${isOpen ? '' : ' hidden'}>
      <td colspan="7">
        <div class="detail-card">
          <dl class="detail-grid">${detailHtml}</dl>
        </div>
      </td>
    </tr>`;
  }

  function tableTemplate(parts) {
    return `<div class="table-wrap">
      <table class="parts-table">
        <caption class="sr-only">元件库存列表</caption>
        <colgroup>
          <col class="col-lcsc">
          <col class="col-name">
          <col class="col-pkg">
          <col class="col-qty">
          <col class="col-loc">
          <col class="col-price">
          <col class="col-date">
        </colgroup>
        <thead>
          <tr>
            <th scope="col">LCSC 编号</th>
            <th scope="col">名称</th>
            <th scope="col">封装</th>
            <th scope="col" class="num">数量（剩余）</th>
            <th scope="col">位置</th>
            <th scope="col" class="num">单价</th>
            <th scope="col">订单日期</th>
          </tr>
        </thead>
        <tbody>${parts.map(partRowsTemplate).join('')}</tbody>
      </table>
    </div>`;
  }

  // ---------- 展开 / 收起 ----------

  function toggleRow(row) {
    const id = row.dataset.id;
    const detail = document.getElementById(row.getAttribute('aria-controls') || '');
    const willOpen = row.getAttribute('aria-expanded') !== 'true';

    row.setAttribute('aria-expanded', String(willOpen));
    if (detail) detail.hidden = !willOpen;
    if (willOpen) state.expanded.add(id);
    else state.expanded.delete(id);
  }

  // ---------- 复制 LCSC 编号 ----------

  async function copyText(value) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(value);
        return true;
      } catch (_) {
        // 权限被拒时回退到 execCommand
      }
    }

    let helper = null;
    try {
      helper = document.createElement('textarea');
      helper.value = value;
      helper.setAttribute('readonly', '');
      helper.setAttribute('aria-hidden', 'true');
      helper.style.position = 'fixed';
      helper.style.top = '0';
      helper.style.left = '-9999px';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.focus();
      helper.select();
      helper.setSelectionRange(0, helper.value.length);
      return document.execCommand('copy');
    } catch (_) {
      return false;
    } finally {
      if (helper && helper.parentNode) helper.parentNode.removeChild(helper);
    }
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => els.toast.classList.remove('is-visible'), 1800);
  }

  async function handleCopy(button) {
    const code = button.dataset.copy || '';
    if (!code) return;

    const ok = await copyText(code);
    if (!ok) {
      showToast('复制失败，请长按编号手动复制');
      return;
    }

    showToast(`已复制 ${code}`);
    button.classList.add('is-copied');
    button.setAttribute('aria-label', `已复制 LCSC 编号 ${code}`);
    clearTimeout(button._resetTimer);
    button._resetTimer = window.setTimeout(() => {
      button.classList.remove('is-copied');
      button.setAttribute('aria-label', `复制 LCSC 编号 ${code}`);
    }, 1600);
  }

  // ---------- 事件 ----------

  function onContentClick(event) {
    const target = event.target && event.target.closest ? event.target : null;
    if (!target) return;

    const actionEl = target.closest('[data-action]');
    if (actionEl && els.content.contains(actionEl)) {
      const action = actionEl.dataset.action;
      if (action === 'copy') {
        event.preventDefault();
        handleCopy(actionEl);
        return;
      }
      if (action === 'retry') {
        loadData();
        return;
      }
      if (action === 'reset') {
        resetFilters();
        return;
      }
    }

    const row = target.closest('tr.part-row');
    if (row && els.content.contains(row)) toggleRow(row);
  }

  function onContentKeydown(event) {
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;

    const row = event.target && event.target.closest ? event.target.closest('tr.part-row') : null;
    // 只响应行本身；行内按钮的键盘事件交给按钮自己处理
    if (!row || event.target !== row) return;

    event.preventDefault();
    toggleRow(row);
  }

  function bindEvents() {
    els.search.addEventListener('input', () => {
      state.query = els.search.value;
      updateClearButton();
      renderList();
    });

    els.clearSearch.addEventListener('click', () => {
      els.search.value = '';
      state.query = '';
      updateClearButton();
      renderList();
      els.search.focus();
    });

    els.chips.addEventListener('click', (event) => {
      const chip = event.target && event.target.closest ? event.target.closest('.chip') : null;
      if (!chip || !els.chips.contains(chip)) return;
      setCategory(chip.dataset.category || ALL);
    });

    els.pkgFilter.addEventListener('change', () => {
      state.pkg = els.pkgFilter.value;
      renderList();
    });

    els.sortField.addEventListener('change', () => {
      const field = els.sortField.value;
      state.sort = COMPARATORS[field] ? field : 'name';
      state.dir = SORT_DEFAULTS[state.sort];
      updateDirButton();
      renderList();
    });

    els.sortDir.addEventListener('click', () => {
      state.dir = state.dir === 'asc' ? 'desc' : 'asc';
      updateDirButton();
      renderList();
    });

    els.resetFilters.addEventListener('click', resetFilters);

    els.content.addEventListener('click', onContentClick);
    els.content.addEventListener('keydown', onContentKeydown);
  }

  function init() {
    cacheEls();
    els.sortField.value = state.sort;
    updateDirButton();
    updateClearButton();
    resetSummary();
    bindEvents();
    loadData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
