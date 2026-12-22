// A cluster to draw, for the tests and for `npm run preview`: an operator
// install of a single server, with one of everything that can go wrong -- a
// target down for each common reason, a rule that does not evaluate, a rule
// object the operator refused, a label with far too many values -- and a
// Prometheus beside it whose own metrics are stored here too.
//
// Everything is worked out from a fixed seed, so a screenshot is repeatable.

import manifest from '../plugin.json';

type Obj = K8sDockside.KubeObject;
const G = 'operator.victoriametrics.com';
const NS = 'monitoring';
let uid = 0;
const meta = (name: string, labels: Record<string, string> = {}, namespace = NS) => ({ name, namespace, uid: `u${++uid}`, resourceVersion: '1', labels });
const N = 'app.kubernetes.io/name';

const workload = (name: string, app: string, image: string, want: number, ready = want, args: string[] = []): Obj => ({ metadata: meta(name, { [N]: app }), spec: { replicas: want, template: { spec: { containers: [{ name: app, image, args }] } } }, status: { readyReplicas: ready } });
const service = (name: string, labels: Record<string, string>): Obj => ({ metadata: meta(name, labels) });
const cr = (name: string, updateStatus: string, spec: object = {}, reason = ''): Obj => ({ metadata: meta(name), spec, status: { updateStatus, reason } });

export const single: Record<string, Obj[]> = {
    services: [service('kubernetes', {}), service('vmsingle-main', { [N]: 'vmsingle' }), service('vmagent-main', { [N]: 'vmagent' }), service('vmalert-main', { [N]: 'vmalert' })],
    deployments: [
        workload('vmsingle-main', 'vmsingle', 'victoriametrics/victoria-metrics:v1.131.0', 1, 1, ['-retentionPeriod=90d', '-storageDataPath=/data']),
        workload('vmalert-main', 'vmalert', 'victoriametrics/vmalert:v1.131.0', 1),
        workload('coredns', 'coredns', 'coredns:1.12.0', 2),
    ],
    statefulsets: [workload('vmagent-main', 'vmagent', 'victoriametrics/vmagent:v1.131.0', 2, 1), workload('vmalertmanager-main', 'vmalertmanager', 'prom/alertmanager:v0.29.0', 1)],
    daemonsets: [],
    [`crd:vmsingles.${G}`]: [cr('main', 'operational', { retentionPeriod: '90d' })],
    [`crd:vmclusters.${G}`]: [],
    [`crd:vmagents.${G}`]: [cr('main', 'operational', { replicaCount: 2 })],
    [`crd:vmalerts.${G}`]: [cr('main', 'operational')],
    [`crd:vmalertmanagers.${G}`]: [cr('main', 'operational')],
    [`crd:vmservicescrapes.${G}`]: ['node-exporter', 'kube-state-metrics', 'kubelet', 'shop-api', 'payments'].map((n) => cr(n, 'operational')),
    [`crd:vmpodscrapes.${G}`]: [cr('jobs', 'operational'), cr('legacy', 'failed', {}, 'cannot parse relabelConfigs: unexpected action "keepp"')],
    [`crd:vmnodescrapes.${G}`]: [cr('cadvisor', 'operational')],
    [`crd:vmstaticscrapes.${G}`]: [],
    [`crd:vmprobes.${G}`]: [cr('public-sites', 'operational')],
    [`crd:vmscrapeconfigs.${G}`]: [],
    [`crd:vmrules.${G}`]: [cr('kubernetes-apps', 'operational'), cr('shop-slo', 'failed', {}, 'group "latency": cannot parse expr: unknown function "ratee"')],
};

/** The cluster chart, with no operator: only labels say what is what. */
const part = (name: string, component: string, image: string, want: number, ready = want, args: string[] = []): Obj => {
    const w = workload(name, 'victoria-metrics-cluster', image, want, ready, args);
    w.metadata.labels = { [N]: 'victoria-metrics-cluster', 'app.kubernetes.io/component': component };
    return w;
};
export const chart: Record<string, Obj[]> = {
    services: ['vminsert', 'vmselect', 'vmstorage'].map((c) => service(`vm-${c}`, { [N]: 'victoria-metrics-cluster', 'app.kubernetes.io/component': c })),
    deployments: [part('vm-vminsert', 'vminsert', 'victoriametrics/vminsert:v1.131.0-cluster', 2), part('vm-vmselect', 'vmselect', 'victoriametrics/vmselect:v1.131.0-cluster', 2)],
    statefulsets: [part('vm-vmstorage', 'vmstorage', 'victoriametrics/vmstorage:v1.131.0-cluster', 3, 2, ['--retentionPeriod=6'])],
    daemonsets: [],
};

