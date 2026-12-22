# VictoriaMetrics for K8s Dockside

<!-- markdownlint-disable-next-line MD033 -->
<img src="docs/victoriametrics.svg" alt="VictoriaMetrics" width="180" />

A [K8s Dockside](https://github.com/k8sdockside/k8sdockside) plugin for
[VictoriaMetrics](https://victoriametrics.com/), the time series database that
stores Prometheus metrics and answers PromQL.

It answers the questions you would otherwise open vmui, the vmagent targets
page and a Grafana dashboard for:

- Is monitoring working, all the way from target to alert?
- What fills the disk, and when is it full?
- Why is that target down?
- Which metrics make the most series, and does anybody query them?
- Which queries keep the server busy?

## What it shows

### Overview

- **A verdict**, with gauges for targets up, the fullest disk and memory used.
- **From target to answer.** The pipeline, drawn live: targets, vmagent,
  storage, queries, vmalert and Alertmanager. Dots move along each wire while
  samples do. Each box opens its page.
- **Needs attention**, worst first, with what each problem means.
- **The same tiles, scrape health, firing alerts and alert timeline as the
  Prometheus plugin**, in the same order and units, so the two can be compared.
- **Side by side with Prometheus.** Samples ingested, active series, data on
  disk and bytes per sample. When a Prometheus runs in the same cluster and its
  own metrics are stored here, both are drawn on the same axes.

### Pages

| Page | Shows |
| --- | --- |
| Storage | What the disk holds, a forecast of when it is full, disk per instance, what one sample costs against Prometheus, merges, cache misses and retention |
| Ingestion & targets | Every scrape target as a square, why each one that is down is down, vmagent's queue, samples by protocol, and the slowest and biggest targets |
| Cardinality | A treemap of the biggest metrics, the labels with the most values, and what is stored but never queried |
| Queries | Rate and duration by API, and the queries that cost the most by total time, slowest, most often and memory |
| Alerts & rules | The alert timeline, every rule vmalert runs with its state, error and cost, groups close to falling behind, and rules the operator refused |

The operator's objects (VMSingle, VMCluster, VMAgent, VMAlert, the scrape
objects, VMRule and more) each get a table in the sidebar.

## What it needs

It finds installs made by the VictoriaMetrics operator and by the Helm charts,
both single server and cluster.

- **The graphs** are read through the metrics source the app uses for the
  cluster. When a cluster has both a Prometheus and a VictoriaMetrics, the app
  uses the Prometheus until you choose the other one under **Metrics** in the
  cluster's settings.
- **VictoriaMetrics' own metrics have to be scraped** for the graphs about it to
  have data. The `victoria-metrics-k8s-stack` chart sets this up.
- **The lists** of targets, series, queries and rules are asked for from
  VictoriaMetrics itself, through the API server. That needs permission for
  `services/proxy`; without it, the page says so and still draws the graphs.
- **Alerts** are read from the `ALERTS` series, which vmalert writes only when it
  has a remote write address.

On a VictoriaMetrics cluster, the lists cover tenant 0, the default. "Never
queried" needs a version that tracks metric usage; older ones show the biggest
metrics without it.

It only reads. It never changes anything in the cluster, and never reads
Secrets. VMUser objects are left out on purpose, because they can hold
passwords in plain text.

## Installing

In K8s Dockside, go to **Settings → Plugins → From a repository**:

```text
https://github.com/k8sdockside/victoriametrics.git
```

It needs K8s Dockside 0.1.36 or newer.

## Working on it

```sh
npm install
npm run build     # src/ -> ui/ (committed: the app runs it as it is)
npm run watch     # rebuild on every change
npm run preview   # every page, live, against fixtures: open preview/index.html
npm run check     # typecheck, unit tests, and ui/ against a fresh build
```

`npm run preview` runs the built pages in a browser, in both of the app's
themes, against `src/fixtures.ts`: a single server with targets down for four
reasons, a rule that does not evaluate, a label with too many values, and a
Prometheus beside it. `npm run preview -- --shots` also writes screenshots if a
Playwright Chromium is installed.

To try it in the app, use **Settings → Plugins → Watch another folder**, point
it at this checkout, and press **Reload** after each build.

| | |
| --- | --- |
| `plugin.json` | the manifest: views, charts, and the services the pages may ask |
| `src/model/` | what the metrics, objects and API answers mean, with tests |
| `src/ui/` | the pieces pages are built from: charts, treemap, timeline, pipeline |
| `src/pages/` | one `.ts` and one `.html` per page, plus `render.test.ts` |
| `src/styles/` | one stylesheet, written in the app's theme tokens |

## Credit

The VictoriaMetrics name and logo belong to VictoriaMetrics, Inc. and are used
here only to say what the plugin is for. The plugin is not affiliated with or
endorsed by VictoriaMetrics.

Apache 2.0. See [LICENSE](LICENSE).
