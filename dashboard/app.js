// Token Radar dashboard (entry token-radar-01, @gptdouyin). Reads window.RADAR from ../data.js,
// renders the ranked board, filters it live, and opens a detail panel with the protocol's farm plan.
// No network, no framework: every byte shown is already on the page. URL params (?q=&cat=&wl=1&sel=)
// preset the view, which is how the screenshots were captured reproducibly.
(function () {
  'use strict';
  var DATA = window.RADAR;
  var boardEl = document.getElementById('board');
  if (!DATA || !boardEl) return;

  var params = new URLSearchParams(location.search);
  var state = {
    q: params.get('q') || '',
    cat: params.get('cat') || 'all',
    wl: params.get('wl') === '1',
    sort: params.get('sort') || 'implied',
    sel: params.get('sel') || null,
  };

  var fmtUsd = function (n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + n;
  };
  var fmtPct = function (n) {
    if (n === null || n === undefined) return '<span class="flat">n/a</span>';
    var cls = n > 0.05 ? 'up' : n < -0.05 ? 'down' : 'flat';
    var sign = n > 0 ? '+' : '';
    return '<span class="' + cls + '">' + sign + n.toFixed(1) + '%</span>';
  };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var ageTxt = function (d) {
    if (d === null || d === undefined) return 'unknown';
    if (d < 30) return d + 'd';
    if (d < 365) return Math.round(d / 30.4) + 'mo';
    return (d / 365).toFixed(1) + 'y';
  };

  document.getElementById('asof').textContent = DATA.as_of;
  document.getElementById('modelv').textContent = DATA.model_version;
  document.getElementById('srcnote').textContent = 'Source: ' + DATA.source + ' · watchlist floor ' + fmtUsd(DATA.floor_usd) + '.';

  var stats = document.getElementById('stats');
  stats.innerHTML =
    '<div class="stat"><b>' + DATA.board_size + '</b><span>ranked pre-token</span></div>' +
    '<div class="stat"><b>' + DATA.watchlist_size + '</b><span>watchlist covered</span></div>' +
    '<div class="stat"><b>' + DATA.early_size + '</b><span>early below-floor finds</span></div>' +
    '<div class="stat"><b>' + fmtUsd(DATA.total_implied_usd) + '</b><span>total implied value</span></div>' +
    '<div class="stat"><b>' + fmtUsd(DATA.median_implied_usd) + '</b><span>median implied</span></div>';

  var catSel = document.getElementById('cat');
  var cats = [];
  DATA.rows.forEach(function (r) {
    var c = r.category || 'Uncategorised';
    if (cats.indexOf(c) < 0) cats.push(c);
  });
  cats.sort();
  cats.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c;
    catSel.appendChild(o);
  });

  var qEl = document.getElementById('q');
  var wlEl = document.getElementById('wl');
  var sortEl = document.getElementById('sort');
  qEl.value = state.q; wlEl.checked = state.wl; catSel.value = state.cat; sortEl.value = state.sort;

  var maxImplied = DATA.rows.length ? DATA.rows[0].implied_value_usd : 1;

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.wl && !r.on_watchlist) return false;
      if (state.cat !== 'all' && (r.category || 'Uncategorised') !== state.cat) return false;
      if (q && (r.name + ' ' + r.slug).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var by = {
      implied: function (a, b) { return b.implied_value_usd - a.implied_value_usd; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      growth: function (a, b) { return (b.change_7d || -1e9) - (a.change_7d || -1e9); },
      age: function (a, b) { return (a.age_days === null ? 1e9 : a.age_days) - (b.age_days === null ? 1e9 : b.age_days); },
    }[state.sort] || function (a, b) { return a.rank - b.rank; };
    rows.sort(by);
    return rows;
  }

  function renderDetail(row) {
    var el = document.getElementById('detail');
    if (!row) { el.hidden = true; el.innerHTML = ''; return; }
    var steps = row.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    el.innerHTML =
      '<button class="closeb" id="closeb" type="button">Close</button>' +
      '<h2>#' + row.rank + ' · ' + esc(row.name) + '</h2>' +
      '<div class="meta">' + esc(row.slug) + ' · ' + esc(row.category || 'Uncategorised') + ' · chains: ' +
      esc(row.chains.join(', ') || 'n/a') + (row.on_watchlist ? ' · <b style="color:var(--acc2)">watchlist</b>' : '') + '</div>' +
      '<div class="kv">' +
      '<div><b>' + fmtUsd(row.implied_value_usd) + '</b><span>implied launch value</span></div>' +
      '<div><b>' + fmtUsd(row.tvl_usd) + '</b><span>TVL</span></div>' +
      '<div><b>' + (row.change_7d === null ? 'n/a' : row.change_7d.toFixed(1) + '%') + '</b><span>7-day TVL change</span></div>' +
      '<div><b>' + ageTxt(row.age_days) + '</b><span>tracked age</span></div>' +
      '</div>' +
      '<h3>Farm plan (' + row.farm_steps.length + ' steps, generated from this protocol\u2019s snapshot record)</h3>' +
      '<ol>' + steps + '</ol>';
    el.hidden = false;
    document.getElementById('closeb').addEventListener('click', function () {
      state.sel = null; renderDetail(null); render();
    });
    el.scrollIntoView({ block: 'nearest' });
  }

  function render() {
    var rows = visibleRows();
    document.getElementById('count').textContent = rows.length + ' of ' + DATA.board_size + ' protocols';
    if (rows.length === 0) {
      boardEl.innerHTML = '<div class="empty">No protocols match those filters. Clear the search or pick another category.</div>';
      return;
    }
    var html = '<table><thead><tr><th>#</th><th>Protocol</th><th>Category / chains</th><th class="hideS">TVL</th><th class="hideS">7d</th><th class="hideS">Age</th><th>Implied launch value</th></tr></thead><tbody>';
    rows.slice(0, 60).forEach(function (r) {
      var pct = Math.max(2, Math.round((r.implied_value_usd / maxImplied) * 100));
      html += '<tr data-slug="' + esc(r.slug) + '"' + (state.sel === r.slug ? ' class="sel"' : '') + '>' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span><span class="slug">' + esc(r.slug) + '</span>' +
        (r.on_watchlist ? '<span class="tag wl">watchlist</span>' : '') + '</td>' +
        '<td>' + esc(r.category || 'Uncategorised') + '<br><span class="slug">' + esc(r.chains.slice(0, 3).join(' · ') || 'n/a') + '</span></td>' +
        '<td class="hideS">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="hideS">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="hideS">' + ageTxt(r.age_days) + '</td>' +
        '<td><span class="val">' + fmtUsd(r.implied_value_usd) + '</span><div class="bar"><i style="width:' + pct + '%"></i></div></td>' +
        '</tr>';
    });
    html += '</tbody></table>';
    if (rows.length > 60) html += '<p class="slug" style="margin-top:8px">Showing top 60 by the chosen sort — narrow with search or category to see the rest.</p>';
    boardEl.innerHTML = html;
    var trs = boardEl.querySelectorAll('tbody tr');
    for (var i = 0; i < trs.length; i++) {
      trs[i].addEventListener('click', function () {
        var slug = this.getAttribute('data-slug');
        var row = null;
        DATA.rows.forEach(function (r) { if (r.slug === slug) row = r; });
        state.sel = slug;
        renderDetail(row);
        render();
      });
    }
    if (state.sel) {
      var found = null;
      DATA.rows.forEach(function (r) { if (r.slug === state.sel) found = r; });
      if (found) renderDetail(found);
    }
  }

  qEl.addEventListener('input', function () { state.q = qEl.value; render(); });
  catSel.addEventListener('change', function () { state.cat = catSel.value; render(); });
  wlEl.addEventListener('change', function () { state.wl = wlEl.checked; render(); });
  sortEl.addEventListener('change', function () { state.sort = sortEl.value; render(); });

  boardEl.setAttribute('aria-busy', 'false');
  render();
})();