export const empty: Record<string, Obj[]> = { services: [service('kubernetes', {})], deployments: [workload('coredns', 'coredns', 'coredns:1.12.0', 2)], statefulsets: [], daemonsets: [] };

// ----- the graphs --------------------------------------------------------------

function random(seed: number): () => number {
    return () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
    };
}

type Shape = [name: string, base: number, wobble: number, growth?: number];

const JOBS: [string, number, number][] = [['node-exporter', 12, 12], ['kubelet', 12, 12], ['shop-api', 8, 6], ['cadvisor', 12, 12], ['payments', 4, 3], ['kube-state-metrics', 1, 1], ['apiserver', 3, 3], ['public-sites', 5, 4]];
const GiB = 1024 ** 3;

const SHAPES: Record<string, Shape[]> = {
    'targets-by-job': JOBS.map(([j, n]) => [j, n, 0]),
    'targets-up-by-job': JOBS.map(([j, , up]) => [j, up, 0]),
    'targets-down': [['', 4, 0]],
    'samples-ingested': [['VictoriaMetrics', 48200, 0.05], ['Prometheus', 47100, 0.05]],
    'head-series': [['VictoriaMetrics', 1.42e6, 0.01, 0.04], ['Prometheus', 1.51e6, 0.01, 0.04]],
    'tsdb-disk': [['VictoriaMetrics', 61 * GiB, 0.002, 0.03], ['Prometheus', 196 * GiB, 0.002, 0.03]],
    'tsdb-volume-full': [['vmsingle-main', 0.61, 0.002, 0.03]],
    'vm-bytes-per-sample': [['VictoriaMetrics', 0.46, 0.01], ['Prometheus', 1.38, 0.01]],
    'vm-disk-used': [['10.42.1.17:8429', 0.61, 0.002, 0.03]],
    'vm-disk-parts': [['samples', 52 * GiB, 0.002, 0.03], ['index', 9 * GiB, 0.004, 0.02], ['free', 39 * GiB, 0.002, -0.04]],
    'vm-churn': [['', 38, 0.4]],
    'vm-slow-inserts': [['', 0.012, 0.5]],
    'vm-protocols': [['promremotewrite', 46900, 0.05], ['opentelemetry', 1300, 0.2]],
    'vm-merges': [['storage/inmemory', 1.4, 0.8], ['storage/small', 0.7, 1], ['storage/big', 0.2, 1], ['indexdb/file', 0.3, 1], ['indexdb/inmemory', 0.5, 1]],
    'vm-cache-miss': [['storage/tsid', 0.012, 0.3], ['promql/rollupResult', 0.18, 0.2], ['indexdb/tagFiltersToMetricIDs', 0.06, 0.3], ['storage/metricIDs', 0.003, 0.5]],
    'vm-query-rate': [['/api/v1/query', 9.2, 0.15], ['/api/v1/query_range', 3.1, 0.4], ['/api/v1/series', 0.2, 0.7], ['/api/v1/label/{}/values', 0.4, 0.6]],
    'vm-query-latency': [['/api/v1/query', 0.038, 0.2], ['/api/v1/query_range', 0.62, 0.4], ['/api/v1/series', 0.21, 0.4]],
    'vm-query-trouble': [['slow', 0.004, 1], ['failed', 0, 0]],
    'vm-memory': [['vmsingle-main', 0.58, 0.02], ['vmagent-main', 0.31, 0.03], ['vmalert-main', 0.12, 0.02]],
    'vm-agent-flow': [['scraped', 48000, 0.05], ['pushed to it', 1300, 0.2], ['sent on', 49100, 0.05]],
    'vm-agent-queue': [['1:secret-url', 21000, 0.9]],
    'vm-agent-trouble': [['scrapes failed', 0.13, 0.3], ['scrapes timed out', 0.03, 0.5], ['sends retried', 0, 0], ['blocks dropped', 0, 0]],
    'vm-alert-work': [['evaluated', 6.4, 0.02], ['failed', 0.03, 0.1], ['rounds missed', 0, 0]],
    'vm-warnings': [['read-only storage', 0, 0]],
};

