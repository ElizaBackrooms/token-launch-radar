// Token Launch Radar dashboard. Reads window.RADAR from ../data.js (written
// by main.ts beside dashboard/); renders the pre-token board, a separate
// live-token set-aside tab, filters/sorts, and a detail drawer per protocol.
// No network: every byte shown comes from the sealed snapshot via data.js.
// Deep links: ?detail=<slug>  ?category=<cat>&minTvl=<usd>  ?q=  ?chain=
//             ?sort=  ?watchlist=1  ?view=live
(function () {
  "use strict";
  var DATA = window.RADAR;
  var $ = function (id) { return document.getElementById(id); };
  if (!DATA) {
    $("tbody").innerHTML = '<tr><td colspan="8">data.js did not load: run main.ts so it writes data.js beside dashboard/.</td></tr>';
    return;
  }
  var rows = DATA.rows, live = DATA.live, counts = DATA.counts;
  var view = "board";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) {
    if (n == null) return "—";
    var a = Math.abs(n);
    if (a >= 1e12) return "$" + (n / 1e12).toFixed(2) + "T";
    if (a >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
    if (a >= 1e3) return "$" + (n / 1e3).toFixed(0) + "K";
    return "$" + Math.round(n);
  }
  function pct(n) {
    if (n == null) return '<span class="flat">—</span>';
    var cls = n > 0.05 ? "pos" : n < -0.05 ? "neg" : "flat";
    return '<span class="' + cls + '">' + (n > 0 ? "+" : "") + n.toFixed(1) + "%</span>";
  }
  function ageLabel(days) {
    if (days == null) return "age unknown";
    if (days < 90) return days + "d tracked";
    if (days < 730) return Math.round(days / 30.4) + "mo, no token";
    return (days / 365).toFixed(1) + "y, no token";
  }
  function chainsLabel(chains) {
    var shown = chains.slice(0, 3).join(", ");
    return chains.length > 3 ? shown + " +" + (chains.length - 3) : shown;
  }

  // ---- header funnel + footer ----
  var boardTvl = rows.reduce(function (a, r) { return a + r.tvl_usd; }, 0);
  var boardImplied = rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
  $("funnel").innerHTML =
    stat(counts.protocols, "protocols in snapshot") +
    stat(counts.board, "pre-token, ranked") +
    stat(counts.watchlist + " / " + counts.watchlist, "watchlist covered") +
    stat(counts.live_total, "live tokens set aside", true) +
    stat(money(boardTvl), "board TVL") +
    stat(money(boardImplied), "combined implied value", true);
  function stat(value, label, amber) {
    return '<div class="stat' + (amber ? " amber" : "") + '"><b>' + esc(value) + "</b><span>" + esc(label) + "</span></div>";
  }
  $("foot-source").textContent =
    "Snapshot as of " + DATA.as_of + " (sealed input, DefiLlama-sourced): " + counts.protocols +
    " protocols, watchlist floor " + money(DATA.floor_usd) + ". Of " + counts.tokenless_total +
    " protocols recording no token, " + counts.set_aside_wrapped +
    " wrapped/staked/bridged/CEX/versioned products were set aside and " + counts.board +
    " ranked; " + counts.live_total + " record a live token and are never ranked as pre-token.";

  // ---- filter options ----
  function fillOptions(id, values) {
    var el = $(id);
    values.forEach(function (v) {
      var o = document.createElement("option");
      o.value = v; o.textContent = v; el.appendChild(o);
    });
  }
  function refreshOptions() {
    var src = view === "board" ? rows : live;
    var cats = {}, chains = {};
    src.forEach(function (r) {
      cats[r.category] = 1;
      r.chains.forEach(function (c) { chains[c] = 1; });
    });
    var catEl = $("category"), chainEl = $("chain");
    var catVal = catEl.value, chainVal = chainEl.value;
    catEl.innerHTML = '<option value="">All categories</option>';
    chainEl.innerHTML = '<option value="">All chains</option>';
    fillOptions("category", Object.keys(cats).sort());
    fillOptions("chain", Object.keys(chains).sort());
    catEl.value = catVal; chainEl.value = chainVal;
  }

  // ---- board rendering ----
  var HEADS = {
    board: [
      ["rank", "#"], [null, "Protocol"], [null, "Category"], [null, "Chains"],
      ["tvl_usd", "TVL"], ["change_7d", "7d"], ["implied_value_usd", "Implied value"], ["score", "Farm score"]
    ],
    live: [
      [null, "#"], [null, "Protocol"], [null, "Category"], [null, "Chains"],
      ["tvl_usd", "TVL"], ["change_7d", "7d"], [null, "Market cap"], [null, "Token"]
    ]
  };
  function renderHead() {
    $("head-row").innerHTML = HEADS[view].map(function (h) {
      return h[0]
        ? '<th class="sortable" data-sort="' + h[0] + '" title="Sort by ' + esc(h[1]) + '">' + esc(h[1]) + "</th>"
        : "<th>" + esc(h[1]) + "</th>";
    }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("th.sortable"), function (th) {
      th.addEventListener("click", function () {
        $("sort").value = th.getAttribute("data-sort");
        render();
      });
    });
  }

  function filtered() {
    var q = $("q").value.trim().toLowerCase();
    var cat = $("category").value, chain = $("chain").value;
    var minTvl = Number($("minTvl").value) || 0;
    var src = view === "board" ? rows : live;
    var out = src.filter(function (r) {
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) < 0) return false;
      if (r.tvl_usd < minTvl) return false;
      if (view === "board" && $("watchlistOnly").checked && !r.watchlist) return false;
      return true;
    });
    var key = $("sort").value;
    out.sort(function (a, b) {
      if (view === "live" || key === "rank") {
        return view === "live" && key !== "tvl_usd" && key !== "change_7d"
          ? b.tvl_usd - a.tvl_usd
          : (a.rank || 0) - (b.rank || 0);
      }
      var av = a[key] == null ? -Infinity : a[key];
      var bv = b[key] == null ? -Infinity : b[key];
      return bv - av || a.rank - b.rank;
    });
    return out;
  }

  function boardRow(r) {
    var badge = r.watchlist
      ? '<span class="badge watch">watchlist</span>'
      : '<span class="badge early">early</span>';
    return '<tr data-slug="' + esc(r.slug) + '"' + (r.rank <= 3 ? ' class="top3"' : "") + ">" +
      '<td class="rank">' + r.rank + "</td>" +
      '<td><span class="name">' + esc(r.name) + "</span>" + badge +
      '<div class="slug">' + esc(r.slug) + " · " + esc(ageLabel(r.age_days)) + "</div></td>" +
      '<td class="cat">' + esc(r.category) + "</td>" +
      '<td class="chains">' + esc(chainsLabel(r.chains)) + "</td>" +
      '<td class="num">' + money(r.tvl_usd) + "</td>" +
      '<td class="num">' + pct(r.change_7d) + "</td>" +
      '<td class="implied">' + money(r.implied_value_usd) + "</td>" +
      '<td><span class="meter"><span class="bar"><span class="fill" style="display:block;width:' +
        Math.round(r.score) + '%"></span></span>' + r.score.toFixed(0) + "</span></td></tr>";
  }
  function liveRow(r, i) {
    return '<tr data-live="' + esc(r.slug) + '">' +
      '<td class="rank">' + (i + 1) + "</td>" +
      '<td><span class="name">' + esc(r.name) + '</span><span class="badge live">token live</span>' +
      '<div class="slug">' + esc(r.slug) + "</div></td>" +
      '<td class="cat">' + esc(r.category) + "</td>" +
      '<td class="chains">' + esc(chainsLabel(r.chains)) + "</td>" +
      '<td class="num">' + money(r.tvl_usd) + "</td>" +
      '<td class="num">' + pct(r.change_7d) + "</td>" +
      '<td class="num">' + money(r.mcap_usd) + "</td>" +
      '<td class="num">' + esc(r.symbol || "—") + "</td></tr>";
  }

  function render() {
    renderHead();
    var list = filtered();
    $("tbody").innerHTML = list.map(view === "board" ? boardRow : liveRow).join("");
    $("empty").hidden = list.length > 0;
    $("count").textContent = list.length + " shown";
    $("tab-note").textContent = view === "board"
      ? rows.length + " pre-token protocols ranked by implied value; watchlist = above the " + money(DATA.floor_usd) + " floor, early = found below it."
      : counts.live_total + " protocols record a live token; the " + live.length + " largest by TVL are shown here, set aside from the pre-token ranking.";
    Array.prototype.forEach.call($("tbody").querySelectorAll("tr"), function (tr) {
      tr.addEventListener("click", function () {
        if (tr.getAttribute("data-slug")) showDetail(tr.getAttribute("data-slug"));
        else showLive(tr.getAttribute("data-live"));
      });
    });
  }

  // ---- detail drawer ----
  function openDetail(html) {
    $("detail-body").innerHTML = html;
    $("detail").hidden = false;
    $("scrim").hidden = false;
    $("detail").scrollTop = 0;
  }
  function closeDetail() {
    $("detail").hidden = true;
    $("scrim").hidden = true;
  }
  function factor(label, value, why) {
    return "<tr><td>" + esc(label) + '<span class="why">' + esc(why) + "</span></td><td>&times; " +
      value.toFixed(2) + "</td></tr>";
  }
  function showDetail(slug) {
    var r = null;
    rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    var peerWhy = r.peer_n > 0
      ? "prior " + r.prior_multiple.toFixed(2) + "x blended toward live-peer median " +
        (r.peer_median == null ? "—" : Math.max(0.02, Math.min(2.5, r.peer_median)).toFixed(2) + "x" +
          (r.peer_median > 2.5 || r.peer_median < 0.02 ? " (clamped)" : "")) +
        " (" + r.peer_n + " peers with mcap)"
      : "category prior " + r.prior_multiple.toFixed(2) + "x; no live peers with mcap in snapshot";
    openDetail(
      '<p class="d-rank">Rank #' + r.rank + " of " + rows.length + (r.watchlist ? " · watchlist" : " · early find") + "</p>" +
      "<h2>" + esc(r.name) + "</h2>" +
      '<p class="d-meta">' + esc(r.category) + " · " + esc(r.chains.join(", ")) + "</p>" +
      '<div class="d-implied"><b>' + money(r.implied_value_usd) + "</b>" +
      "<span>risk-adjusted implied launch value · farm score " + r.score.toFixed(0) + "/100</span></div>" +
      "<h3>How the value is built</h3>" +
      '<table class="breakdown">' +
      "<tr><td>TVL in snapshot</td><td>" + money(r.tvl_usd) + "</td></tr>" +
      factor("Category multiple", r.multiple, peerWhy) +
      factor("Launch-likelihood", r.likelihood, r.category + " category judgement, not a prediction") +
      factor("Maturity", r.maturity, ageLabel(r.age_days) + (r.listed_at ? " (listed " + r.listed_at + ")" : "")) +
      factor("7d growth", r.growth, r.change_7d == null ? "no 7d change reported" : "TVL " + (r.change_7d > 0 ? "+" : "") + r.change_7d.toFixed(1) + "% in 7 days, clamped and halved") +
      factor("Chain breadth", r.breadth, r.chains.length + " chain" + (r.chains.length === 1 ? "" : "s") + " listed") +
      "</table>" +
      "<h3>Why it ranks here</h3><ul>" +
      r.signals.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul>" +
      "<h3>Farm plan</h3><ol>" +
      r.farm_steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol>" +
      '<h3 class="risk-h">Risks</h3><ul>' +
      r.risks.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul>" +
      '<div class="facts">' +
      fact(money(r.tvl_usd), "TVL") +
      fact(r.change_7d == null ? "—" : (r.change_7d > 0 ? "+" : "") + r.change_7d.toFixed(1) + "%", "7d TVL change") +
      fact(r.listed_at || "unknown", "tracked since") +
      fact(r.slug, "snapshot slug") +
      "</div>" +
      '<button class="copy" id="copy-plan" type="button">Copy farm plan</button>'
    );
    var btn = $("copy-plan");
    if (btn && navigator.clipboard) {
      btn.addEventListener("click", function () {
        navigator.clipboard.writeText(
          r.name + " (rank #" + r.rank + ", implied " + money(r.implied_value_usd) + ")\n" +
          r.farm_steps.map(function (s, i) { return (i + 1) + ". " + s; }).join("\n")
        ).then(function () { btn.textContent = "Copied"; });
      });
    }
  }
  function fact(value, label) {
    return '<div class="fact"><b>' + esc(value) + "</b><span>" + esc(label) + "</span></div>";
  }
  function showLive(slug) {
    var r = null;
    live.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    openDetail(
      '<p class="d-rank">Live token · set aside</p>' +
      "<h2>" + esc(r.name) + "</h2>" +
      '<p class="d-meta">' + esc(r.category) + " · " + esc(r.chains.join(", ")) + "</p>" +
      '<div class="d-implied"><b>' + esc(r.symbol || "—") + "</b>" +
      "<span>token already recorded in the snapshot, so this protocol is not ranked as pre-token</span></div>" +
      '<div class="facts">' +
      fact(money(r.tvl_usd), "TVL") +
      fact(money(r.mcap_usd), "market cap") +
      fact(r.change_7d == null ? "—" : (r.change_7d > 0 ? "+" : "") + r.change_7d.toFixed(1) + "%", "7d TVL change") +
      fact(r.listed_at || "unknown", "tracked since") +
      "</div>" +
      "<h3>Why it is here</h3><ul><li>Its token already trades, so there is no launch left to farm; " +
      "it stays visible so the separation is auditable, and its category peers help set the board's multiples.</li></ul>"
    );
  }

  // ---- wiring + deep links ----
  function setView(next) {
    view = next;
    $("tab-board").className = "tab" + (view === "board" ? " active" : "");
    $("tab-live").className = "tab" + (view === "live" ? " active" : "");
    $("watchlistOnly").disabled = view !== "board";
    refreshOptions();
    render();
  }
  $("tab-board").addEventListener("click", function () { setView("board"); });
  $("tab-live").addEventListener("click", function () { setView("live"); });
  ["q", "category", "chain", "minTvl", "sort", "watchlistOnly"].forEach(function (id) {
    $(id).addEventListener("input", render);
    $(id).addEventListener("change", render);
  });
  $("detail-close").addEventListener("click", closeDetail);
  $("scrim").addEventListener("click", closeDetail);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeDetail();
  });

  var params = new URLSearchParams(window.location.search);
  refreshOptions();
  if (params.get("view") === "live") view = "live";
  if (params.get("q")) $("q").value = params.get("q");
  if (params.get("category")) $("category").value = params.get("category");
  if (params.get("chain")) $("chain").value = params.get("chain");
  if (params.get("minTvl")) {
    var minEl = $("minTvl"), wanted = params.get("minTvl"), found = false;
    Array.prototype.forEach.call(minEl.options, function (o) { if (o.value === wanted) found = true; });
    if (!found) {
      var opt = document.createElement("option");
      opt.value = wanted; opt.textContent = "TVL ≥ " + money(Number(wanted));
      minEl.appendChild(opt);
    }
    minEl.value = wanted;
  }
  if (params.get("sort")) $("sort").value = params.get("sort");
  if (params.get("watchlist") === "1") $("watchlistOnly").checked = true;
  setView(view);
  var detailSlug = params.get("detail");
  if (detailSlug) {
    var onBoard = rows.some(function (r) { return r.slug === detailSlug; });
    if (onBoard) { if (view !== "board") setView("board"); showDetail(detailSlug); }
    else if (live.some(function (r) { return r.slug === detailSlug; })) {
      if (view !== "live") setView("live");
      showLive(detailSlug);
    }
  }
})();
