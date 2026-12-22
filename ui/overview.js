// Built by k8sdockside-plugin from src/ -- edit the TypeScript there, not this file.
"use strict";
(() => {
  // src/model/estate.ts
  var GROUP = "operator.victoriametrics.com";
  var crd = (plural2) => `crd:${plural2}.${GROUP}`;
  var ROLE_NAME = { single: "Single node", insert: "vminsert", storage: "vmstorage", select: "vmselect", agent: "vmagent", alert: "vmalert", alertmanager: "Alertmanager", auth: "vmauth" };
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
  function sortComponents(list) {
    return [...list].sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role) || a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name));
  }
  function having(estate, ...roles) {
    return estate.components.filter((c) => roles.includes(c.role));
  }
  function retentions(estate) {
    const seen = having(estate, "single", "storage").map((c) => ({ name: c.name, namespace: c.namespace, value: c.retention }));
    if (seen.some((s) => s.value)) return seen;
    const objects = [...estate.resources.vmsingles ?? [], ...estate.resources.vmclusters ?? []];
    if (objects.length) return objects.map((o) => ({ name: o.metadata.name, namespace: o.metadata.namespace ?? "", value: String(o.spec?.retentionPeriod ?? "") }));
    return seen;
  }
  function objectIssues(estate) {
    const out = [];
    for (const c of estate.components) {
      if (c.ready >= c.want) continue;
      const none = c.ready === 0;
      out.push({
        tone: none ? "error" : "warn",
        title: `${ROLE_NAME[c.role]} ${c.name} ${none ? "is not running" : `has ${c.ready} of ${c.want} replicas ready`}`,
        detail: none ? CONSEQUENCE[c.role] : PARTLY[c.role],
        ref: { kind: c.kind, namespace: c.namespace, name: c.name }
      });
    }
    for (const [plural2, items] of Object.entries(estate.resources)) {
      for (const o of items ?? []) {
        if (o.status?.updateStatus !== "failed") continue;
        out.push({ tone: "warn", title: `The operator could not apply ${o.metadata.name}`, detail: o.status.reason || "It gave no reason.", ref: { kind: crd(plural2), namespace: o.metadata.namespace ?? "", name: o.metadata.name } });
      }
    }
    return out.sort((a, b) => a.tone === b.tone ? 0 : a.tone === "error" ? -1 : 1);
  }
  var PARTLY = {
    single: "It still answers, with less in reserve.",
    insert: "The others still take samples, with less in reserve.",
    storage: "Queries miss the data this instance holds, unless it is replicated.",
    select: "The others still answer, with less in reserve.",
    agent: "With sharding, the targets of the missing one are not scraped. With plain replicas, the others cover for it.",
    alert: "The others still evaluate the rules.",
    alertmanager: "The others still send notifications.",
    auth: "The others still let requests through."
  };
  var CONSEQUENCE = {
    single: "Nothing is stored or answered while it is down. vmagent keeps what it scrapes in its queue until it is back.",
    insert: "New samples cannot be written. vmagent keeps them in its queue until it is back.",
    storage: "Queries miss the data this instance holds, unless it is replicated.",
    select: "Queries, dashboards and rules get no answer.",
    agent: "Nothing is scraped, which leaves a gap in every graph.",
    alert: "No rule is evaluated, so no alert can fire.",
    alertmanager: "Alerts fire but nobody is told.",
    auth: "Whatever reaches VictoriaMetrics through it is refused."
  };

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
  function overTime(panel, id, keep = () => true, max = false) {
    const at = /* @__PURE__ */ new Map();
    for (const s of chartOf(panel, id)?.series ?? []) {
      if (!keep(s.name)) continue;
      for (const p of s.points) {
        if (!Number.isFinite(p.v)) continue;
        const had = at.get(p.t);
        at.set(p.t, had === void 0 ? p.v : max ? Math.max(had, p.v) : had + p.v);
      }
    }
    return [...at].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }));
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
  function jobs(panel) {
    const ups = latestBy(panel, "targets-up-by-job");
    return [...latestBy(panel, "targets-by-job")].map(([job, n]) => {
      const total = Math.round(n);
      const up = Math.min(total, Math.round(ups.get(job) ?? total));
      return { job, total, up, down: total - up };
    }).sort((a, b) => b.down - a.down || b.total - a.total || a.job.localeCompare(b.job));
  }
  function secondsToFull(panel) {
    const free = latest(panel, "vm-disk-parts", "free");
    const rate = latest(panel, "samples-ingested", VM);
    const each = latest(panel, "vm-bytes-per-sample", VM);
    if (free === null || !rate || !each) return null;
    return Math.max(0, free) / (rate * each);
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
  function roughly(seconds) {
    const days = seconds / 86400;
    if (days < 2) return `${Math.max(1, Math.round(seconds / 3600))} hours`;
    if (days < 60) return `${Math.round(days)} days`;
    if (days < 730) return `${Math.round(days / 30.4)} months`;
    return days < 3650 ? `${Math.round(days / 365)} years` : "over 10 years";
  }
  function percent(part, whole) {
    if (!(whole > 0)) return 0;
    return Math.max(0, Math.min(100, part / whole * 100));
  }
  function plural(n, word, many = `${word}s`) {
    return `${n} ${n === 1 ? word : many}`;
  }
  function retention(value) {
    if (value === void 0 || value === "") return "1 month (the default)";
    const m = /^(\d+(?:\.\d+)?)\s*([hdwyM]?)$/.exec(String(value).trim());
    if (!m) return String(value);
    const n = Number(m[1]);
    const unit = { h: "hour", d: "day", w: "week", y: "year", M: "month", "": "month" }[m[2] ?? ""] ?? "month";
    return plural(n, unit);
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
  function open(ref) {
    if (ref) void k8sdockside.open(ref);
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
  function gauge(value, tone, label, sub) {
    const R = 40;
    const C = Math.PI * R;
    const v = Math.max(0, Math.min(100, value));
    const drawing = svgEl("svg", { viewBox: "0 0 100 58", class: "gauge-svg", "aria-hidden": "true" });
    drawing.append(svgEl("path", { d: "M10 50 A40 40 0 0 1 90 50", class: "gauge-track", fill: "none", "stroke-width": 9, "stroke-linecap": "round" }));
    if (v > 0) {
      drawing.append(
        svgEl("path", {
          d: "M10 50 A40 40 0 0 1 90 50",
          class: `gauge-arc t-${tone || "none"}`,
          fill: "none",
          "stroke-width": 9,
          "stroke-linecap": "round",
          "stroke-dasharray": `${(v / 100 * C).toFixed(2)} ${C.toFixed(2)}`
        })
      );
    }
    return el("div", { class: "gauge", role: "img", "aria-label": `${label}: ${sub}` }, drawing, el("div", { class: "gauge-value" }, label), el("div", { class: "gauge-sub" }, sub));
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
    const list = el("ul", { class: "bars" });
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
      list.append(item);
    }
    return list;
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
  function sparkline(values, color, width = 120, height = 30) {
    const root = svgEl("svg", { width, height, viewBox: `0 0 ${width} ${height}`, class: "spark", "aria-hidden": "true", preserveAspectRatio: "none" });
    if (values.length < 2) return root;
    const max = Math.max(...values, 1e-9);
    const pts = values.map((v, i) => `${(i / (values.length - 1) * width).toFixed(1)},${(height - 2 - v / max * (height - 4)).toFixed(1)}`);
    root.append(svgEl("path", { d: `M0,${height}L${pts.join("L")}L${width},${height}Z`, class: `area c-${color}` }));
    root.append(svgEl("path", { d: `M${pts.join("L")}`, class: `line c-${color}`, fill: "none" }));
    return root;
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
            const why = state.errors.get("cluster");
            if (why) replace(body, failure(why));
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
    const objects = Object.entries(e?.resources ?? {}).map(([k, list]) => `${k}:${(list ?? []).map((o) => `${o.metadata.uid}@${o.metadata.resourceVersion}`).join()}`);
    return JSON.stringify([e?.components, objects, [...state.errors]]);
  }
  function failure(text) {
    return el("div", { class: "failure" }, el("strong", {}, "That did not work. "), text);
  }
  function openView(id) {
    void k8sdockside.openView(id).catch(() => void 0);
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
          const from = x(run.start);
          const bar = svgEl("rect", { x: from, y: y + 5, width: Math.max(3, x(run.end + step) - from), height: ROW - 10, rx: 3, class: `run ${cls}` });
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
  function activeNow(panel) {
    return lanes(panel).filter((l) => l.state && !ALWAYS_ON.has(l.alertname));
  }

  // src/ui/pipeline.ts
  function health(list) {
    if (!list.length) return "none";
    if (list.some((c) => c.want > 0 && c.ready === 0)) return "error";
    return list.some((c) => c.ready < c.want) ? "warn" : "ok";
  }
  var ready = (list) => `${list.reduce((n, c) => n + c.ready, 0)} of ${list.reduce((n, c) => n + c.want, 0)} ready`;
  var named = (list, fallback) => [...new Set(list.map((c) => ROLE_NAME[c.role]))].join(" + ") || ROLE_NAME[fallback];
  function pipeline(estate, panel) {
    const host = el("div", { class: "pipe" });
    const agents = having(estate, "agent");
    const stores = having(estate, "single", "insert", "storage");
    const readers = having(estate, "single", "select");
    const alerts = having(estate, "alert");
    const managers = having(estate, "alertmanager");
    const total = latest(panel, "targets-by-job");
    const up = latest(panel, "targets-up-by-job");
    const down = total !== null && up !== null ? Math.round(total - up) : 0;
    const flow = latestBy(panel, "vm-agent-flow");
    const scraped = agents.length ? flow.get("scraped") ?? null : null;
    const written = latest(panel, "samples-ingested", VM);
    const queue = latest(panel, "vm-agent-queue");
    const reads = latest(panel, "vm-query-rate");
    const rules = latest(panel, "vm-alert-work", "evaluated");
    const firing = activeNow(panel).filter((l) => l.state === "firing").length;
    const full = secondsToFull(panel);
    const missing = (chart) => chartOf(panel, chart) ? "—" : "…";
    const stages = {
      targets: { name: "Targets", big: total === null ? missing("targets-by-job") : `${Math.round(up ?? 0)} / ${Math.round(total)}`, note: down ? `${down} down` : "up", tone: down ? "warn" : total ? "ok" : "none", view: "ingestion" },
      agent: { name: "vmagent", big: agents.length ? `${fmt(queue, "bytes")}` : "none", note: agents.length ? `queued · ${ready(agents)}` : "samples arrive directly", tone: health(agents), absent: !agents.length, view: "ingestion" },
      store: { name: stores.length ? named(stores, "single") : "Storage", big: stores.length ? fmt(latest(panel, "tsdb-disk", VM), "bytes") : "elsewhere", note: stores.length ? full !== null ? `full in ${roughly(full)}` : ready(stores) : "not in this cluster", tone: health(stores), absent: !stores.length, view: "storage" },
      read: { name: "Queries", big: readers.length ? fmt(reads, "ops/s") : "elsewhere", note: readers.length ? ready(readers) : "not in this cluster", tone: health(readers), absent: !readers.length, view: "queries" },
      alert: { name: "vmalert", big: alerts.length ? fmt(rules, "ops/s") : "none", note: alerts.length ? `rules · ${ready(alerts)}` : "no rules evaluated", tone: health(alerts), absent: !alerts.length, view: "alerts" },
      notify: { name: "Alertmanager", big: managers.length || firing ? `${firing} firing` : "none", note: managers.length ? ready(managers) : "not in this cluster", tone: managers.length ? health(managers) === "ok" && firing ? "warn" : health(managers) : "none", absent: !managers.length, view: "alerts" }
    };
    return responsive(host, (available) => {
      const width = Math.max(760, available);
      const W = Math.min(172, (width - 3 * 70) / 4);
      const H = 76;
      const gap = (width - 4 * W - 4) / 3;
      const at = (col, row) => [2 + col * (W + gap), 6 + row * 122];
      const root = svgEl("svg", { width, height: 212, class: "pipe-svg", role: "group", "aria-label": "How samples move through VictoriaMetrics" });
      const wire = (d, color, rate, label, lx, ly, anchor = "middle") => {
        const moving = rate !== null && rate > 0;
        const thick = moving ? Math.max(3, Math.min(14, 2 + Math.log10(rate + 1) * 2.2)) : 2;
        root.append(svgEl("path", { d, class: `wire c-${color}${moving ? "" : " idle"}`, "stroke-width": thick.toFixed(1) }));
        if (moving) {
          const pulse = svgEl("path", { d, class: `pulse-line c-${color}` });
          pulse.style.setProperty("--speed", `${Math.max(0.5, 2.4 - Math.log10(rate + 1) * 0.35).toFixed(2)}s`);
          root.append(pulse);
        }
        if (label) root.append(svgEl("text", { x: lx, y: ly, class: "wire-label", "text-anchor": anchor }, label));
      };
      const across = (col, row, color, rate, label) => {
        const [x, y] = at(col, row);
        wire(`M${x + W + 6},${y + H / 2}H${x + W + gap - 6}`, color, rate, label, x + W + gap / 2, y + H / 2 - 13);
      };
      across(0, 0, 0, scraped ?? (agents.length ? null : written), scraped === null ? "" : fmt(scraped, "ops/s"));
      across(1, 0, 0, written, written === null ? "" : fmt(written, "ops/s"));
      across(2, 0, 2, reads, reads === null ? "" : fmt(reads, "ops/s"));
      const [sx, sy] = at(2, 0);
      const [ax] = at(2, 1);
      wire(`M${sx + W / 2},${sy + H + 6}V${sy + 122 - 6}`, 3, alerts.length ? rules : null, alerts.length ? "rules" : "", ax + W / 2 + 12, sy + H + 27, "start");
      across(2, 1, 4, managers.length && firing ? firing : null, managers.length && firing ? plural(firing, "alert") : "");
      const place = (stage, col, row) => {
        const [x, y] = at(col, row);
        const g = svgEl("g", { class: `stage t-${stage.tone}${stage.absent ? " absent" : ""}` });
        g.append(
          svgEl("rect", { x, y, width: W, height: H, rx: 11 }),
          svgEl("circle", { cx: x + W - 14, cy: y + 15, r: 4 }),
          svgEl("text", { x: x + 13, y: y + 19, class: "stage-name" }, stage.name.length > 22 ? `${stage.name.slice(0, 21)}…` : stage.name),
          svgEl("text", { x: x + 13, y: y + 44, class: "stage-big" }, stage.big),
          svgEl("text", { x: x + 13, y: y + 62 }, stage.note.length > 28 ? `${stage.note.slice(0, 27)}…` : stage.note),
          svgEl("title", {}, `${stage.name}: ${stage.big}, ${stage.note}`)
        );
        clickable(g, () => openView(stage.view), `${stage.name}: ${stage.big}, ${stage.note}. Open the page about it.`);
        root.append(g);
      };
      place(stages.targets, 0, 0);
      place(stages.agent, 1, 0);
      place(stages.store, 2, 0);
      place(stages.read, 3, 0);
      place(stages.alert, 2, 1);
      place(stages.notify, 3, 1);
      return root;
    });
  }

  // src/pages/overview.ts
  function metricIssues(panel) {
    const out = [];
    const add = (tone, title, detail, view) => out.push({ tone, title, detail, ref: null, view });
    const zero = latestBy(panel, "vm-warnings");
    if ((zero.get("read-only storage") ?? 0) > 0) add("error", "Storage is read-only", "The disk is below its free space limit, so new samples are refused. Free some space or grow the volume.", "storage");
    if ((zero.get("unreachable storage") ?? 0) > 0) add("error", "A vmstorage cannot be reached", "vminsert is sending its samples to the other storage nodes instead.", "storage");
    if ((zero.get("vmagent config rejected") ?? 0) > 0) add("error", "The scrape configuration was rejected", "The last one that worked is still in use, so new targets are not picked up. The log says which line is wrong.", "ingestion");
    if ((zero.get("vmalert config rejected") ?? 0) > 0) add("error", "vmalert rejected its rules", "The last ones that worked are still in use.", "alerts");
    if ((latest(panel, "vm-agent-trouble", "blocks dropped") ?? 0) > 0) add("error", "vmagent is dropping samples", "The storage refused them, and a dropped block is lost for good.", "ingestion");
    const full = secondsToFull(panel);
    const used = latestMax(panel, "vm-disk-used");
    if (used !== null && used > 0.85) add(used > 0.95 ? "error" : "warn", `The fullest disk is at ${fmt(used, "percent")}`, full !== null ? `At this rate it is full in ${roughly(full)}, if nothing expires first.` : "VictoriaMetrics turns read-only when it fills.", "storage");
    const slow = latest(panel, "vm-slow-inserts");
    if (slow !== null && slow > 0.05) add("warn", `${fmt(slow, "percent")} of inserts are slow`, "Above 5% for long usually means too little memory for the active series.", "cardinality");
    const queue = latest(panel, "vm-agent-queue");
    if (queue !== null && queue > 50 * 1024 * 1024) add("warn", `vmagent has ${fmt(queue, "bytes")} waiting to be sent`, "The storage cannot be reached or cannot keep up. The samples arrive late, not lost, while the queue has room.", "ingestion");
    if ((latest(panel, "vm-alert-work", "failed") ?? 0) > 0) add("warn", "Some rules fail to evaluate", "An alert that cannot be evaluated cannot fire.", "alerts");
    return out;
  }
  function verdict(state, issues) {
    const panel = state.panel;
    const firing = activeNow(panel).filter((l) => l.state === "firing");
    const critical = firing.filter((l) => severityTone(l.severity) === "error").length;
    const down = Math.round(latest(panel, "targets-down") ?? 0);
    const worst = issues.find((i) => i.tone === "error");
    if (worst) return { tone: "error", word: "Needs help now", sentence: `${worst.title}. ${worst.detail}` };
    if (critical) return { tone: "error", word: `${plural(critical, "critical alert")} firing`, sentence: `${plural(firing.length, "alert")} in all. VictoriaMetrics itself is working.` };
    if (issues[0]) return { tone: "warn", word: "Needs attention", sentence: `${issues[0].title}. ${issues[0].detail}` };
    if (firing.length) return { tone: "warn", word: `${plural(firing.length, "alert")} firing`, sentence: "None of them is critical. VictoriaMetrics itself is working." };
    if (down) return { tone: "warn", word: `${plural(down, "target")} down`, sentence: "Everything else is being scraped, stored and answered." };
    if (!panel) return { tone: "ok", word: "Running", sentence: "Every component is ready. Reading the graphs…" };
    if (!answered(panel)) return { tone: "warn", word: "Running, but not answering", sentence: "Every component is ready, but no metrics source answered the app." };
    return { tone: "ok", word: "All good", sentence: "Everything is scraped, stored and answered, and nothing is firing." };
  }
  function hero(state, issues) {
    const { panel, estate } = state;
    const v = verdict(state, issues);
    const total = latest(panel, "targets-by-job");
    const up = latest(panel, "targets-up-by-job") ?? 0;
    const used = latestMax(panel, "vm-disk-used");
    const memory = latestMax(panel, "vm-memory");
    const versions = [...new Set((estate?.components ?? []).filter((c) => c.role !== "alertmanager").map((c) => c.version).filter(Boolean))];
    const cluster = estate ? having(estate, "storage").length > 0 : false;
    const keeps = estate ? [...new Set(retentions(estate).map((r) => r.value).filter(Boolean))] : [];
    const level = (x, warn, bad) => x > bad ? "error" : x > warn ? "warn" : "ok";
    const cell = (node) => el("div", { class: "hero-cell" }, node);
    return el(
      "section",
      { class: "hero" },
      el(
        "div",
        { class: `hero-main t-${v.tone}` },
        el("div", { class: "hero-verdict" }, el("span", { class: "hero-word" }, v.word)),
        el("p", { class: "hero-sentence" }, v.sentence),
        el(
          "div",
          { class: "hero-meta" },
          pill(cluster ? "cluster" : estate && having(estate, "single").length ? "single node" : "no storage here"),
          ...versions.map((x) => pill(`v${x}`)),
          ...keeps.map((k) => pill(`keeps ${retention(k)}`)),
          answered(panel) ? pill(`graphs from ${panel?.source.describe}`) : null
        )
      ),
      cell(total ? gauge(percent(up, total), up < total ? "warn" : "ok", fmt(up / total, "percent"), "targets up") : gauge(0, "", "—", "targets up")),
      cell(used !== null ? gauge(used * 100, level(used, 0.7, 0.85), fmt(used, "percent"), "fullest disk") : gauge(0, "", "—", "fullest disk")),
      cell(memory !== null ? gauge(memory * 100, level(memory, 0.75, 0.9), fmt(memory, "percent"), "most memory used") : gauge(0, "", "—", "most memory used"))
    );
  }
  function tiles(state) {
    const p = state.panel;
    const total = latest(p, "targets-by-job");
    const up = latest(p, "targets-up-by-job") ?? 0;
    const down = total === null ? 0 : Math.round(total - up);
    const firing = activeNow(p).filter((l) => l.state === "firing");
    const critical = firing.filter((l) => severityTone(l.severity) === "error").length;
    const volume = latestMax(p, "tsdb-volume-full") ?? latestMax(p, "vm-disk-used");
    const volumeId = latestMax(p, "tsdb-volume-full") !== null ? "tsdb-volume-full" : "vm-disk-used";
    const tile = (iconName, label, value, note, tone, points, color, view, versus) => stat({
      icon: iconName,
      label,
      value,
      note,
      tone,
      color,
      extra: el("div", {}, versus ? el("div", { class: "versus" }, versus) : null, sparkline(points.map((x) => x.v), color)),
      onPick: () => openView(view)
    });
    const engine = (id) => overTime(p, id, (s) => s === VM);
    const beside = (id, unit) => {
      const other = latest(p, id, PROM);
      return other === null ? null : `Prometheus: ${fmt(other, unit)}`;
    };
    return el(
      "section",
      { class: "stats" },
      tile("target", "Targets up", total === null ? "—" : `${Math.round(up)} / ${Math.round(total)}`, down ? `${plural(down, "target")} down` : "every target answering", down ? "error" : "ok", overTime(p, "targets-up-by-job"), 0, "ingestion"),
      tile(
        "bell",
        "Firing alerts",
        String(firing.length),
        critical ? `${critical} critical` : firing.length ? "none critical" : "quiet",
        critical ? "error" : firing.length ? "warn" : "ok",
        overTime(p, "alerts-active", (name) => /alertstate=firing/.test(name) && ![...ALWAYS_ON].some((a) => name.includes(`alertname=${a}`))),
        4,
        "alerts"
      ),
      tile("activity", "Samples ingested", fmt(latest(p, "samples-ingested", VM), "ops/s"), "written per second", "", engine("samples-ingested"), 0, "ingestion", beside("samples-ingested", "ops/s")),
      tile("layers", "Active series", fmt(latest(p, "head-series", VM), "count"), "written to in the last hour", "", engine("head-series"), 0, "cardinality", beside("head-series", "count")),
      tile("disk", "Data on disk", fmt(latest(p, "tsdb-disk", VM), "bytes"), "samples and index", "", engine("tsdb-disk"), 0, "storage", beside("tsdb-disk", "bytes")),
      tile("gauge", "Fullest volume", fmt(volume, "percent"), volume === null ? "no volume found" : "of a VictoriaMetrics volume", volume === null ? "" : volume > 0.85 ? "error" : volume > 0.7 ? "warn" : "ok", overTime(p, volumeId, void 0, true), 0, "storage")
    );
  }
  function firingCard(panel) {
    const live = activeNow(panel);
    const now = nowOf(panel);
    const start0 = now - (panel?.range ?? 360) * 60;
    const list = el("ul", { class: "firing" });
    for (const l of live.slice(0, 8)) {
      const since = l.since <= start0 + stepOf(panel) ? `over ${rangeLabel(panel?.range ?? 360)}` : duration(now - l.since);
      list.append(el("li", {}, pill(l.severity || "no severity", severityTone(l.severity)), el("strong", {}, l.alertname), l.namespace ? el("span", { class: "faint" }, l.namespace) : null, el("span", { class: "when" }, `${l.state} ${since}`)));
    }
    const watchdog = lanes(panel).find((l) => l.alertname === "Watchdog");
    return card(
      live.length ? "Firing now" : "Nothing firing",
      "",
      [
        live.length ? list : nothing("No alert is pending or firing. vmalert has to have a remote write address for its alerts to show here.", "check"),
        watchdog && watchdog.state !== "firing" ? nothing("Watchdog is not firing. It is meant to fire all the time, so rule evaluation may not be working.", "alert") : null
      ],
      { icon: "bell", actions: [button(live.length > 8 ? `All ${live.length}` : "Alerts & rules", () => openView("alerts"), { class: "btn" })] }
    );
  }
  function healthCard(panel) {
    const all = jobs(panel);
    const rows = all.slice(0, 12).map((j) => ({
      label: j.job || "(no job label)",
      value: j.total,
      parts: [
        { label: `${j.up} up`, value: j.up, tone: "ok" },
        { label: `${j.down} down`, value: j.down, tone: "error" }
      ],
      note: j.down ? `${j.down} down` : ""
    }));
    return card("Scrape health", all.length ? "Targets per job, the ones with trouble first." : "", [rows.length ? barList(rows, (n) => String(n)) : nothing("No scrape targets are reported."), all.length > 12 ? el("p", { class: "note" }, `+ ${plural(all.length - 12, "more job")}`) : null], {
      icon: "target",
      actions: [button("Every target", () => openView("ingestion"), { class: "btn" })]
    });
  }
  function issuesCard(issues) {
    if (!issues.length) return null;
    const list = el("ul", { class: "issues" });
    for (const i of issues.slice(0, 8)) {
      const row = el("li", { class: `issue t-${i.tone}` }, icon("alert"), el("div", { class: "issue-title" }, i.title), el("div", { class: "issue-detail" }, i.detail));
      list.append(clickable(row, () => i.ref ? open(i.ref) : openView(i.view ?? "overview"), i.title));
    }
    return card("Needs attention", "Worst first. Each row opens what it is about.", [list, issues.length > 8 ? el("p", { class: "note" }, `+ ${issues.length - 8} more`) : null], { icon: "alert" });
  }
  function componentsCard(state) {
    const rows = (state.estate?.components ?? []).map(
      (c) => el(
        "tr",
        {},
        el("td", {}, ROLE_NAME[c.role]),
        el("td", {}, openName(c.name, { kind: c.kind, namespace: c.namespace, name: c.name })),
        el("td", { class: "faint" }, c.namespace),
        el("td", {}, c.version ? `v${c.version}` : "—"),
        el("td", {}, segments([{ label: `${c.ready} ready`, value: c.ready, tone: "ok" }, { label: `${c.want - c.ready} not ready`, value: Math.max(0, c.want - c.ready), tone: "error" }])),
        el("td", { class: "num" }, `${c.ready} / ${c.want}`)
      )
    );
    if (!rows.length) return card("Components", "", [nothing("Services with VictoriaMetrics’ labels are here, but none of its workloads could be read.")], { icon: "server" });
    const head = el("tr", {}, ...["Component", "Name", "Namespace", "Version", "Replicas", ""].map((h) => el("th", {}, h)));
    return card("Components", "", [el("div", { class: "table-wrap" }, el("table", { class: "data" }, el("thead", {}, head), el("tbody", {}, ...rows)))], { icon: "server" });
  }
  function foot(state) {
    const links = state.ctx.plugin?.links ?? [];
    return el("footer", { class: "foot" }, el("span", {}, state.ctx.plugin?.version ? `Plugin ${state.ctx.plugin.version}` : "About"), ...links.map((l) => button(l.label, () => void k8sdockside.openUrl(l.url), { class: "link-name" })));
  }
  start({
    head: (state, controls) => heading("VictoriaMetrics", state.ctx.contextName, controls),
    draw: (state, body) => {
      const { estate, panel } = state;
      if (!estate) return;
      const gone = absent(estate);
      if (gone) {
        replace(body, gone, foot(state));
        return;
      }
      const issues = [...objectIssues(estate), ...metricIssues(panel)].sort((a, b) => a.tone === b.tone ? 0 : a.tone === "error" ? -1 : 1);
      const none = noGraphs(panel, state.errors.get("graphs"));
      const both = latest(panel, "head-series", PROM) !== null;
      const flow = card("From target to answer", "Live rates. A wire that stands still has nothing moving through it. Pick a box to open its page.", [pipeline(estate, panel)], { icon: "flow" });
      if (none || !panel) {
        replace(body, hero(state, issues), none, flow, issuesCard(issues), componentsCard(state), foot(state));
        return;
      }
      replace(
        body,
        hero(state, issues),
        wrongSource(panel),
        flow,
        issuesCard(issues),
        tiles(state),
        el("div", { class: "grid grid-2" }, firingCard(panel), healthCard(panel)),
        card("Alert timeline", "", [chartOf(panel, "alerts-active")?.error ? nothing(chartOf(panel, "alerts-active")?.error ?? "", "alert") : timeline(panel)], { icon: "clock" }),
        el("h2", { class: "section-title" }, both ? "Side by side with Prometheus" : "The same graphs as Prometheus"),
        el("p", { class: "note section-note" }, both ? "Both store metrics about themselves here, so both are drawn on the same axes." : "These measure what the Prometheus plugin’s overview measures, in the same units. When the metrics of a Prometheus are stored here too, it is drawn beside VictoriaMetrics."),
        graphs(
          graph(panel, "samples-ingested"),
          graph(panel, "head-series"),
          graph(panel, "tsdb-disk"),
          graph(panel, "vm-bytes-per-sample"),
          graph(panel, "targets-up-by-job", { title: "Targets up by job" }),
          graph(panel, volumeChart(panel), { title: "Volumes full", now: "max" })
        ),
        el("h2", { class: "section-title" }, "How VictoriaMetrics is doing"),
        el("p", { class: "note section-note" }, "What only it reports about itself."),
        graphs(graph(panel, "vm-query-rate", { name: api, stacked: true }), graph(panel, "vm-query-latency", { name: api, now: "max" }), graph(panel, "vm-churn"), graph(panel, "vm-slow-inserts")),
        componentsCard(state),
        foot(state)
      );
    }
  });
  function api(path) {
    return path.replace(/^.*\/api\/v1\//, "");
  }
  function volumeChart(panel) {
    return latestMax(panel, "tsdb-volume-full") !== null ? "tsdb-volume-full" : "vm-disk-used";
  }
})();