const alert = (alertname: string, state: string, severity: string, namespace = '') => `alertname=${alertname}, alertstate=${state}, ${namespace ? `namespace=${namespace}, ` : ''}severity=${severity}`;
const ALERTS: [name: string, from: number, to: number][] = [
    [alert('Watchdog', 'firing', 'none'), 0, 1],
    [alert('TargetDown', 'pending', 'warning', 'shop'), 0.62, 0.66],
    [alert('TargetDown', 'firing', 'warning', 'shop'), 0.67, 1],
    [alert('KubePodCrashLooping', 'pending', 'warning', 'payments'), 0.2, 0.24],
    [alert('KubePodCrashLooping', 'firing', 'warning', 'payments'), 0.25, 0.41],
    [alert('ShopCheckoutErrors', 'firing', 'critical', 'shop'), 0.44, 0.52],
    [alert('CPUThrottlingHigh', 'pending', 'info', 'batch'), 0.93, 1],
];

export interface PanelOptions {
    /** Leaves out Prometheus' own metrics. */
    alone?: boolean;
    /** No metrics source at all. */
    none?: boolean;
    /** A source that has never seen VictoriaMetrics. */
    foreign?: boolean;
    warnings?: Record<string, number>;
}

/** The plugin's charts as the app would answer them, for the ids the manifest declares. */
export function panel(minutes = 360, opts: PanelOptions = {}): K8sDockside.ChartsPanel {
    const step = Math.max(15, (minutes * 60) / 120);
    const now = Date.UTC(2026, 11, 22, 14, 0) / 1000;
    const steps = 120;
    const series = (id: string): K8sDockside.ChartSeries[] => {
        if (id === 'alerts-active') return ALERTS.map(([name, from, to]) => ({ name, points: Array.from({ length: steps + 1 }, (_, i) => i).filter((i) => i / steps >= from && i / steps <= to).map((i) => ({ t: now - (steps - i) * step, v: 1 })) }));
        const shapes = id === 'vm-warnings' && opts.warnings ? Object.entries(opts.warnings).map(([k, v]): Shape => [k, v, 0]) : (SHAPES[id] ?? []);
        return shapes
            .filter(([name]) => !(opts.alone && name === 'Prometheus') && !(opts.foreign && (name === 'VictoriaMetrics' || id.startsWith('vm-') || id === 'tsdb-volume-full')))
            .map(([name, base, wobble, growth = 0], n) => {
                const rnd = random(id.length * 7919 + n * 104729 + 1);
                let drift = 0;
                return {
                    name,
                    points: Array.from({ length: steps + 1 }, (_, i) => {
                        drift = drift * 0.86 + (rnd() - 0.5) * wobble;
                        const day = wobble > 0.02 ? Math.sin((i / steps) * 6.3 + n) * wobble * 0.6 : 0;
                        const v = base * (1 + growth * (i / steps - 1)) * Math.max(0, 1 + drift + day);
                        return { t: now - (steps - i) * step, v: id === 'vm-merges' ? Math.round(v) : v };
                    }),
                };
            });
    };
    const service = opts.none ? '' : opts.foreign ? 'prometheus-operated' : 'vmsingle-main';
    return {
        attached: true,
        source: { endpoint: { namespace: opts.none ? '' : NS, service, port: 'http', path: '', url: '', source: 'discovered' }, configured: '', available: !opts.none, error: '', describe: opts.none ? '' : `${NS}/${service}:http` },
        range: minutes,
        charts: opts.none ? [] : (manifest.charts as { id: string; label: string; unit: string; description: string }[]).map((c) => ({ pluginId: 'victoriametrics', pluginName: 'VictoriaMetrics', id: c.id, label: c.label, unit: c.unit, description: c.description, series: series(c.id), error: '' })),
    };
}

// ----- VictoriaMetrics' own answers -------------------------------------------

