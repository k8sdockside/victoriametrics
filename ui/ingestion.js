// Built by k8sdockside-plugin from src/ -- edit the TypeScript there, not this file.
"use strict";
(() => {
  // src/model/apis.ts
  var dict = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
  var list = (v) => Array.isArray(v) ? v.map(dict) : [];
  var num = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
  var str = (v) => typeof v === "string" ? v : "";
  function poolName(pool) {
    const parts = pool.split("/");
    return parts.length === 4 ? `${parts[1]}/${parts[2]}` : pool;
  }
  function targets(raw) {
    return list(dict(dict(raw).data).activeTargets).map((t) => {
      const labels = dict(t.labels);
      const health = str(t.health);
      return {
        pool: str(t.scrapePool) || str(labels.job),
        url: str(t.scrapeUrl),
        instance: str(labels.instance) || str(t.scrapeUrl),
        health: health === "up" || health === "down" ? health : "unknown",
        error: str(t.lastError),
        seconds: num(t.lastScrapeDuration),
        samples: num(t.lastSamplesScraped)
      };
    });
  }
  function pools(all) {
    const by = /* @__PURE__ */ new Map();
    for (const t of all) {
      const name = poolName(t.pool);
      let pool = by.get(name);
      if (!pool) by.set(name, pool = { name, targets: [], up: 0, down: 0, samples: 0 });
      pool.targets.push(t);
      pool.samples += t.samples;
      if (t.health === "up") pool.up++;
      if (t.health === "down") pool.down++;
    }
    return [...by.values()].sort((a, b) => b.down - a.down || b.targets.length - a.targets.length || a.name.localeCompare(b.name));
  }
  function explainScrape(error) {
    const e = error.toLowerCase();
    if (/refused/.test(e)) return "Nothing listens on that port. Check the port in the scrape object and that the container is up.";
    if (/no such host|lookup/.test(e)) return "The name does not resolve. The Service may be gone.";
    if (/timeout|timed out|deadline/.test(e)) return "No answer in time. A network policy may block vmagent, or the target is slow: raise scrapeTimeout.";
    if (/x509|certificate|tls/.test(e)) return "TLS failed. Set the CA, or the scheme does not match the port.";
    if (/\b401\b|\b403\b|unauthor|forbidden/.test(e)) return "The target wants credentials, or vmagent’s service account lacks the right to read its metrics.";
    if (/\b404\b/.test(e)) return "The path is wrong: the target answers, but not at this metrics path.";
    if (/\b5\d\d\b/.test(e)) return "The target itself failed to produce its metrics. Its log will say why.";
    if (/max_?scrape_?size|exceeds/.test(e)) return "The page of metrics is bigger than maxScrapeSize allows.";
    if (/parse|unmarshal/.test(e)) return "What came back is not metrics. The path may point at a web page.";
    return "";
  }

  // src/model/estate.ts
  var GROUP = "operator.victoriametrics.com";
  var crd = (plural2) => `crd:${plural2}.${GROUP}`;
  var CR_KINDS = ["vmsingles", "vmclusters", "vmagents", "vmalerts", "vmalertmanagers"];
  var SCRAPE_KINDS = ["vmservicescrapes", "vmpodscrapes", "vmnodescrapes", "vmstaticscrapes", "vmprobes", "vmscrapeconfigs"];
  function roleOf(labels = {}) {
    const name = labels["app.kubernetes.io/name"] ?? "";
    const part = labels["app.kubernetes.io/component"] || labels.app || "";
    switch (name) {
      case "vmsingle":
      case "victoria-metrics-single":
        return "single";
      case "vminsert":
        return "insert";
      case "vmstorage":
        return "storage";
      case "vmselect":
        return "select";
      case "vmagent":
      case "victoria-metrics-agent":
        return "agent";
      case "vmalert":
        return "alert";
      case "vmalertmanager":
        return "alertmanager";
      case "vmauth":
      case "victoria-metrics-auth":
        return "auth";
      case "victoria-metrics-alert":
        return part === "alertmanager" ? "alertmanager" : "alert";
      case "victoria-metrics-cluster":
        return { vminsert: "insert", vmstorage: "storage", vmselect: "select", vmauth: "auth" }[part] ?? null;
      default:
        return null;
    }
  }
  var ORDER = ["agent", "auth", "insert", "single", "storage", "select", "alert", "alertmanager"];
  function componentsFrom(kind, items) {
    const out = [];
    for (const item of items) {
      const template = item.spec?.template;
      const role = roleOf({ ...template?.metadata?.labels, ...item.metadata.labels });
      if (!role) continue;
      const containers = item.spec?.template?.spec?.containers ?? [];
      const main = containers.find((c) => /victoria-?metrics|vm(agent|alert|auth|insert|select|storage|single)|alertmanager/.test(c.image ?? "")) ?? containers[0];
      const flag = (main?.args ?? []).map((a) => /^--?retentionPeriod=(.+)$/.exec(a)?.[1]).find(Boolean);
      out.push({
        role,
        name: item.metadata.name,
        namespace: item.metadata.namespace ?? "",
        kind,
        want: kind === "daemonsets" ? item.status?.desiredNumberScheduled ?? 0 : item.spec?.replicas ?? 1,
        ready: (kind === "daemonsets" ? item.status?.numberReady : item.status?.readyReplicas) ?? 0,
        version: /:v?(\d+\.\d+\.\d+)/.exec(main?.image ?? "")?.[1] ?? "",
        retention: flag ?? ""
      });
    }
    return out;
  }
  function sortComponents(list2) {
    return [...list2].sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role) || a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name));
  }
  function having(estate, ...roles) {
    return estate.components.filter((c) => roles.includes(c.role));
  }

  // src/model/series.ts
  var VM = "VictoriaMetrics";
  var PROM = "Prometheus";
  function chartOf(panel, id) {
    return panel?.charts.find((c) => c.id === id) ?? null;
  }
  function answered(panel) {
    return !!panel?.source.available;
  }
  function stepOf(panel) {
    return Math.max(15, (panel?.range || 60) * 60 / 120);
  }
  function nowOf(panel) {
    let t = 0;
    for (const c of panel?.charts ?? []) for (const s of c.series) t = Math.max(t, s.points[s.points.length - 1]?.t ?? 0);
    return t || Date.now() / 1e3;
  }
  function latestBy(panel, id) {
    const out = /* @__PURE__ */ new Map();
    const c = chartOf(panel, id);
    if (!c) return out;
    const now = nowOf(panel);
    const step = stepOf(panel);
    for (const s of c.series) {
      const p = s.points[s.points.length - 1];
      if (p && Number.isFinite(p.v) && now - p.t <= step * 2) out.set(s.name, (out.get(s.name) ?? 0) + p.v);
    }
    return out;
  }
  function latest(panel, id, series) {
    const by = latestBy(panel, id);
    if (series !== void 0) return by.get(series) ?? null;
    return by.size ? [...by.values()].reduce((a, b) => a + b, 0) : null;
  }
  function latestMax(panel, id) {
    const values = [...latestBy(panel, id).values()];
    return values.length ? Math.max(...values) : null;
  }

  // src/model/units.ts
  function compact(v) {
    const a = Math.abs(v);
    if (a >= 1e9) return `${(v / 1e9).toFixed(a >= 1e10 ? 0 : 1)}G`;
    if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
    if (a >= 1e4) return `${Math.round(v / 1e3)}k`;
    if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
    if (a >= 10 || v === Math.round(v)) return String(Math.round(v));
    if (a < 0.1) return String(Number(v.toPrecision(2)));
    return v.toFixed(a >= 1 ? 1 : 2);
  }
  function size(v) {
    const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
    let i = 0;
    while (Math.abs(v) >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }
    return `${i === 0 ? Math.round(v) : v.toFixed(Math.abs(v) >= 100 ? 0 : 1)} ${units[i]}`;
  }
  function fmt(v, unit) {
    if (v === null || v === void 0 || !Number.isFinite(v)) return "—";
    switch (unit) {
      case "bytes":
        return size(v);
      case "bytes/s":
        return `${size(v)}/s`;
      case "percent":
        return `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
      case "ops/s":
        return `${compact(v)}/s`;
      case "seconds":
        return v < 1 ? `${Math.round(v * 1e3)} ms` : `${v.toFixed(1)} s`;
      default:
        return compact(v);
    }
  }
  function percent(part, whole) {
    if (!(whole > 0)) return 0;
    return Math.max(0, Math.min(100, part / whole * 100));
  }
  function plural(n, word, many = `${word}s`) {
    return `${n} ${n === 1 ? word : many}`;
  }

  // node_modules/@k8sdockside/plugin-sdk/dom.js
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) {
      if (value === void 0 || value === false) continue;
      if (name === "class") node.className = String(value);
      else if (name === "text") node.textContent = String(value);
      else node.setAttribute(name, String(value));
    }
    append(node, children);
    return node;
  }
  function button(label, onClick, attrs = {}) {
    const node = el("button", { type: "button", ...attrs }, label);
    node.addEventListener("click", onClick);
    return node;
  }
  function replace(parent, ...children) {
    parent.replaceChildren();
    append(parent, children);
  }
  function byId(id) {
    const node = document.getElementById(id);
    if (!node) throw new Error(`the page has no #${id}`);
    return node;
  }
  function svg(markup, className = "icon") {
    const holder = document.createElement("span");
    holder.innerHTML = markup;
    const node = holder.firstElementChild;
    if (!node) throw new Error("svg() was given no element");
    node.setAttribute("class", className);
    return node;
  }
  function append(parent, children) {
    for (const child of children) {
      if (child === null || child === void 0 || child === false) continue;
      parent.append(child);
    }
  }

  // src/ui/dom.ts
  function svgEl(tag, attrs = {}, ...children) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    for (const child of children) node.append(typeof child === "string" ? document.createTextNode(child) : child);
    return node;
  }

  // src/ui/absent.ts
  function absent(estate) {
    if (estate.components.length || estate.services.some((s) => roleOf(s.metadata.labels))) return null;
    return el(
      "section",
      { class: "card" },
      el("h2", {}, "VictoriaMetrics is not in this cluster"),
      el("p", { class: "note" }, "No Deployment, StatefulSet, DaemonSet or Service here carries the labels its operator or its Helm charts set. If VictoriaMetrics runs outside this cluster, the app’s own graphs still work: set its address under Metrics in this cluster’s settings in the sidebar."),
      el("p", {}, button("How to install it", () => void k8sdockside.openUrl("https://docs.victoriametrics.com/helm/victoria-metrics-k8s-stack/"), { class: "btn" }))
    );
  }

  // src/ui/ask.ts
  function has(estate, role, name) {
    return estate.services.some((s) => roleOf(s.metadata.labels) === role && (!name || s.metadata.labels?.["app.kubernetes.io/name"] === name));
  }
  async function get(service, path, query) {
    if (!k8sdockside.services) throw new Error("This version of K8s Dockside cannot ask services in the cluster.");
    const answer = await k8sdockside.services.get({ service, path, ...query ? { query } : {} });
    if (answer.status < 200 || answer.status > 299) throw new Error(`${answer.service} answered ${answer.status}: ${answer.body.slice(0, 200)}`);
    try {
      return { body: JSON.parse(answer.body), from: answer.service };
    } catch {
      throw new Error(`${answer.service} did not answer with JSON. The answer may be larger than the 8 MiB the app reads.`);
    }
  }
  function askTargets(estate) {
    if (has(estate, "agent")) return get("agent", "/api/v1/targets", { state: "active" });
    if (has(estate, "single")) return get("single", "/api/v1/targets", { state: "active" });
    return Promise.reject(new Error("This cluster has no vmagent, and no single server that could scrape by itself."));
  }

  // src/ui/icons.ts
  var wrap = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  var ICONS = {
    disk: wrap('<ellipse cx="12" cy="5.5" rx="7.5" ry="2.5"/><path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13"/><path d="M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5"/>'),
    pull: wrap('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19h16"/>'),
    target: wrap('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 12h.01"/>'),
    bell: wrap('<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 21h4"/>'),
    activity: wrap('<path d="M3 12h4l3-8 4 16 3-8h4"/>'),
    server: wrap('<path d="M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01"/>'),
    rule: wrap('<path d="M5 3h14v18H5z"/><path d="M9 8h6M9 12h6M9 16h3"/>'),
    alert: wrap('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>'),
    check: wrap('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'),
    info: wrap('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'),
    clock: wrap('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    flow: wrap('<path d="M3 6h4c5 0 5 12 10 12h4"/><path d="M3 18h4c2.5 0 3.5-3 4.5-6"/><path d="M14 8c.9-1.3 1.9-2 3-2h4"/>'),
    chart: wrap('<path d="M3 3v18h18"/><path d="m7 15 4-5 3 3 5-6"/>'),
    gauge: wrap('<path d="M4 17a8 8 0 1 1 16 0"/><path d="m12 17 4-5"/>'),
    search: wrap('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
    bolt: wrap('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'),
    layers: wrap('<path d="M12 3 2 8l10 5 10-5z"/><path d="m2 13 10 5 10-5"/><path d="m2 17.5 10 5 10-5" opacity=".5"/>')
  };

  // src/ui/parts.ts
  function icon(name, className = "ico") {
    return svg(ICONS[name], className);
  }
  function swatch(color) {
    return el("span", { class: `swatch c-${color}`, "aria-hidden": "true" });
  }
  function clickable(node, onPick, label = "") {
    node.classList.add("pick");
    node.setAttribute("role", "button");
    node.setAttribute("tabindex", "0");
    if (label) node.setAttribute("aria-label", label);
    node.addEventListener("click", onPick);
    node.addEventListener("keydown", (event) => {
      const key = event.key;
      if (key === "Enter" || key === " ") {
        event.preventDefault();
        onPick();
      }
    });
    return node;
  }
  function openName(label, ref, className = "link-name") {
    if (!ref) return el("span", { class: className }, label);
    const node = el("button", { type: "button", class: className, title: `Open ${label}` }, label);
    node.addEventListener("click", (e) => {
      e.stopPropagation();
      void k8sdockside.open(ref);
    });
    return node;
  }
  function heading(title, note, ...extra) {
    return el(
      "header",
      { class: "page-head" },
      el("img", { class: "mark", src: "logo.svg", alt: "", width: 30, height: 30 }),
      el("div", { class: "page-title" }, el("h1", {}, title), note ? el("p", { class: "note" }, note) : null),
      el("div", { class: "spacer" }),
      ...extra
    );
  }
  function stat(opts) {
    const tile = el(
      "div",
      { class: `stat${opts.color !== void 0 ? ` c-${opts.color}` : ""}` },
      el("div", { class: "stat-top" }, el("span", { class: "stat-icon" }, icon(opts.icon)), el("span", { class: "stat-label" }, opts.label)),
      el("div", { class: `stat-value${opts.tone ? ` tone-${opts.tone}` : ""}` }, opts.value),
      opts.note ? el("div", { class: "stat-note" }, opts.note) : null,
      opts.extra ?? null
    );
    if (opts.onPick) clickable(tile, opts.onPick, opts.label);
    return tile;
  }
  function card(title, note, body, options = {}) {
    return el(
      "section",
      { class: `card ${options.className ?? ""}`.trim() },
      el(
        "div",
        { class: "card-head" },
        el("div", { class: "card-titles" }, el("h2", {}, options.icon ? icon(options.icon, "ico h2-ico") : null, title), note ? el("p", { class: "note" }, note) : null),
        options.actions ? el("div", { class: "card-actions" }, ...options.actions) : null
      ),
      ...body
    );
  }
  function nothing(message2, iconName = "info") {
    return el("div", { class: "empty" }, icon(iconName), el("span", {}, message2));
  }
  function segments(parts, whole = parts.reduce((n, p) => n + p.value, 0), className = "seg") {
    const bar = el("div", { class: className });
    for (const part of parts) {
      if (part.value <= 0) continue;
      const piece = el("span", { class: `seg-part ${part.color !== void 0 ? `c-${part.color}` : `t-${part.tone || "none"}`}`, title: part.title ?? part.label });
      piece.style.flexBasis = `${percent(part.value, whole)}%`;
      bar.append(piece);
    }
    return bar;
  }
  function segmented(options, current, onPick, aria = "") {
    const group = el("div", { class: "segmented", role: "radiogroup", ...aria ? { "aria-label": aria } : {} });
    for (const option of options) {
      const b = el("button", { type: "button", class: option.value === current ? "on" : "", role: "radio", "aria-checked": option.value === current ? "true" : "false" }, option.label);
      b.addEventListener("click", () => {
        for (const other of group.querySelectorAll("button")) {
          other.classList.remove("on");
          other.setAttribute("aria-checked", "false");
        }
        b.classList.add("on");
        b.setAttribute("aria-checked", "true");
        onPick(option.value);
      });
      group.append(b);
    }
    return group;
  }
  function barList(rows, format) {
    const max = Math.max(1, ...rows.map((r) => r.value));
    const list2 = el("ul", { class: "bars" });
    for (const row of rows) {
      const track = el("div", { class: "bar-track" });
      if (row.parts && row.parts.length > 0) {
        const inner = segments(row.parts, row.value, "seg bar-seg");
        inner.style.width = `${percent(row.value, max)}%`;
        track.append(inner);
      } else {
        const fill = el("span", { class: `bar-fill ${row.color !== void 0 ? `c-${row.color}` : `t-${row.tone || "info"}`}` });
        fill.style.width = `${Math.max(row.value > 0 ? 1 : 0, percent(row.value, max))}%`;
        track.append(fill);
      }
      const item = el(
        "li",
        { class: "bar-row" },
        el("span", { class: "bar-label" }, row.color !== void 0 ? swatch(row.color) : null, el("span", { class: "bar-name" }, row.label), row.note ? el("span", { class: "bar-note" }, row.note) : null),
        track,
        el("span", { class: "bar-value" }, format(row.value))
      );
      if (row.onPick) clickable(item, row.onPick, row.label);
      list2.append(item);
    }
    return list2;
  }

  // src/ui/charts.ts
  function formatter(unit) {
    return (n) => fmt(n, unit);
  }
  function niceScale(max, ticks = 4, unit = "") {
    if (!(max > 0)) return { max: 1, step: 0.25 };
    if (unit === "bytes" || unit === "bytes/s") {
      const exp = Math.floor(Math.log(max) / Math.log(1024));
      const base = 1024 ** Math.max(0, exp);
      const raw2 = max / base / ticks;
      const nice2 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024].find((n) => n >= raw2) ?? raw2;
      const step2 = nice2 * base;
      return { max: step2 * Math.ceil(max / step2), step: step2 };
    }
    const raw = max / ticks;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const norm = raw / mag;
    const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
    const step = nice * mag;
    return { max: step * Math.ceil(max / step), step };
  }
  function timeLabel(t, span) {
    const d = new Date(t);
    if (k8sdockside.format) return span <= 2 * 864e5 ? k8sdockside.format.time(t) : k8sdockside.format.day(t);
    if (span <= 2 * 864e5) return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    if (span <= 120 * 864e5) return d.toLocaleDateString(void 0, { month: "short", day: "numeric" });
    return d.toLocaleDateString(void 0, { month: "short", year: "numeric" });
  }
  function fullTime(t, span) {
    const d = new Date(t);
    if (k8sdockside.format) return k8sdockside.format.dateTime(t);
    return span <= 2 * 864e5 ? d.toLocaleTimeString(void 0, { hour: "2-digit", minute: "2-digit" }) : d.toLocaleString(void 0, { dateStyle: "medium", timeStyle: "short" });
  }
  function responsive(host, draw) {
    let last = -1;
    const paint = () => {
      const width = Math.round(host.clientWidth) || 640;
      if (width === last) return;
      last = width;
      replace(host, draw(width));
    };
    paint();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => paint()).observe(host);
    else setTimeout(paint, 0);
    return host;
  }
  var PAD = { top: 12, right: 14, bottom: 26, left: 58 };
  function timeChart(opts) {
    const host = el("div", { class: "tchart" });
    const height = opts.height ?? 220;
    const fmt2 = formatter(opts.unit);
    const n = opts.times.length;
    if (n < 2 || opts.series.length === 0) {
      host.append(el("div", { class: "chart-empty" }, opts.empty ?? "Nothing to draw yet."));
      return host;
    }
    const tops = [];
    const bottoms = [];
    const running = new Array(n).fill(0);
    for (const s of opts.series) {
      if (opts.stacked) {
        bottoms.push([...running]);
        const top = s.values.map((v, i) => running[i] = (running[i] ?? 0) + (v ?? 0));
        tops.push(top);
      } else {
        bottoms.push(new Array(n).fill(0));
        tops.push(s.values);
      }
    }
    const peak = Math.max(0, ...tops.flat().filter((v) => v !== null));
    const scale = niceScale(peak * 1.05, 4, opts.unit);
    const t0 = opts.times[0] ?? 0;
    const t1 = opts.times[n - 1] ?? 1;
    const span = Math.max(1, t1 - t0);
    const legend = opts.series.length > 1 ? el("ul", { class: "chart-legend" }, ...opts.series.map((s) => el("li", {}, swatch(s.color), el("span", {}, s.name), el("strong", { class: "legend-last" }, fmt2(lastValue(s.values) ?? 0))))) : null;
    const plot = el("div", { class: "tchart-plot" });
    plot.style.height = `${height}px`;
    host.append(plot);
    if (legend) host.append(legend);
    responsive(plot, (width) => {
      const W = width;
      const H = height;
      const iw = Math.max(10, W - PAD.left - PAD.right);
      const ih = H - PAD.top - PAD.bottom;
      const x = (t) => PAD.left + (t - t0) / span * iw;
      const y = (v) => PAD.top + ih - v / scale.max * ih;
      const root = svgEl("svg", { width: W, height: H, class: "tchart-svg", role: "img", "aria-label": opts.series.map((s) => `${s.name} ${fmt2(lastValue(s.values) ?? 0)}`).join(", ") });
      for (let v = 0; v <= scale.max + scale.step / 2; v += scale.step) {
        root.append(svgEl("line", { x1: PAD.left, x2: W - PAD.right, y1: y(v), y2: y(v), class: v === 0 ? "axis" : "grid" }));
        root.append(svgEl("text", { x: PAD.left - 8, y: y(v) + 3.5, class: "tick", "text-anchor": "end" }, fmt2(v)));
      }
      const xticks = Math.max(2, Math.min(6, Math.floor(iw / 110)));
      for (let i = 0; i <= xticks; i++) {
        const t = t0 + span * i / xticks;
        root.append(svgEl("text", { x: x(t), y: H - 7, class: "tick", "text-anchor": i === 0 ? "start" : i === xticks ? "end" : "middle" }, timeLabel(t, span)));
      }
      opts.series.forEach((s, si) => {
        const top = tops[si] ?? [];
        const bottom = bottoms[si] ?? [];
        for (const run of runs(top)) {
          const line = run.map((i) => `${x(opts.times[i] ?? 0).toFixed(1)},${y(top[i] ?? 0).toFixed(1)}`);
          const base = [...run].reverse().map((i) => `${x(opts.times[i] ?? 0).toFixed(1)},${y(bottom[i] ?? 0).toFixed(1)}`);
          root.append(svgEl("path", { d: `M${line.join("L")}L${base.join("L")}Z`, class: `area c-${s.color}${opts.stacked ? " stacked" : ""}` }));
          root.append(svgEl("path", { d: `M${line.join("L")}`, class: `line c-${s.color}`, fill: "none" }));
        }
      });
      const cross = svgEl("line", { y1: PAD.top, y2: PAD.top + ih, class: "cross", visibility: "hidden" });
      root.append(cross);
      const marks = opts.series.map((s) => {
        const m = svgEl("circle", { r: 4.5, class: `mark c-${s.color}`, visibility: "hidden" });
        root.append(m);
        return m;
      });
      const tip = el("div", { class: "tip", hidden: true });
      const hit = svgEl("rect", { x: PAD.left, y: PAD.top, width: iw, height: ih, class: "hit", tabindex: 0, "aria-label": "Chart: hover or use the arrow keys to read values" });
      root.append(hit);
      let index = n - 1;
      const show = (i) => {
        index = Math.max(0, Math.min(n - 1, i));
        const t = opts.times[index] ?? 0;
        const cx = x(t);
        cross.setAttribute("x1", String(cx));
        cross.setAttribute("x2", String(cx));
        cross.setAttribute("visibility", "visible");
        let total = 0;
        const rows = [];
        opts.series.forEach((s, si) => {
          const v = s.values[index];
          const top = tops[si]?.[index];
          const m = marks[si];
          if (m && top !== null && top !== void 0 && v !== null && v !== void 0) {
            m.setAttribute("cx", String(cx));
            m.setAttribute("cy", String(y(top)));
            m.setAttribute("visibility", "visible");
          } else m?.setAttribute("visibility", "hidden");
          total += v ?? 0;
          rows.push(el("div", { class: "tip-row" }, swatch(s.color), el("span", { class: "tip-name" }, s.name), el("strong", {}, v === null || v === void 0 ? "no data" : fmt2(v))));
        });
        rows.reverse();
        replace(
          tip,
          el("div", { class: "tip-time" }, fullTime(t, span)),
          ...rows,
          opts.stacked && opts.series.length > 1 ? el("div", { class: "tip-row tip-total" }, el("span", { class: "tip-name" }, opts.totalLabel ?? "Total"), el("strong", {}, fmt2(total))) : null
        );
        tip.hidden = false;
        const left = cx + 14;
        tip.style.left = `${left + 190 > W ? cx - 14 - 190 : left}px`;
        tip.style.top = `${PAD.top}px`;
      };
      const hide = () => {
        tip.hidden = true;
        cross.setAttribute("visibility", "hidden");
        for (const m of marks) m.setAttribute("visibility", "hidden");
      };
      hit.addEventListener("mousemove", (event) => {
        const box = hit.getBoundingClientRect?.();
        const px = event.clientX - (box?.left ?? 0);
        const t = t0 + px / iw * span;
        show(nearest(opts.times, t));
      });
      hit.addEventListener("mouseleave", hide);
      hit.addEventListener("focus", () => show(index));
      hit.addEventListener("blur", hide);
      hit.addEventListener("keydown", (event) => {
        const key = event.key;
        if (key === "ArrowLeft" || key === "ArrowRight") {
          event.preventDefault();
          show(index + (key === "ArrowLeft" ? -1 : 1) * Math.max(1, Math.round(n / 48)));
        }
      });
      return el("div", { class: "tchart-frame" }, root, tip);
    });
    return host;
  }
  function lastValue(values) {
    for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null && values[i] !== void 0) return values[i] ?? null;
    return null;
  }
  function runs(values) {
    const out = [];
    let current = [];
    values.forEach((v, i) => {
      if (v === null || v === void 0) {
        if (current.length) out.push(current);
        current = [];
      } else current.push(i);
    });
    if (current.length) out.push(current);
    return out.filter((r) => r.length > 0);
  }
  function nearest(times, t) {
    let best = 0;
    let gap = Infinity;
    times.forEach((time, i) => {
      const d = Math.abs(time - t);
      if (d < gap) {
        gap = d;
        best = i;
      }
    });
    return best;
  }
  function fromPrometheus(chart, name = (s) => s) {
    const all = /* @__PURE__ */ new Set();
    for (const s of chart.series) for (const p of s.points) all.add(p.t);
    const times = [...all].sort((a, b) => a - b);
    const index = new Map(times.map((t, i) => [t, i]));
    const series = chart.series.slice(0, 8).map((s, si) => {
      const values = new Array(times.length).fill(null);
      for (const p of s.points) {
        const i = index.get(p.t);
        if (i !== void 0 && Number.isFinite(p.v)) values[i] = p.v;
      }
      const color = s.name === VM ? 0 : s.name === PROM ? 1 : si;
      return { name: name(s.name) || chart.label, color, values };
    });
    return { times: times.map((t) => t * 1e3), series };
  }

  // src/ui/graphs.ts
  function graph(panel, id, opts = {}) {
    const chart = chartOf(panel, id);
    const unit = chart?.unit ?? "";
    const both = latestBy(panel, id);
    const drawn = [...both].filter(([name]) => opts.keep?.(name) ?? true).map(([, v]) => v);
    const versus = both.has(VM) || both.has(PROM);
    const now = opts.now === "none" ? null : versus ? latest(panel, id, VM) : opts.now === "max" ? latestMax(panel, id) : opts.keep ? drawn.length ? drawn.reduce((a, b) => a + b, 0) : null : latest(panel, id);
    const head = el(
      "div",
      { class: "metric-head" },
      el("span", { class: "metric-title" }, opts.title ?? chart?.label ?? id),
      now === null ? null : el("span", { class: "metric-now" }, unit === "" ? now.toFixed(2) : fmt(now, unit))
    );
    const box = el("article", { class: "metric" }, head, chart?.description ? el("p", { class: "metric-desc" }, chart.description) : null);
    if (!chart) {
      box.append(el("div", { class: "chart-empty" }, panel ? "No answer." : "Reading…"));
      return box;
    }
    const kept = opts.keep ? { ...chart, series: chart.series.filter((s) => opts.keep?.(s.name)) } : chart;
    const { times, series } = fromPrometheus(kept, opts.name);
    box.append(timeChart({ times, series, unit, stacked: opts.stacked ?? false, height: opts.height ?? 170, empty: chart.error || "No samples in this range." }));
    return box;
  }
  function graphs(...cards) {
    return el("div", { class: `metrics${cards.length % 3 === 0 ? " metrics-3" : ""}` }, ...cards);
  }
  function noGraphs(panel, error) {
    if (!panel) return error ? nothing(`The graphs could not be read: ${error}`, "alert") : null;
    if (answered(panel)) return null;
    return nothing(panel.source.error ? `The app could not look for a metrics source: ${panel.source.error}` : "No metrics source was found, so there are no graphs. Set one under this cluster’s settings in the sidebar.", "alert");
  }
  function wrongSource(panel) {
    if (!answered(panel) || latest(panel, "samples-ingested", VM) !== null || latest(panel, "head-series", VM) !== null) return null;
    return nothing(
      `The graphs are read from ${panel?.source.describe}, which holds no metrics about VictoriaMetrics itself. If that is not your VictoriaMetrics, choose it under Metrics in this cluster’s settings in the sidebar. If it is, have vmagent scrape the VictoriaMetrics components.`,
      "alert"
    );
  }

  // src/ui/page.ts
  var RANGES = [
    { minutes: 60, label: "1h" },
    { minutes: 360, label: "6h" },
    { minutes: 1440, label: "24h" },
    { minutes: 10080, label: "7d" }
  ];
  function message(err) {
    return err instanceof Error ? err.message : String(err);
  }
  function every(ms, body) {
    const run = async () => {
      if (document.visibilityState === "hidden") {
        document.addEventListener("visibilitychange", () => void run(), { once: true });
        return;
      }
      await body().catch(() => void 0);
      setTimeout(() => void run(), ms);
    };
    void run();
  }
  async function readEstate(want = [...CR_KINDS]) {
    const workloads = ["deployments", "statefulsets", "daemonsets"];
    const [services, lists, objects] = await Promise.all([
      // Not optional: without services there is nothing to say, and an error
      // beats a page claiming VictoriaMetrics is not here.
      k8sdockside.list({ kind: "services" }),
      Promise.all(workloads.map(async (kind) => componentsFrom(kind, await k8sdockside.list({ kind }).catch(() => [])))),
      Promise.all(want.map(async (plural2) => [plural2, await k8sdockside.list({ kind: crd(plural2) }).catch(() => null)]))
    ]);
    const resources = {};
    for (const [plural2, items] of objects) if (items) resources[plural2] = items;
    return { components: sortComponents(lists.flat()), resources, services };
  }
  var ALL_KINDS = [...CR_KINDS, ...SCRAPE_KINDS, "vmrules"];
  function start(opts) {
    const body = byId("body");
    void (async () => {
      let ctx;
      try {
        ctx = await k8sdockside.ready();
      } catch (err) {
        replace(body, failure(message(err)));
        return;
      }
      let shown = "";
      const state = { ctx, estate: null, panel: null, minutes: 360, errors: /* @__PURE__ */ new Map(), draw: () => void 0 };
      const kept = await k8sdockside.storage?.get("range").catch(() => null);
      if (RANGES.some((r) => r.minutes === kept)) state.minutes = kept;
      const loadPanel = async () => {
        const minutes = state.minutes;
        try {
          const panel = await k8sdockside.charts({ minutes });
          if (minutes !== state.minutes) return;
          state.panel = panel;
          state.errors.delete("graphs");
        } catch (err) {
          state.errors.set("graphs", message(err));
        }
        state.draw();
      };
      const controls = segmented(
        RANGES.map((r) => ({ value: String(r.minutes), label: r.label })),
        String(state.minutes),
        (value) => {
          state.minutes = Number(value);
          void k8sdockside.storage?.set("range", state.minutes).catch(() => void 0);
          void loadPanel();
        },
        "Time range of the graphs"
      );
      state.draw = () => {
        try {
          replace(byId("head"), opts.head(state, controls));
          if (!state.estate) {
            const why2 = state.errors.get("cluster");
            if (why2) replace(body, failure(why2));
            return;
          }
          if (shown && body.querySelector(".tip:not([hidden])")) return;
          const at = window.scrollY;
          const focused = document.activeElement;
          opts.draw(state, body);
          shown = "yes";
          window.scrollTo(0, at);
          if (focused instanceof HTMLElement && focused !== document.activeElement && body.contains(focused)) focused.focus();
        } catch (err) {
          replace(body, failure(message(err)));
        }
      };
      state.draw();
      let drawn = "";
      let own = "";
      const settle = () => {
        const now = `${signature(state)}|${own}`;
        if (now === drawn) return;
        drawn = now;
        state.draw();
      };
      every(2e4, async () => {
        try {
          state.estate = await readEstate(opts.kinds);
          state.errors.delete("cluster");
        } catch (err) {
          state.errors.set("cluster", message(err));
        }
        settle();
        if (opts.extra && state.estate) {
          own = await opts.extra(state);
          settle();
        }
      });
      every(45e3, loadPanel);
      k8sdockside.on("datetime", () => state.draw());
    })();
  }
  function signature(state) {
    const e = state.estate;
    const objects = Object.entries(e?.resources ?? {}).map(([k, list2]) => `${k}:${(list2 ?? []).map((o) => `${o.metadata.uid}@${o.metadata.resourceVersion}`).join()}`);
    return JSON.stringify([e?.components, objects, [...state.errors]]);
  }
  function failure(text) {
    return el("div", { class: "failure" }, el("strong", {}, "That did not work. "), text);
  }

  // src/pages/ingestion.ts
  var found = null;
  var why = "";
  var KIND_LABEL = { vmservicescrapes: "Service scrapes", vmpodscrapes: "Pod scrapes", vmnodescrapes: "Node scrapes", vmstaticscrapes: "Static scrapes", vmprobes: "Probes", vmscrapeconfigs: "Scrape configs" };
  function squares(list2) {
    const board = el("div", { class: "pools" });
    for (const pool of pools(list2)) {
      const cells = el("div", { class: "squares" });
      const order = { down: 0, unknown: 1, up: 2 };
      for (const t of [...pool.targets].sort((a, b) => order[a.health] - order[b.health])) {
        const tone = t.health === "up" ? "ok" : t.health === "down" ? "error" : "none";
        cells.append(el("span", { class: `square t-${tone}`, title: `${t.instance}
${t.health}${t.error ? `: ${t.error}` : ` · ${compact(t.samples)} samples in ${fmt(t.seconds, "seconds")}`}` }));
      }
      board.append(el("div", {}, el("div", { class: "pool-head" }, el("span", { class: "pool-name", title: pool.name }, pool.name), el("span", { class: `pool-count${pool.down ? " tone-error" : ""}` }, `${pool.up} / ${pool.targets.length}`)), cells));
    }
    return board;
  }
  function downTable(list2) {
    const down = list2.filter((t) => t.health === "down");
    if (!down.length) return null;
    const rows = down.slice(0, 50).map((t) => el("tr", {}, el("td", { class: "wrap" }, el("strong", {}, t.instance), el("div", { class: "faint mono" }, t.url)), el("td", { class: "wrap" }, el("div", {}, explainScrape(t.error) || "The scrape failed."), el("div", { class: "faint mono" }, t.error || "no error given"))));
    return card(`Why ${plural(down.length, "target is", "targets are")} down`, "What the error means, and the error as vmagent wrote it.", [el("div", { class: "table-wrap" }, el("table", { class: "data" }, el("thead", {}, el("tr", {}, el("th", {}, "Target"), el("th", {}, "Why"))), el("tbody", {}, ...rows))), down.length > 50 ? el("p", { class: "note" }, `+ ${down.length - 50} more`) : null], { icon: "alert" });
  }
  start({
    kinds: ["vmagents", ...SCRAPE_KINDS],
    head: (_state, controls) => heading("Ingestion & targets", "What is scraped, what is not, and how it reaches the storage.", controls),
    extra: async (state) => {
      try {
        const answer = await askTargets(state.estate);
        found = { list: targets(answer.body), from: answer.from };
        why = "";
      } catch (err) {
        why = message(err);
      }
      return JSON.stringify([why, found?.list.map((t) => [t.instance, t.pool, t.health, t.error])]);
    },
    draw: (state, body) => {
      const { estate, panel } = state;
      if (!estate) return;
      const gone = absent(estate);
      if (gone) {
        replace(body, gone);
        return;
      }
      const list2 = found?.list ?? [];
      const down = list2.filter((t) => t.health === "down").length;
      const none = noGraphs(panel, state.errors.get("graphs"));
      const queue = latest(panel, "vm-agent-queue");
      const dropped = latest(panel, "vm-agent-trouble", "blocks dropped");
      const top = pools(list2).sort((a, b) => b.samples - a.samples).slice(0, 10).filter((p) => p.samples > 0);
      const slow = [...list2].filter((t) => t.health === "up").sort((a, b) => b.seconds - a.seconds).slice(0, 10);
      const agents = having(estate, "agent").reduce((n, c) => n + c.want, 0);
      const scrapes = SCRAPE_KINDS.filter((k) => estate.resources[k]);
      const broken = scrapes.flatMap((k) => (estate.resources[k] ?? []).filter((o) => o.status?.updateStatus === "failed").map((o) => ({ o, kind: crd(k) })));
      replace(
        body,
        none ?? wrongSource(panel),
        el(
          "section",
          { class: "stats" },
          stat({ icon: "target", label: "Targets up", value: found ? `${list2.filter((t) => t.health === "up").length} / ${list2.length}` : "—", note: down ? `${down} down` : "every target answering", tone: down ? "error" : found ? "ok" : "", color: 0 }),
          stat({ icon: "pull", label: "Scraped", value: fmt(latest(panel, "vm-agent-flow", "scraped"), "ops/s"), note: "samples per second", color: 0 }),
          stat({ icon: "activity", label: "Written to storage", value: fmt(latest(panel, "samples-ingested", VM), "ops/s"), note: "samples per second", color: 0 }),
          stat({ icon: "layers", label: "Waiting to be sent", value: fmt(queue, "bytes"), note: "should hover near zero", tone: queue === null ? "" : queue > 50 * 1024 * 1024 ? "warn" : "ok", color: 0 }),
          stat({ icon: "alert", label: "Dropped", value: fmt(dropped, "ops/s"), note: "blocks lost for good", tone: dropped === null ? "" : dropped > 0 ? "error" : "ok", color: 0 })
        ),
        card(
          "Every target",
          found ? `One square each, grouped by what scrapes it. Hover one for its address and last scrape. As ${found.from} sees them${agents > 1 ? ": one of several vmagents, so targets that only the others scrape are missing" : ""}.` : "",
          [found ? list2.length ? squares(list2) : nothing("vmagent has no targets. Check that its scrape selectors match your scrape objects.") : why ? nothing(`The targets could not be read. ${why}`, "alert") : nothing("Asking…", "clock")],
          { icon: "target" }
        ),
        downTable(list2),
        none ? null : graphs(graph(panel, "vm-agent-flow", { now: "none" }), graph(panel, "vm-agent-queue"), graph(panel, "vm-agent-trouble"), graph(panel, "vm-protocols", { stacked: true }), graph(panel, "targets-up-by-job", { title: "Targets up by job" }), graph(panel, "targets-down")),
        el("div", { class: "gap" }),
        list2.length ? el(
          "div",
          { class: "grid grid-2" },
          card("Who sends the most", "Samples per scrape, by what scrapes them.", [barList(top.map((p) => ({ label: p.name, value: p.samples, color: 0 })), compact)], { icon: "chart" }),
          card("Slowest to answer", "How long the last scrape took. A scrape that takes longer than its timeout is lost.", [barList(slow.map((t) => ({ label: t.instance, value: t.seconds * 1e3, tone: t.seconds > 5 ? "warn" : "info" })), (ms) => fmt(ms / 1e3, "seconds"))], { icon: "clock" })
        ) : null,
        scrapes.length ? card(
          "What tells vmagent to scrape",
          "",
          [
            barList(scrapes.map((k) => ({ label: KIND_LABEL[k], value: estate.resources[k]?.length ?? 0, color: 0, onPick: () => void k8sdockside.openView(k) })), String),
            broken.length ? el("ul", { class: "issues spaced" }, ...broken.map(({ o, kind }) => clickable(el("li", { class: "issue bare t-warn" }, el("div", { class: "issue-title" }, `${o.metadata.name} is not in use`), el("div", { class: "issue-detail" }, o.status?.reason || "The operator gave no reason.")), () => void k8sdockside.open({ kind, namespace: o.metadata.namespace ?? "", name: o.metadata.name })))) : null,
            (estate.resources.vmagents ?? []).length ? el("p", { class: "note" }, "Selected by ", ...(estate.resources.vmagents ?? []).flatMap((o, i) => [i ? ", " : "", openName(o.metadata.name, { kind: crd("vmagents"), namespace: o.metadata.namespace ?? "", name: o.metadata.name })]), ".") : null
          ],
          { icon: "rule" }
        ) : null
      );
    }
  });
})();
