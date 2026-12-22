// Reading the plugin's charts: the latest value, a value over time, and which
// alerts were active when. The rules are the built-in Prometheus plugin's --
// what counts as current, how an alert's runs are joined -- because the two
// overviews must not disagree about the same samples.

export type Panel = K8sDockside.ChartsPanel | null;
export interface Point {
    t: number;
    v: number;
}

export const VM = 'VictoriaMetrics';
export const PROM = 'Prometheus';

export function chartOf(panel: Panel, id: string): K8sDockside.Chart | null {
    return panel?.charts.find((c) => c.id === id) ?? null;
}

export function answered(panel: Panel): boolean {
    return !!panel?.source.available;
}

/** The app asks for 120 steps over the range, never finer than 15 seconds. */
export function stepOf(panel: Panel): number {
    return Math.max(15, ((panel?.range || 60) * 60) / 120);
}

/** The newest sample anywhere, which is "now" as far as the charts know. */
export function nowOf(panel: Panel): number {
    let t = 0;
    for (const c of panel?.charts ?? []) for (const s of c.series) t = Math.max(t, s.points[s.points.length - 1]?.t ?? 0);
    return t || Date.now() / 1000;
}

/** Each series' last sample -- only if it is current: a job gone an hour ago is not up now. */
export function latestBy(panel: Panel, id: string): Map<string, number> {
    const out = new Map<string, number>();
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

/** The sum of the current values, or null when there are none -- which is not zero. */
export function latest(panel: Panel, id: string, series?: string): number | null {
    const by = latestBy(panel, id);
    if (series !== undefined) return by.get(series) ?? null;
    return by.size ? [...by.values()].reduce((a, b) => a + b, 0) : null;
}

export function latestMax(panel: Panel, id: string): number | null {
    const values = [...latestBy(panel, id).values()];
    return values.length ? Math.max(...values) : null;
}

/** The chosen series added together at each moment -- or the highest of them. */
export function overTime(panel: Panel, id: string, keep: (name: string) => boolean = () => true, max = false): Point[] {
    const at = new Map<number, number>();
    for (const s of chartOf(panel, id)?.series ?? []) {
        if (!keep(s.name)) continue;
        for (const p of s.points) {
            if (!Number.isFinite(p.v)) continue;
            const had = at.get(p.t);
            at.set(p.t, had === undefined ? p.v : max ? Math.max(had, p.v) : had + p.v);
        }
    }
    return [...at].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }));
}

/** "alertname=X, alertstate=firing" -> its labels. A series with no legend is named so. */
export function labelsIn(name: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const part of name.split(', ')) {
        const i = part.indexOf('=');
        if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
    }
    return out;
}

// ----- alerts ----------------------------------------------------------------

/** Alerts that fire on purpose, all the time. Counting them would make every healthy cluster look broken. */
export const ALWAYS_ON = new Set(['Watchdog', 'InfoInhibitor']);

const RANK: Record<string, number> = { critical: 0, error: 0, high: 0, page: 0, warning: 1, warn: 1, medium: 1, info: 2, low: 2, none: 3, '': 3 };

export function severityRank(s: string): number {
    return RANK[s.toLowerCase()] ?? 2.5;
}

export function severityTone(s: string): 'error' | 'warn' | 'info' | 'none' {
    const r = severityRank(s);
    return r === 0 ? 'error' : r === 1 ? 'warn' : r === 2 ? 'info' : 'none';
}

export interface Run {
    start: number;
    end: number;
}

export interface Lane {
    alertname: string;
    namespace: string;
    severity: string;
    firing: Run[];
    pending: Run[];
    state: 'firing' | 'pending' | '';
    since: number;
    last: number;
}

function runs(points: Point[], step: number): Run[] {
    const out: Run[] = [];
    for (const p of points) {
        const cur = out[out.length - 1];
        if (cur && p.t - cur.end <= step * 1.5) cur.end = p.t;
        else out.push({ start: p.t, end: p.t });
    }
    return out;
}

/** One lane per alert and namespace, worst and most recent first. */
export function lanes(panel: Panel): Lane[] {
    const step = stepOf(panel);
    const now = nowOf(panel);
    const by = new Map<string, Lane>();
    for (const s of chartOf(panel, 'alerts-active')?.series ?? []) {
        const l = labelsIn(s.name);
        if (!l.alertname) continue;
        const key = `${l.alertname}|${l.namespace ?? ''}`;
        let lane = by.get(key);
        if (!lane) by.set(key, (lane = { alertname: l.alertname, namespace: l.namespace ?? '', severity: '', firing: [], pending: [], state: '', since: 0, last: 0 }));
        lane.severity ||= l.severity ?? '';
        (l.alertstate === 'firing' ? lane.firing : lane.pending).push(...runs(s.points, step));
    }
    for (const lane of by.values()) {
        lane.firing.sort((a, b) => a.start - b.start);
        lane.pending.sort((a, b) => a.start - b.start);
        const f = lane.firing[lane.firing.length - 1];
        const p = lane.pending[lane.pending.length - 1];
        if (f && now - f.end <= step * 1.5) [lane.state, lane.since] = ['firing', f.start];
        else if (p && now - p.end <= step * 1.5) [lane.state, lane.since] = ['pending', p.start];
        lane.last = Math.max(f?.end ?? 0, p?.end ?? 0);
    }
    const order = { firing: 0, pending: 1, '': 2 };
    return [...by.values()].sort((a, b) => order[a.state] - order[b.state] || severityRank(a.severity) - severityRank(b.severity) || b.last - a.last || a.alertname.localeCompare(b.alertname));
}

export interface Job {
    job: string;
    total: number;
    up: number;
    down: number;
}

/** Scrape health per job, worst first. */
export function jobs(panel: Panel): Job[] {
    const ups = latestBy(panel, 'targets-up-by-job');
    return [...latestBy(panel, 'targets-by-job')]
        .map(([job, n]) => {
            const total = Math.round(n);
            const up = Math.min(total, Math.round(ups.get(job) ?? total));
            return { job, total, up, down: total - up };
        })
        .sort((a, b) => b.down - a.down || b.total - a.total || a.job.localeCompare(b.job));
}

/**
 * Seconds until the disk is full at today's rate, if nothing expired: free
 * space over what each second of samples takes. Null when a number is missing.
 */
export function secondsToFull(panel: Panel): number | null {
    const free = latest(panel, 'vm-disk-parts', 'free');
    const rate = latest(panel, 'samples-ingested', VM);
    const each = latest(panel, 'vm-bytes-per-sample', VM);
    if (free === null || !rate || !each) return null;
    return Math.max(0, free) / (rate * each);
}

/** `/select/{}/prometheus/api/v1/query_range` and `/api/v1/query_range` are the same API to a reader. */
export function apiName(path: string): string {
    return path.replace(/^.*\/api\/v1\//, '');
}