const ERRORS = ['dial tcp4 10.42.3.9:8080: connect: connection refused', 'cannot read data: i/o timeout', 'unexpected status code returned when scraping "http://10.42.2.31:9102/metrics": 404; expecting 200', 'cannot perform request: x509: certificate signed by unknown authority'];

function activeTargets(): object[] {
    const out: object[] = [];
    const rnd = random(42);
    let e = 0;
    for (const [job, n, up] of JOBS) {
        for (let i = 0; i < n; i++) {
            const ok = i < up;
            const instance = `10.42.${i % 6}.${20 + i}:${9100 + job.length}`;
            out.push({ discoveredLabels: {}, labels: { job, instance }, scrapePool: `serviceScrape/${NS}/${job}/0`, scrapeUrl: `http://${instance}/metrics`, lastError: ok ? '' : ERRORS[e++ % ERRORS.length], lastScrape: '', lastScrapeDuration: ok ? 0.01 + rnd() * (job === 'cadvisor' ? 1.4 : 0.2) : 10, lastSamplesScraped: ok ? Math.round((job === 'kube-state-metrics' ? 90000 : job === 'cadvisor' ? 9000 : 1400) * (0.8 + rnd() * 0.4)) : 0, health: ok ? 'up' : 'down' });
        }
    }
    return out;
}

const METRICS: [string, number, number][] = [
    ['apiserver_request_duration_seconds_bucket', 118000, 44], ['shop_http_request_duration_seconds_bucket', 96000, 0], ['container_network_receive_bytes_total', 61000, 210], ['etcd_request_duration_seconds_bucket', 54000, 0], ['kube_pod_status_phase', 47000, 900], ['container_memory_working_set_bytes', 41000, 2400], ['container_cpu_usage_seconds_total', 40500, 3100], ['kubelet_runtime_operations_duration_seconds_bucket', 36000, 0], ['kube_pod_container_status_restarts_total', 22000, 800], ['node_cpu_seconds_total', 18400, 120], ['shop_cart_items', 17000, 0], ['kube_pod_info', 16000, 400], ['container_fs_usage_bytes', 14500, 60], ['node_filesystem_avail_bytes', 9800, 300], ['workqueue_queue_duration_seconds_bucket', 9400, 0], ['up', 57, 1200],
];

const QUERIES: [string, number, number, number, number][] = [
    ['topk(5, sum by (namespace, pod) (rate(container_cpu_cfs_throttled_seconds_total{container!="",container!="POD"}[5m])))', 21600, 61, 1.92, 88e6],
    ['histogram_quantile(0.99, sum by (le, verb, resource) (rate(apiserver_request_duration_seconds_bucket[5m])))', 86400, 12, 6.41, 412e6],
    ['sum by (node) (rate(container_cpu_usage_seconds_total{container!=""}[5m]))', 0, 1800, 0.031, 9e6],
    ['ALERTS{alertstate="firing"}', 0, 3600, 0.002, 1e6],
    ['count by (job) (up)', 21600, 240, 0.008, 2e6],
];

const top = (key: string, field: string, value: (q: (typeof QUERIES)[number]) => number) => ({ [key]: [...QUERIES].sort((a, b) => value(b) - value(a)).map((q) => ({ query: q[0], timeRangeSeconds: q[1], count: q[2], [field]: value(q) })) });

const rule = (name: string, state: string, severity: string, query: string, evaluationTime: number, extra: object = {}) => ({ state, name, query, type: 'alerting', labels: { severity }, lastError: '', health: 'ok', evaluationTime, lastSamples: 0, alerts: state === 'firing' ? [{}] : [], ...extra });

