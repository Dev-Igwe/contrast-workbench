(() => {
  'use strict';

  const DEFAULT_PALETTE = [
    'bg #000000',
    'surface #080A09',
    'ink #EDEDE8',
    'muted #8A8A85',
    'accent #10B981',
    'warn #F59E0B',
    'fail #EF4444'
  ].join('\n');

  const AMOLED_SURFACES = [
    { label: 'bg', hex: '#000000' },
    { label: 'surface-1', hex: '#0A0A0A' },
    { label: 'surface-2', hex: '#111111' },
    { label: 'surface-3', hex: '#1A1A1A' }
  ];

  const MAX_TOKENS = 12;

  const state = {
    tokens: [],
    audit: {
      rows: [],
      summary: {
        totalTokens: 0,
        totalPairs: 0,
        aaPass: 0,
        aaaPass: 0,
        weakest: null
      }
    },
    errors: [],
    dropped: 0,
    filter: 'all',
    activeTab: 'css',
    exports: {
      css: '',
      tailwind: ''
    }
  };

  const el = {
    statusPill: document.getElementById('status-pill'),
    statusText: document.getElementById('status-text'),
    btnTopReset: document.getElementById('btn-top-reset'),
    controlDeck: document.getElementById('control-deck'),
    tokenCountBadge: document.getElementById('token-count-badge'),
    paletteInput: document.getElementById('palette-input'),
    errorBox: document.getElementById('error-box'),
    warnBox: document.getElementById('warn-box'),
    btnRun: document.getElementById('btn-run'),
    btnAppend: document.getElementById('btn-append'),
    btnReset: document.getElementById('btn-reset'),
    filterBtns: document.querySelectorAll('.filter-btn'),
    swatchList: document.getElementById('swatch-list'),
    statTokens: document.getElementById('stat-tokens'),
    statPairs: document.getElementById('stat-pairs'),
    statAa: document.getElementById('stat-aa'),
    statAaa: document.getElementById('stat-aaa'),
    weakestBar: document.getElementById('weakest-bar'),
    weakestText: document.getElementById('weakest-text'),
    matrixHead: document.getElementById('matrix-head'),
    matrixBody: document.getElementById('matrix-body'),
    exportTabs: document.getElementById('export-tabs'),
    tabCss: document.getElementById('tab-css'),
    tabTailwind: document.getElementById('tab-tailwind'),
    codeCss: document.getElementById('code-css'),
    codeTailwind: document.getElementById('code-tailwind'),
    btnCopyCss: document.getElementById('btn-copy-css'),
    btnCopyTailwind: document.getElementById('btn-copy-tailwind'),
    toast: document.getElementById('toast')
  };

  let debounceTimer = null;
  let toastTimer = null;
  let rowHeaderEls = [];
  let colHeaderEls = [];

  function normalizeHex(raw) {
    const str = raw.trim();
    const shortMatch = /^#([0-9a-fA-F]{3})$/.exec(str);
    if (shortMatch) {
      const [r, g, b] = shortMatch[1].toUpperCase().split('');
      return `#${r}${r}${g}${g}${b}${b}`;
    }
    const fullMatch = /^#([0-9a-fA-F]{6})$/.exec(str);
    if (fullMatch) {
      return `#${fullMatch[1].toUpperCase()}`;
    }
    return null;
  }

  function parsePalette(text) {
    const rawParts = text.split(/[\n,]+/);
    const uniqueTokens = [];
    const seenHexes = new Set();
    const errors = [];
    let autoCounter = 1;

    for (const part of rawParts) {
      const trimmed = part.trim();
      if (!trimmed) continue;

      const labeledMatch = /^([^\s:]+)\s*:?\s+(#\S+)$/.exec(trimmed);
      if (labeledMatch) {
        const rawLabel = labeledMatch[1].replace(/:$/, '').trim();
        const rawHex = labeledMatch[2].trim();
        const hex = normalizeHex(rawHex);
        if (!hex) {
          errors.push(rawHex);
          continue;
        }
        if (!seenHexes.has(hex)) {
          seenHexes.add(hex);
          uniqueTokens.push({
            label: rawLabel || `token-${autoCounter++}`,
            hex
          });
        }
        continue;
      }

      const singleHex = normalizeHex(trimmed);
      if (singleHex) {
        if (!seenHexes.has(singleHex)) {
          seenHexes.add(singleHex);
          uniqueTokens.push({
            label: `token-${autoCounter++}`,
            hex: singleHex
          });
        }
      } else {
        errors.push(trimmed);
      }
    }

    let dropped = 0;
    let tokens = uniqueTokens;
    if (uniqueTokens.length > MAX_TOKENS) {
      dropped = uniqueTokens.length - MAX_TOKENS;
      tokens = uniqueTokens.slice(0, MAX_TOKENS);
    }

    return { tokens, errors, dropped };
  }

  function hexToRgb(hex) {
    const value = parseInt(hex.slice(1), 16);
    return {
      r: (value >> 16) & 255,
      g: (value >> 8) & 255,
      b: value & 255
    };
  }

  function channel(c) {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }

  function luminance(rgb) {
    return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
  }

  function contrast(hex1, hex2) {
    const l1 = luminance(hexToRgb(hex1));
    const l2 = luminance(hexToRgb(hex2));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function sanitizeKey(raw) {
    const base = raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return base || 'token';
  }

  function buildExports(tokens) {
    const keyCounts = new Map();
    const items = tokens.map((token) => {
      const base = sanitizeKey(token.label);
      const count = keyCounts.get(base) || 0;
      keyCounts.set(base, count + 1);
      const key = count === 0 ? base : `${base}-${count + 1}`;
      return { key, hex: token.hex };
    });

    const cssLines = [':root {'];
    for (const item of items) {
      cssLines.push(`  --color-${item.key}: ${item.hex};`);
    }
    cssLines.push('}');

    const twLines = ['colors: {'];
    for (const item of items) {
      const prop = /^[a-z][a-z0-9]*$/.test(item.key) ? item.key : `'${item.key}'`;
      twLines.push(`  ${prop}: '${item.hex}',`);
    }
    twLines.push('}');

    return {
      css: cssLines.join('\n'),
      tailwind: twLines.join('\n')
    };
  }

  function runAudit(triggerShake = false) {
    const { tokens, errors, dropped } = parsePalette(el.paletteInput.value);
    state.tokens = tokens;
    state.errors = errors;
    state.dropped = dropped;

    const n = tokens.length;
    const rows = [];
    let totalPairs = 0;
    let aaPass = 0;
    let aaaPass = 0;
    let weakest = null;

    for (let r = 0; r < n; r++) {
      const fg = tokens[r];
      const cells = [];
      for (let c = 0; c < n; c++) {
        const bg = tokens[c];
        if (r === c) {
          cells.push({ isSame: true, fg, bg });
          continue;
        }
        const ratio = contrast(fg.hex, bg.hex);
        totalPairs++;
        if (ratio >= 4.5) aaPass++;
        if (ratio >= 7.0) aaaPass++;
        if (!weakest || ratio < weakest.ratio) {
          weakest = { fg, bg, ratio };
        }
        cells.push({
          isSame: false,
          fg,
          bg,
          ratio
        });
      }
      rows.push({ fg, cells });
    }

    state.audit = {
      rows,
      summary: {
        totalTokens: n,
        totalPairs,
        aaPass,
        aaaPass,
        weakest
      }
    };
    state.exports = buildExports(tokens);

    renderAll(triggerShake);
  }

  function renderStatus(triggerShake) {
    const errCount = state.errors.length;
    if (errCount > 0) {
      el.statusPill.classList.add('is-error');
      el.statusText.textContent = `${errCount} ${errCount === 1 ? 'ERROR' : 'ERRORS'}`;
      el.controlDeck.classList.add('has-error');
      el.errorBox.textContent = `Rejected ${errCount} entries: ${state.errors.join(', ')}`;
      el.errorBox.hidden = false;

      if (triggerShake) {
        el.controlDeck.classList.remove('shake');
        void el.controlDeck.offsetWidth;
        el.controlDeck.classList.add('shake');
      }
    } else {
      el.statusPill.classList.remove('is-error');
      el.statusText.textContent = 'READY';
      el.controlDeck.classList.remove('has-error', 'shake');
      el.errorBox.hidden = true;
      el.errorBox.textContent = '';
    }

    if (state.dropped > 0) {
      el.warnBox.textContent = `Max 12 tokens. Dropped ${state.dropped} entries.`;
      el.warnBox.hidden = false;
    } else {
      el.warnBox.hidden = true;
      el.warnBox.textContent = '';
    }

    el.tokenCountBadge.textContent = `${state.tokens.length} / ${MAX_TOKENS}`;
  }

  function renderSwatches() {
    el.swatchList.replaceChildren();
    const frag = document.createDocumentFragment();

    for (const token of state.tokens) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-chip';
      btn.dataset.hex = token.hex;
      btn.setAttribute('aria-label', `Copy ${token.label} ${token.hex}`);

      const sq = document.createElement('span');
      sq.className = 'swatch-square';
      sq.style.backgroundColor = token.hex;
      sq.setAttribute('aria-hidden', 'true');

      const info = document.createElement('span');
      info.className = 'swatch-info';

      const name = document.createElement('span');
      name.className = 'swatch-name';
      name.textContent = token.label;

      const hex = document.createElement('span');
      hex.className = 'swatch-hex';
      hex.textContent = token.hex;

      info.append(name, hex);
      btn.append(sq, info);
      frag.appendChild(btn);
    }

    el.swatchList.appendChild(frag);
  }

  function updateStatWithPop(node, text) {
    if (node.textContent === text) return;
    node.textContent = text;
    node.classList.remove('stat-pop');
    void node.offsetWidth;
    node.classList.add('stat-pop');
  }

  function renderSummary() {
    const { totalTokens, totalPairs, aaPass, aaaPass, weakest } = state.audit.summary;

    updateStatWithPop(el.statTokens, `${totalTokens} / ${MAX_TOKENS}`);
    updateStatWithPop(el.statPairs, `${totalPairs}`);
    updateStatWithPop(el.statAa, `${aaPass} / ${totalPairs} PASS`);
    updateStatWithPop(el.statAaa, `${aaaPass} / ${totalPairs} PASS`);

    if (totalPairs === 0) {
      el.weakestBar.classList.add('has-fail');
      el.weakestText.textContent = 'ADD AT LEAST 2 VALID TOKENS TO COMPUTE PAIRS';
    } else if (aaPass < totalPairs && weakest) {
      el.weakestBar.classList.add('has-fail');
      el.weakestText.textContent = `WEAKEST: ${weakest.fg.label} on ${weakest.bg.label} - ${weakest.ratio.toFixed(2)}:1 (needs 4.5)`;
    } else {
      el.weakestBar.classList.remove('has-fail');
      el.weakestText.textContent = 'ALL PAIRS PASS AA NORMAL (4.5:1)';
    }
  }

  function buildHeaderToken(token) {
    const wrap = document.createElement('div');
    wrap.className = 'th-token';

    const swatch = document.createElement('span');
    swatch.className = 'th-swatch';
    swatch.style.backgroundColor = token.hex;
    swatch.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.className = 'th-label';
    label.textContent = token.label;

    wrap.append(swatch, label);
    return wrap;
  }

  function renderMatrix() {
    el.matrixHead.replaceChildren();
    el.matrixBody.replaceChildren();
    rowHeaderEls = [];
    colHeaderEls = [];

    const headTr = document.createElement('tr');
    const cornerTh = document.createElement('th');
    cornerTh.scope = 'col';
    cornerTh.className = 'matrix-corner';
    cornerTh.textContent = 'TEXT / BG';
    headTr.appendChild(cornerTh);

    state.tokens.forEach((token, colIdx) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.className = 'col-th';
      th.dataset.col = String(colIdx);
      th.appendChild(buildHeaderToken(token));
      headTr.appendChild(th);
      colHeaderEls.push(th);
    });
    el.matrixHead.appendChild(headTr);

    const bodyFrag = document.createDocumentFragment();
    const failsOnly = state.filter === 'fails';

    state.audit.rows.forEach((row, rowIdx) => {
      const tr = document.createElement('tr');
      const rowTh = document.createElement('th');
      rowTh.scope = 'row';
      rowTh.className = 'row-th';
      rowTh.dataset.row = String(rowIdx);
      rowTh.appendChild(buildHeaderToken(row.fg));
      tr.appendChild(rowTh);
      rowHeaderEls.push(rowTh);

      row.cells.forEach((cell, colIdx) => {
        const td = document.createElement('td');
        td.className = 'matrix-cell';
        td.dataset.row = String(rowIdx);
        td.dataset.col = String(colIdx);

        if (cell.isSame) {
          td.classList.add('is-diagonal');
          if (failsOnly) td.classList.add('is-dimmed');
          td.textContent = 'same';
          td.title = `${cell.fg.label} (${cell.fg.hex}) on ${cell.bg.label} (${cell.bg.hex}): identical token`;
          td.setAttribute('aria-label', td.title);
          tr.appendChild(td);
          return;
        }

        const ratioStr = cell.ratio.toFixed(2);
        const passAA = cell.ratio >= 4.5;
        if (failsOnly && passAA) {
          td.classList.add('is-dimmed');
        }

        let badgeText = 'FAIL';
        let badgeClass = 'badge badge-fail';
        let tooltipDesc = `${cell.fg.label} (${cell.fg.hex}) on ${cell.bg.label} (${cell.bg.hex}): ${ratioStr}:1 - Fails WCAG AA (below 3.0)`;

        if (cell.ratio >= 7.0) {
          badgeText = 'AAA';
          badgeClass = 'badge badge-aaa';
          tooltipDesc = `${cell.fg.label} (${cell.fg.hex}) on ${cell.bg.label} (${cell.bg.hex}): ${ratioStr}:1 - Passes WCAG AA and AAA normal text`;
        } else if (cell.ratio >= 4.5) {
          badgeText = 'AA';
          badgeClass = 'badge badge-aa';
          tooltipDesc = `${cell.fg.label} (${cell.fg.hex}) on ${cell.bg.label} (${cell.bg.hex}): ${ratioStr}:1 - Passes WCAG AA normal text and AAA large text`;
        } else if (cell.ratio >= 3.0) {
          badgeText = 'AA-LG';
          badgeClass = 'badge badge-aalg';
          tooltipDesc = `${cell.fg.label} (${cell.fg.hex}) on ${cell.bg.label} (${cell.bg.hex}): ${ratioStr}:1 - Passes WCAG AA large text and UI components only`;
        }

        td.title = tooltipDesc;
        td.setAttribute('aria-label', tooltipDesc);

        const stack = document.createElement('div');
        stack.className = 'cell-stack';

        const head = document.createElement('div');
        head.className = 'cell-head';

        const ratioEl = document.createElement('span');
        ratioEl.className = 'cell-ratio';
        ratioEl.textContent = ratioStr;

        const sampleEl = document.createElement('span');
        sampleEl.className = 'cell-sample';
        sampleEl.style.color = cell.fg.hex;
        sampleEl.style.backgroundColor = cell.bg.hex;
        sampleEl.textContent = 'Aa';
        sampleEl.setAttribute('aria-hidden', 'true');

        head.append(ratioEl, sampleEl);

        const badge = document.createElement('span');
        badge.className = badgeClass;
        badge.textContent = badgeText;

        stack.append(head, badge);
        td.appendChild(stack);
        tr.appendChild(td);
      });

      bodyFrag.appendChild(tr);
    });

    el.matrixBody.appendChild(bodyFrag);
  }

  function renderExports() {
    el.codeCss.textContent = state.exports.css;
    el.codeTailwind.textContent = state.exports.tailwind;
  }

  function renderAll(triggerShake = false) {
    renderStatus(triggerShake);
    renderSwatches();
    renderSummary();
    renderMatrix();
    renderExports();
  }

  function showToast(msg, isError = false) {
    if (toastTimer) clearTimeout(toastTimer);
    el.toast.textContent = msg;
    el.toast.classList.toggle('is-error', isError);
    el.toast.classList.add('is-visible');
    toastTimer = setTimeout(() => {
      el.toast.classList.remove('is-visible');
    }, 2000);
  }

  function animateCopyButton(buttonEl) {
    if (!buttonEl) return;
    const path = buttonEl.querySelector('.check-stroke');
    if (path) {
      const length = path.getTotalLength();
      path.style.transition = 'none';
      path.style.strokeDasharray = `${length}`;
      path.style.strokeDashoffset = `${length}`;
      path.getBoundingClientRect();
      path.style.transition = 'stroke-dashoffset 200ms cubic-bezier(0.22, 1, 0.36, 1)';
      path.style.strokeDashoffset = '0';
    }

    buttonEl.classList.add('is-copied');
    if (buttonEl._copyTimer) clearTimeout(buttonEl._copyTimer);
    buttonEl._copyTimer = setTimeout(() => {
      buttonEl.classList.remove('is-copied');
    }, 2000);
  }

  function fallbackCopy(str) {
    const temp = document.createElement('textarea');
    temp.value = str;
    temp.setAttribute('readonly', '');
    temp.style.position = 'fixed';
    temp.style.opacity = '0';
    document.body.appendChild(temp);
    temp.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (err) {
      ok = false;
    }
    document.body.removeChild(temp);
    return ok;
  }

  function copyText(str, successMsg, buttonEl = null) {
    const handleSuccess = () => {
      if (buttonEl) animateCopyButton(buttonEl);
      showToast(successMsg, false);
    };
    const handleError = () => {
      showToast('Clipboard copy failed', true);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(str).then(handleSuccess).catch(() => {
        if (fallbackCopy(str)) {
          handleSuccess();
        } else {
          handleError();
        }
      });
    } else if (fallbackCopy(str)) {
      handleSuccess();
    } else {
      handleError();
    }
  }

  function setFilter(mode) {
    state.filter = mode;
    el.filterBtns.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.filter === mode);
    });
    renderMatrix();
  }

  function setExportTab(tab) {
    state.activeTab = tab;
    const isTailwind = tab === 'tailwind';
    el.exportTabs.classList.toggle('is-tailwind', isTailwind);

    el.tabCss.classList.toggle('is-active', !isTailwind);
    el.tabCss.setAttribute('aria-selected', String(!isTailwind));

    el.tabTailwind.classList.toggle('is-active', isTailwind);
    el.tabTailwind.setAttribute('aria-selected', String(isTailwind));

    el.codeCss.hidden = isTailwind;
    el.codeTailwind.hidden = !isTailwind;
  }

  function appendAmoledSurfaces() {
    const current = parsePalette(el.paletteInput.value);
    const existingHexes = new Set(current.tokens.map((t) => t.hex));
    const existingLabels = new Set(current.tokens.map((t) => t.label.toLowerCase()));
    const lines = el.paletteInput.value.trim() ? [el.paletteInput.value.trim()] : [];
    let count = current.tokens.length;
    let added = 0;

    for (const item of AMOLED_SURFACES) {
      if (count >= MAX_TOKENS) break;
      if (!existingHexes.has(item.hex)) {
        let label = item.label;
        if (existingLabels.has(label.toLowerCase())) {
          label = `amoled-${item.hex.slice(1).toLowerCase()}`;
        }
        lines.push(`${label} ${item.hex}`);
        existingHexes.add(item.hex);
        existingLabels.add(label.toLowerCase());
        count++;
        added++;
      }
    }

    el.paletteInput.value = lines.join('\n');
    runAudit(true);

    if (added > 0) {
      showToast(`Added ${added} AMOLED ${added === 1 ? 'surface' : 'surfaces'}`);
    } else {
      showToast('AMOLED surfaces already present or 12 token limit reached');
    }
  }

  function resetPalette() {
    el.paletteInput.value = DEFAULT_PALETTE;
    runAudit(false);
    showToast('Default palette restored');
  }

  function clearHeaderHighlight() {
    for (const th of rowHeaderEls) th.classList.remove('active');
    for (const th of colHeaderEls) th.classList.remove('active');
  }

  function bindEvents() {
    el.btnRun.addEventListener('click', () => {
      runAudit(true);
    });

    el.btnAppend.addEventListener('click', appendAmoledSurfaces);
    el.btnReset.addEventListener('click', resetPalette);
    el.btnTopReset.addEventListener('click', resetPalette);

    el.paletteInput.addEventListener('input', () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        runAudit(false);
      }, 250);
    });

    el.paletteInput.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        if (debounceTimer) clearTimeout(debounceTimer);
        runAudit(true);
      }
    });

    el.swatchList.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-hex]');
      if (!chip) return;
      const hex = chip.dataset.hex;
      copyText(hex, `Copied ${hex}`);
    });

    el.filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        setFilter(btn.dataset.filter);
      });
    });

    el.tabCss.addEventListener('click', () => setExportTab('css'));
    el.tabTailwind.addEventListener('click', () => setExportTab('tailwind'));

    el.btnCopyCss.addEventListener('click', () => {
      setExportTab('css');
      copyText(state.exports.css, 'Copied CSS variables', el.btnCopyCss);
    });

    el.btnCopyTailwind.addEventListener('click', () => {
      setExportTab('tailwind');
      copyText(state.exports.tailwind, 'Copied Tailwind config', el.btnCopyTailwind);
    });

    el.matrixBody.addEventListener('mouseover', (event) => {
      const cell = event.target.closest('.matrix-cell');
      clearHeaderHighlight();
      if (!cell) return;
      const r = Number(cell.dataset.row);
      const c = Number(cell.dataset.col);
      if (rowHeaderEls[r]) rowHeaderEls[r].classList.add('active');
      if (colHeaderEls[c]) colHeaderEls[c].classList.add('active');
    });

    el.matrixBody.addEventListener('mouseout', (event) => {
      const related = event.relatedTarget;
      if (!related || !el.matrixBody.contains(related)) {
        clearHeaderHighlight();
      }
    });
  }

  function init() {
    el.paletteInput.value = DEFAULT_PALETTE;
    bindEvents();
    runAudit(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
