// VictoriaMetrics' own answers, read defensively: each comes from a server
// whose version we do not choose, and a field may not be there.

type Dict = Record<string, unknown>;
const dict = (v: unknown): Dict => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {});
const list = (v: unknown): Dict[] => (Array.isArray(v) ? v.map(dict) : []);
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// ----- cardinality: /api/v1/status/tsdb --------------------------------------

export interface Count {
    name: string;
    value: number;
}

export interface MetricCount extends Count {
    /** Times it was queried since the server began counting; null when it does not count. */
    requests: number | null;
}

export interface Cardinality {
    total: number;
    metrics: MetricCount[];
    labels: Count[];
    pairs: Count[];
    values: Count[];
    /** Whether the server counts which metrics are queried (-storage.trackMetricNamesStats). */
    tracksUse: boolean;
}

export function cardinality(raw: unknown): Cardinality {
    const data = dict(dict(raw).data);
    const counts = (key: string): Count[] => list(data[key]).map((e) => ({ name: str(e.name), value: num(e.value) }));
    const metrics = list(data.seriesCountByMetricName).map((e) => ({ name: str(e.name), value: num(e.value), requests: e.requestsCount === undefined ? null : num(e.requestsCount) }));
    return { total: num(data.totalSeries), metrics, labels: counts('seriesCountByLabelName'), pairs: counts('seriesCountByLabelValuePair'), values: counts('labelValueCountByLabelName'), tracksUse: metrics.some((m) => m.requests !== null) };
}

// ----- queries: /api/v1/status/top_queries ----------------------------------

export type QueryOrder = 'sum' | 'avg' | 'count' | 'memory';

export interface TopQuery {
    query: string;
    rangeSeconds: number;
    count: number;
    value: number;
}

const ORDER_KEYS: Record<QueryOrder, [string, string]> = {
    sum: ['topBySumDuration', 'sumDurationSeconds'],
    avg: ['topByAvgDuration', 'avgDurationSeconds'],
    count: ['topByCount', 'count'],
    memory: ['topByAvgMemoryUsage', 'avgMemoryBytes'],
};

export function topQueries(raw: unknown, order: QueryOrder): TopQuery[] {
    const [key, field] = ORDER_KEYS[order];
    return list(dict(raw)[key]).map((e) => ({ query: str(e.query), rangeSeconds: num(e.timeRangeSeconds), count: num(e.count), value: num(e[field]) }));
}

// ----- targets: /api/v1/targets ------------------------------------------------

export interface Target {
    pool: string;
    url: string;
    instance: string;
    health: 'up' | 'down' | 'unknown';
    error: string;
    seconds: number;
    samples: number;
}

/** `serviceScrape/monitoring/node-exporter/0` is how the operator writes a pool; the middle is what a person knows. */
export function poolName(pool: string): string {
    const parts = pool.split('/');
    return parts.length === 4 ? `${parts[1]}/${parts[2]}` : pool;
}

export function targets(raw: unknown): Target[] {
    return list(dict(dict(raw).data).activeTargets).map((t) => {
        const labels = dict(t.labels);
        const health = str(t.health);
        return {
            pool: str(t.scrapePool) || str(labels.job),
            url: str(t.scrapeUrl),
            instance: str(labels.instance) || str(t.scrapeUrl),
            health: health === 'up' || health === 'down' ? health : 'unknown',
            error: str(t.lastError),
            seconds: num(t.lastScrapeDuration),
            samples: num(t.lastSamplesScraped),
        };
    });
}

export interface Pool {
    name: string;
    targets: Target[];
    up: number;
    down: number;
    samples: number;
}

export function pools(all: Target[]): Pool[] {
    const by = new Map<string, Pool>();
    for (const t of all) {
        const name = poolName(t.pool);
        let pool = by.get(name);
        if (!pool) by.set(name, (pool = { name, targets: [], up: 0, down: 0, samples: 0 }));
        pool.targets.push(t);
        pool.samples += t.samples;
        if (t.health === 'up') pool.up++;
        if (t.health === 'down') pool.down++;
    }
    return [...by.values()].sort((a, b) => b.down - a.down || b.targets.length - a.targets.length || a.name.localeCompare(b.name));
}

/** What a scrape error means and where to look, for the ones people meet. */
export function explainScrape(error: string): string {
    const e = error.toLowerCase();
    if (/refused/.test(e)) return 'Nothing listens on that port. Check the port in the scrape object and that the container is up.';
    if (/no such host|lookup/.test(e)) return 'The name does not resolve. The Service may be gone.';
    if (/timeout|timed out|deadline/.test(e)) return 'No answer in time. A network policy may block vmagent, or the target is slow: raise scrapeTimeout.';
    if (/x509|certificate|tls/.test(e)) return 'TLS failed. Set the CA, or the scheme does not match the port.';
    if (/\b401\b|\b403\b|unauthor|forbidden/.test(e)) return 'The target wants credentials, or vmagent’s service account lacks the right to read its metrics.';
    if (/\b404\b/.test(e)) return 'The path is wrong: the target answers, but not at this metrics path.';
    if (/\b5\d\d\b/.test(e)) return 'The target itself failed to produce its metrics. Its log will say why.';
    if (/max_?scrape_?size|exceeds/.test(e)) return 'The page of metrics is bigger than maxScrapeSize allows.';
    if (/parse|unmarshal/.test(e)) return 'What came back is not metrics. The path may point at a web page.';
    return '';
}

// ----- rules: /api/v1/rules --------------------------------------------------

export interface Rule {
    name: string;
    group: string;
    type: 'alerting' | 'recording';
    state: string;
    ok: boolean;
    error: string;
    query: string;
    seconds: number;
    samples: number;
    severity: string;
    active: number;
}

export interface RuleGroup {
    name: string;
    file: string;
    interval: number;
    rules: Rule[];
    seconds: number;
}

export function ruleGroups(raw: unknown): RuleGroup[] {
    return list(dict(dict(raw).data).groups).map((g) => {
        const rules = list(g.rules).map((r): Rule => ({
            name: str(r.name),
            group: str(g.name),
            type: r.type === 'recording' ? 'recording' : 'alerting',
            state: str(r.state),
            ok: !str(r.lastError) && str(r.health) !== 'err',
            error: str(r.lastError),
            query: str(r.query),
            seconds: num(r.evaluationTime),
            samples: num(r.lastSamples),
            severity: str(dict(r.labels).severity),
            active: Array.isArray(r.alerts) ? r.alerts.length : 0,
        }));
        return { name: str(g.name), file: str(g.file), interval: num(g.interval), rules, seconds: rules.reduce((n, r) => n + r.seconds, 0) };
    });
}