export const ANSWERS: Record<string, unknown> = {
    '/api/v1/targets': { status: 'success', data: { activeTargets: activeTargets(), droppedTargets: [] } },
    '/api/v1/status/tsdb': {
        status: 'success',
        data: {
            totalSeries: 1420000,
            seriesCountByMetricName: METRICS.map(([name, value, requestsCount]) => ({ name, value, requestsCount, lastRequestTimestamp: 0 })),
            seriesCountByLabelName: [{ name: '__name__', value: 1420000 }, { name: 'job', value: 1419000 }],
            seriesCountByLabelValuePair: [{ name: 'job=kubelet', value: 412000 }, { name: 'job=kube-state-metrics', value: 361000 }, { name: 'job=apiserver', value: 244000 }, { name: 'namespace=shop', value: 171000 }, { name: 'job=shop-api', value: 113000 }],
            labelValueCountByLabelName: [{ name: 'request_id', value: 41200 }, { name: 'id', value: 9200 }, { name: '__name__', value: 2900 }, { name: 'pod', value: 1840 }, { name: 'container_id', value: 1610 }, { name: 'le', value: 214 }],
        },
    },
    '/api/v1/status/top_queries': {
        ...top('topByCount', 'count', (q) => q[2]),
        ...top('topByAvgDuration', 'avgDurationSeconds', (q) => q[3]),
        ...top('topBySumDuration', 'sumDurationSeconds', (q) => q[2] * q[3]),
        ...top('topByAvgMemoryUsage', 'avgMemoryBytes', (q) => q[4]),
    },
    '/api/v1/rules': {
        status: 'success',
        data: {
            groups: [
                { name: 'kubernetes-apps', file: 'kubernetes-apps.yaml', interval: 30, rules: [rule('KubePodCrashLooping', 'inactive', 'warning', 'max_over_time(kube_pod_container_status_waiting_reason{reason="CrashLoopBackOff"}[5m]) >= 1', 0.041), rule('TargetDown', 'firing', 'warning', '100 * (count(up == 0) by (job, namespace) / count(up) by (job, namespace)) > 10', 0.012), rule('Watchdog', 'firing', 'none', 'vector(1)', 0.001)] },
                { name: 'cpu', file: 'cpu.yaml', interval: 30, rules: [rule('CPUThrottlingHigh', 'pending', 'info', 'sum(increase(container_cpu_cfs_throttled_periods_total[5m])) by (container, pod, namespace) / sum(increase(container_cpu_cfs_periods_total[5m])) by (container, pod, namespace) > 0.25', 0.9), { ...rule('node:cpu:rate5m', '', '', 'sum by (node) (rate(node_cpu_seconds_total{mode!="idle"}[5m]))', 0.21), type: 'recording', lastSamples: 12 }] },
                { name: 'apiserver-slo', file: 'slo.yaml', interval: 60, rules: [{ ...rule('apiserver:burnrate3d', '', '', 'sum(rate(apiserver_request_duration_seconds_bucket[3d])) by (cluster)', 38.4), type: 'recording', lastSamples: 1 }, rule('ShopCheckoutErrors', 'inactive', 'critical', 'shop_checkout_errors / shop_checkout_total > 0.05', 0.02, { health: 'err', lastError: 'cannot execute query: duplicate time series on the right side of `/ on()`' })] },
            ],
        },
    },
};

/** A stand-in for the app's bridge, over one of the clusters above. */
export function fakeBridge(kinds: Record<string, Obj[]>, opts: PanelOptions & { refuse?: string; theme?: string; asked?: { service: string; path: string }[]; say?: (text: string) => void; go?: (view: string) => void } = {}): K8sDockside.Bridge {
    const say = opts.say ?? (() => undefined);
    const bridge = {
        ready: async () => ({ pluginId: 'victoriametrics', contextId: 'c', contextName: 'prod-eu-west', plugin: { version: manifest.version, links: manifest.links }, theme: { base: opts.theme ?? 'dark', tokens: {} } }),
        list: async ({ kind }: { kind: string }) => {
            const items = kinds[kind];
            if (!items) throw new Error(`this cluster does not serve ${kind}`);
            return items;
        },
        charts: async ({ minutes }: { minutes?: number } = {}) => panel(minutes, opts),
        services: {
            get: async (request: { service: string; path: string }) => {
                opts.asked?.push(request);
                if (opts.refuse) throw new Error(opts.refuse);
                const body = Object.entries(ANSWERS).find(([path]) => request.path.endsWith(path))?.[1];
                return { service: `${NS}/${request.service}-main:http`, status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body ?? {}) };
            },
        },
        storage: { get: async () => null, set: async () => null },
        on: () => () => undefined,
        open: async (ref: { kind: string; name?: string }) => say(`Opens ${ref.kind} ${ref.name ?? ''}`),
        openView: async (id: string) => (opts.go ? opts.go(id) : undefined),
        openUrl: async (url: string) => say(`Opens ${url}`),
    };
    return bridge as unknown as K8sDockside.Bridge;
}
