// Built by k8sdockside-plugin from src/ -- edit the TypeScript there, not this file.
"use strict";
(() => {
  // src/model/apis.ts
  var dict = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
  var list = (v) => Array.isArray(v) ? v.map(dict) : [];
  var num = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
  var str = (v) => typeof v === "string" ? v : "";
  function ruleGroups(raw) {
    return list(dict(dict(raw).data).groups).map((g) => {
      const rules = list(g.rules).map((r) => ({
        name: str(r.name),
        group: str(g.name),
        type: r.type === "recording" ? "recording" : "alerting",
        state: str(r.state),
        ok: !str(r.lastError) && str(r.health) !== "err",
        error: str(r.lastError),
        query: str(r.query),
        seconds: num(r.evaluationTime),
        samples: num(r.lastSamples),
        severity: str(dict(r.labels).severity),
        active: Array.isArray(r.alerts) ? r.alerts.length : 0
      }));
      return { name: str(g.name), file: str(g.file), interval: num(g.interval), rules, seconds: rules.reduce((n, r) => n + r.seconds, 0) };
    });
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
  function labelsIn(name) {
    const out = {};
    for (const part of name.split(", ")) {
      const i = part.indexOf("=");
      if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
    }
    return out;
  }
  var ALWAYS_ON = /* @__PURE__ */ new Set(["Watchdog", "InfoInhibitor"]);
  var RANK = { critical: 0, error: 0, high: 0, page: 0, warning: 1, warn: 1, medium: 1, info: 2, low: 2, none: 3, "": 3 };
  function severityRank(s) {
    return RANK[s.toLowerCase()] ?? 2.5;
  }
  function severityTone(s) {
    const r = severityRank(s);
    return r === 0 ? "error" : r === 1 ? "warn" : r === 2 ? "info" : "none";
  }
  function runs(points, step) {
    const out = [];
    for (const p of points) {
      const cur = out[out.length - 1];
      if (cur && p.t - cur.end <= step * 1.5) cur.end = p.t;
      else out.push({ start: p.t, end: p.t });
    }
    return out;
  }
  function lanes(panel) {
    const step = stepOf(panel);
    const now = nowOf(panel);
    const by = /* @__PURE__ */ new Map();
    for (const s of chartOf(panel, "alerts-active")?.series ?? []) {
      const l = labelsIn(s.name);
      if (!l.alertname) continue;
      const key = `${l.alertname}|${l.namespace ?? ""}`;
      let lane = by.get(key);
      if (!lane) by.set(key, lane = { alertname: l.alertname, namespace: l.namespace ?? "", severity: "", firing: [], pending: [], state: "", since: 0, last: 0 });
      lane.severity ||= l.severity ?? "";
      (l.alertstate === "firing" ? lane.firing : lane.pending).push(...runs(s.points, step));
    }
    for (const lane of by.values()) {
      lane.firing.sort((a, b) => a.start - b.start);
      lane.pending.sort((a, b) => a.start - b.start);
      const f = lane.firing[lane.firing.length - 1];
      const p = lane.pending[lane.pending.length - 1];
      if (f && now - f.end <= step * 1.5) [lane.state, lane.since] = ["firing", f.start];
      else if (p && now - p.end <= step * 1.5) [lane.state, lane.since] = ["pending", p.start];
      lane.last = Math.max(f?.end ?? 0, p?.end ?? 0);
    }
    const order = { firing: 0, pending: 1, "": 2 };
    return [...by.values()].sort((a, b) => order[a.state] - order[b.state] || severityRank(a.severity) - severityRank(b.severity) || b.last - a.last || a.alertname.localeCompare(b.alertname));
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
  function duration(seconds) {
    const s = Math.max(0, Math.round(seconds));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 48) return `${h}h${m % 60 ? ` ${m % 60}m` : ""}`;
    return `${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ""}`;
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
  function askRules(estate) {
    if (has(estate, "alert", "vmalert")) return get("alert", "/api/v1/rules");
    if (has(estate, "alert")) return get("alert-chart", "/api/v1/rules");
    return Promise.reject(new Error("This cluster has no vmalert."));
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
  function dot(tone) {
    return el("span", { class: `dot t-${tone || "none"}`, "aria-hidden": "true" });
  }
  function swatch(color) {
    return el("span", { class: `swatch c-${color}`, "aria-hidden": "true" });
  }
  function pill(text, tone = "", title = "") {
    return el("span", { class: `pill t-${tone || "none"}`, ...title ? { title } : {} }, text);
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
  function donut(parts, options = { centre: "", unit: "" }) {
    const total = parts.reduce((n, p) => n + p.value, 0);
    const R = 52;
    const STROKE = 14;
    const C = 2 * Math.PI * R;
    const gap = parts.filter((p) => p.value > 0).length > 1 ? 2.5 : 0;
    const drawing = svgEl("svg", { viewBox: "0 0 128 128", class: "donut-svg", role: "img", "aria-label": `${options.centre} ${options.unit}` });
    drawing.append(svgEl("circle", { cx: 64, cy: 64, r: R, class: "donut-track", fill: "none", "stroke-width": STROKE }));
    let offset = 0;
    for (const part of parts) {
      if (part.value <= 0 || total <= 0) continue;
      const fraction = part.value / total;
      const length = Math.max(0.5, fraction * C - gap);
      const arc = svgEl("circle", {
        cx: 64,
        cy: 64,
        r: R,
        fill: "none",
        "stroke-width": STROKE,
        class: `donut-arc ${part.color !== void 0 ? `c-${part.color}` : `t-${part.tone || "none"}`}`,
        "stroke-dasharray": `${length.toFixed(2)} ${C.toFixed(2)}`,
        "stroke-dashoffset": `${(-offset * C).toFixed(2)}`,
        transform: "rotate(-90 64 64)"
      });
      arc.append(svgEl("title", {}, `${part.label}: ${options.format ? options.format(part.value) : part.value}`));
      drawing.append(arc);
      offset += fraction;
    }
    const legend = el("ul", { class: "legend" });
    for (const part of parts) {
      const row = el(
        "li",
        { class: part.value === 0 ? "legend-row zero" : "legend-row" },
        part.color !== void 0 ? swatch(part.color) : dot(part.tone ?? ""),
        el("span", { class: "legend-label" }, part.label),
        el("span", { class: "legend-count" }, options.format ? options.format(part.value) : String(part.value)),
        el("span", { class: "legend-share" }, total > 0 ? `${Math.round(part.value / total * 100)}%` : "")
      );
      if (options.onPick && part.value > 0) clickable(row, () => options.onPick?.(part.label));
      legend.append(row);
    }
    return el(
      "div",
      { class: "donut" },
      el("div", { class: "donut-holder" }, drawing, el("div", { class: "donut-centre" }, el("span", { class: "donut-total" }, options.centre), el("span", { class: "donut-unit" }, options.unit))),
      legend
    );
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
        for (const run of runs2(top)) {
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
  function runs2(values) {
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

  // src/ui/page.ts
  var RANGES = [
    { minutes: 60, label: "1h" },
    { minutes: 360, label: "6h" },
    { minutes: 1440, label: "24h" },
    { minutes: 10080, label: "7d" }
  ];
  function rangeLabel(minutes) {
    return RANGES.find((r) => r.minutes === minutes)?.label ?? `${Math.round(minutes / 60)}h`;
  }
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

  // src/ui/lanes.ts
  var MAX_LANES = 16;
  var ROW = 24;
  var TOP = 22;
  var clock = (t, minutes) => timeLabel(t * 1e3, minutes * 6e4);
  function timeline(panel) {
    const minutes = panel?.range ?? 360;
    const all = lanes(panel).filter((l) => !ALWAYS_ON.has(l.alertname) && (l.firing.length || l.pending.length));
    if (!all.length) return nothing(`Nothing has been pending or firing in the last ${rangeLabel(minutes)}.`, "check");
    const shown = all.slice(0, MAX_LANES);
    const host = el("div");
    responsive(host, (width) => {
      const labels = Math.min(250, Math.round(width * 0.28));
      const H = TOP + shown.length * ROW + 4;
      const t1 = nowOf(panel);
      const t0 = t1 - minutes * 60;
      const step = stepOf(panel);
      const x = (t) => labels + Math.max(0, Math.min(1, (t - t0) / (t1 - t0))) * (width - labels - 10);
      const root = svgEl("svg", { width, height: H, class: "lanes-svg", role: "img", "aria-label": `Alerts pending and firing over the last ${rangeLabel(minutes)}` });
      const tick = minutes <= 60 ? 600 : minutes <= 360 ? 3600 : minutes <= 1440 ? 10800 : 86400;
      for (let t = Math.ceil(t0 / tick) * tick; t <= t1; t += tick) {
        const edge = x(t) > width - 30;
        root.append(svgEl("line", { x1: x(t), x2: x(t), y1: TOP - 4, y2: H, class: "gridline" }), svgEl("text", { x: edge ? width - 2 : x(t), y: 12, class: "tick", "text-anchor": edge ? "end" : "middle" }, clock(t, minutes)));
      }
      shown.forEach((lane, i) => {
        const y = TOP + i * ROW;
        const tone = severityTone(lane.severity);
        if (i % 2) root.append(svgEl("rect", { x: 0, y, width, height: ROW, class: "stripe" }));
        const name = `${lane.alertname}${lane.namespace ? ` · ${lane.namespace}` : ""}`;
        const max = Math.floor((labels - 26) / 6.4);
        const label = svgEl("text", { x: 18, y: y + ROW / 2 + 4, class: "lane-label" }, name.length > max ? `${name.slice(0, max - 1)}…` : name);
        label.append(svgEl("title", {}, `${name}${lane.severity ? ` · ${lane.severity}` : ""}`));
        root.append(svgEl("circle", { cx: 8, cy: y + ROW / 2, r: 3.5, class: `lane-dot t-${lane.state ? tone : "none"}` }), label);
        const draw = (run, cls, what) => {
          const from2 = x(run.start);
          const bar = svgEl("rect", { x: from2, y: y + 5, width: Math.max(3, x(run.end + step) - from2), height: ROW - 10, rx: 3, class: `run ${cls}` });
          bar.append(svgEl("title", {}, `${lane.alertname} ${what} ${clock(run.start, 0)}–${clock(run.end, 0)} (${duration(run.end - run.start + step)})`));
          root.append(bar);
        };
        for (const run of lane.pending) draw(run, `waiting t-${tone}`, "pending");
        for (const run of lane.firing) draw(run, `t-${tone}`, "firing");
      });
      root.append(svgEl("line", { x1: x(t1), x2: x(t1), y1: TOP - 4, y2: H, class: "now" }));
      return root;
    });
    const key = (tone, text) => el("li", {}, dot(tone), text);
    return el("div", {}, host, el("ul", { class: "chart-legend" }, key("error", "critical"), key("warn", "warning"), key("info", "info"), el("li", { class: "faint" }, "paler: pending"), all.length > MAX_LANES ? el("li", { class: "faint" }, `+ ${all.length - MAX_LANES} more alerts`) : null));
  }

  // src/pages/alerts.ts
  var groups = null;
  var from = "";
  var why = "";
  var filter = "";
  var search = el("input", { type: "search", placeholder: "Find a rule or group", "aria-label": "Find a rule or group" });
  var stateOf = (r) => !r.ok ? { word: "failing", tone: "error", rank: 0 } : r.state === "firing" ? { word: "firing", tone: severityTone(r.severity), rank: 1 } : r.state === "pending" ? { word: "pending", tone: "warn", rank: 2 } : { word: r.type === "recording" ? "recording" : "quiet", tone: "ok", rank: 3 };
  function table(rules) {
    const shown = rules.filter((r) => !filter || `${r.name} ${r.group}`.toLowerCase().includes(filter)).sort((a, b) => stateOf(a).rank - stateOf(b).rank || b.seconds - a.seconds);
    if (!shown.length) return nothing("No rule matches.");
    const rows = shown.slice(0, 100).map((r) => {
      const s = stateOf(r);
      return el(
        "tr",
        {},
        el("td", {}, pill(s.word, s.tone)),
        el("td", { class: "wrap" }, el("strong", {}, r.name), el("div", { class: "faint" }, r.group), r.error ? el("div", { class: "tone-error" }, r.error) : null),
        el("td", { class: "wrap" }, el("code", { class: "mono query" }, r.query)),
        el("td", { class: "num" }, r.type === "recording" ? `${r.samples} series` : r.active ? plural(r.active, "alert") : "—"),
        el("td", { class: "num" }, fmt(r.seconds, "seconds"))
      );
    });
    return el("div", {}, el("div", { class: "table-wrap" }, el("table", { class: "data" }, el("thead", {}, el("tr", {}, ...["State", "Rule", "Query", "Result", "Took"].map((h) => el("th", {}, h)))), el("tbody", {}, ...rows))), shown.length > 100 ? el("p", { class: "note" }, `The first 100 of ${shown.length}. Search to narrow it down.`) : null);
  }
  start({
    kinds: ["vmalerts", "vmrules"],
    head: (_state, controls) => heading("Alerts & rules", "What fires, what each rule costs, and which ones are broken.", controls),
    extra: async (state) => {
      try {
        const answer = await askRules(state.estate);
        groups = ruleGroups(answer.body);
        from = answer.from;
        why = "";
      } catch (err) {
        why = message(err);
      }
      return JSON.stringify([why, groups?.map((g) => [g.name, g.rules.map((r) => [r.name, r.state, r.error, r.active])])]);
    },
    draw: (state, body) => {
      const { estate, panel } = state;
      if (!estate) return;
      const gone = absent(estate);
      if (gone) {
        replace(body, gone);
        return;
      }
      search.oninput = () => {
        filter = search.value.trim().toLowerCase();
        state.draw();
      };
      const none = noGraphs(panel, state.errors.get("graphs"));
      const rules = (groups ?? []).flatMap((g) => g.rules);
      const alerting = rules.filter((r) => r.type === "alerting");
      const count = (word) => rules.filter((r) => stateOf(r).word === word).length;
      const failing = count("failing");
      const firing = count("firing");
      const refused = (estate.resources.vmrules ?? []).filter((o) => o.status?.updateStatus === "failed");
      const slow = [...groups ?? []].filter((g) => g.interval > 0).sort((a, b) => b.seconds / b.interval - a.seconds / a.interval).slice(0, 10);
      const known = (word) => groups ? String(word) : "—";
      replace(
        body,
        none,
        el(
          "section",
          { class: "stats" },
          stat({ icon: "bell", label: "Rules firing", value: known(firing), note: groups ? `of ${plural(alerting.length, "alerting rule")}` : "", tone: !groups ? "" : firing ? "warn" : "ok", color: 4 }),
          stat({ icon: "clock", label: "Pending", value: known(count("pending")), note: "waiting out their “for”", color: 0 }),
          stat({ icon: "alert", label: "Failing", value: known(failing), note: failing ? "cannot be evaluated" : "every rule evaluates", tone: !groups ? "" : failing ? "error" : "ok", color: 0 }),
          stat({ icon: "rule", label: "Recording rules", value: known(rules.length - alerting.length), note: groups ? `in ${plural(groups.length, "group")} altogether` : "", color: 0 })
        ),
        none ? null : card("Alert timeline", "", [chartOf(panel, "alerts-active")?.error ? nothing(chartOf(panel, "alerts-active")?.error ?? "", "alert") : timeline(panel)], { icon: "clock" }),
        refused.length ? card("Rules the operator refused", "They are not loaded, so they never fire.", [el("ul", { class: "issues" }, ...refused.map((o) => clickable(el("li", { class: "issue bare t-error" }, el("div", { class: "issue-title" }, `${o.metadata.namespace}/${o.metadata.name}`), el("div", { class: "issue-detail" }, o.status?.reason || "The operator gave no reason.")), () => void k8sdockside.open({ kind: crd("vmrules"), namespace: o.metadata.namespace ?? "", name: o.metadata.name }))))], { icon: "alert" }) : null,
        groups ? el(
          "div",
          { class: "grid grid-2" },
          card("Rules by state", "", [
            donut(
              [
                { label: "Failing", value: failing, tone: "error" },
                { label: "Firing", value: firing, color: 4 },
                { label: "Pending", value: count("pending"), tone: "warn" },
                { label: "Quiet", value: count("quiet"), tone: "ok" },
                { label: "Recording", value: count("recording"), color: 0 }
              ],
              { centre: String(rules.length), unit: "rules" }
            )
          ], { icon: "rule" }),
          card("Groups closest to falling behind", "Time to evaluate a group’s rules one by one, against its interval. A group that needs more than 100% skips rounds.", [
            slow.length ? barList(slow.map((g) => ({ label: g.name, value: g.seconds / g.interval * 100, note: `${fmt(g.seconds, "seconds")} of ${duration(g.interval)}`, tone: g.seconds > g.interval ? "error" : g.seconds > g.interval / 2 ? "warn" : "info" })), (n) => `${n.toFixed(n < 10 ? 1 : 0)}%`) : nothing("No groups.")
          ], { icon: "gauge" })
        ) : null,
        none ? null : graphs(graph(panel, "vm-alert-work", { now: "none" })),
        el("div", { class: "gap" }),
        card("Every rule", from ? `Broken and firing first, then the slowest. From ${from}.` : "", [groups ? rules.length ? table(rules) : nothing("vmalert has loaded no rules. Check that its ruleSelector matches your VMRules.") : why ? nothing(`The rules could not be read. ${why}`, "alert") : nothing("Asking…", "clock")], { icon: "rule", actions: [search] })
      );
    }
  });
})();
