import { describe, expect, it } from 'vitest';
import manifest from '../../plugin.json';
import { ANSWERS, chart, panel, single } from '../fixtures.js';
import { cardinality, explainScrape, poolName, pools, ruleGroups, targets, topQueries } from './apis.js';
import { componentsFrom, objectIssues, retentions, roleOf, type Estate } from './estate.js';
import { PROM, VM, jobs, lanes, latest, latestMax, overTime, secondsToFull } from './series.js';
import { fmt, retention, roughly } from './units.js';

const estate = (kinds: Record<string, K8sDockside.KubeObject[]>): Estate => ({ services: kinds.services ?? [], components: ['deployments', 'statefulsets', 'daemonsets'].flatMap((k) => componentsFrom(k, kinds[k] ?? [])), resources: {} });

describe('estate', () => {
    it('knows a component by the operator’s labels and by the charts’', () => {
        expect(roleOf({ 'app.kubernetes.io/name': 'vmsingle' })).toBe('single');
        expect(roleOf({ 'app.kubernetes.io/name': 'victoria-metrics-cluster', 'app.kubernetes.io/component': 'vmselect' })).toBe('select');
        // Older charts said it in `app`.
        expect(roleOf({ 'app.kubernetes.io/name': 'victoria-metrics-cluster', app: 'vmstorage' })).toBe('storage');
        expect(roleOf({ 'app.kubernetes.io/name': 'victoria-metrics-alert', 'app.kubernetes.io/component': 'alertmanager' })).toBe('alertmanager');
        expect(roleOf({ 'app.kubernetes.io/name': 'grafana' })).toBeNull();
        expect(roleOf()).toBeNull();
    });
    it('reads versions, replicas and retention off the workloads', () => {
        const e = estate(single);
        expect(e.components.map((c) => c.role).sort()).toEqual(['agent', 'alert', 'alertmanager', 'single']);
        expect(e.components.find((c) => c.role === 'single')).toMatchObject({ version: '1.131.0', retention: '90d', want: 1, ready: 1 });
        expect(retentions(estate(chart))).toEqual([{ name: 'vm-vmstorage', namespace: 'monitoring', value: '6' }]);
    });
    it('says what a missing replica means', () => {
        expect(objectIssues(estate(chart))[0]).toMatchObject({ tone: 'warn', title: 'vmstorage vm-vmstorage has 2 of 3 replicas ready' });
    });
    it('does not call one missing replica an outage', () => {
        const agent = objectIssues(estate(single)).find((i) => i.title.startsWith('vmagent'));
        expect(agent).toMatchObject({ tone: 'warn' });
        expect(agent!.detail).not.toContain('Nothing is scraped');
    });
    it('does not call a component scaled to zero on purpose broken', () => {
        const [w] = structuredClone(single.deployments ?? []);
        Object.assign(w!, { spec: { ...(w!.spec as object), replicas: 0 }, status: {} });
        expect(objectIssues({ services: [], resources: {}, components: componentsFrom('deployments', [w!]) })).toEqual([]);
    });
});

describe('series', () => {
    const p = panel();
    it('keeps the two engines apart', () => {
        expect(latest(p, 'tsdb-disk', PROM)!).toBeGreaterThan(latest(p, 'tsdb-disk', VM)! * 2);
        expect(latest(panel(360, { alone: true }), 'tsdb-disk', PROM)).toBeNull();
    });
    it('tells no value from zero', () => {
        expect(latest(null, 'targets-down')).toBeNull();
        expect(latest(p, 'vm-warnings', 'read-only storage')).toBe(0);
        expect(latest(p, 'vm-warnings', 'unreachable storage')).toBeNull();
    });
    it('does not count a series that ended as current', () => {
        const old = structuredClone(p);
        const c = old.charts.find((x) => x.id === 'targets-by-job')!;
        c.series[0]!.points = c.series[0]!.points.slice(0, 40);
        expect(jobs(old).map((j) => j.job)).not.toContain(c.series[0]!.name);
    });
    it('orders jobs worst first', () => {
        expect(jobs(p)[0]).toEqual({ job: 'shop-api', total: 8, up: 6, down: 2 });
    });
    it('works out what is firing and what was', () => {
        const all = lanes(p);
        expect(all.find((l) => l.alertname === 'TargetDown')).toMatchObject({ state: 'firing', namespace: 'shop' });
        expect(all.find((l) => l.alertname === 'ShopCheckoutErrors')?.state).toBe('');
        expect(all.find((l) => l.alertname === 'CPUThrottlingHigh')?.state).toBe('pending');
    });
    it('takes the highest, or the sum, at each moment', () => {
        expect(overTime(p, 'vm-memory', undefined, true).at(-1)!.v).toBeCloseTo(latestMax(p, 'vm-memory')!);
        expect(overTime(p, 'targets-by-job').at(-1)!.v).toBe(57);
    });
    it('forecasts from free space, rate and bytes per sample', () => {
        // 39 GiB / (48200/s * 0.46 B) is about three weeks.
        const days = secondsToFull(p)! / 86400;
        expect(days).toBeGreaterThan(15);
        expect(days).toBeLessThan(30);
        expect(secondsToFull(panel(360, { foreign: true }))).toBeNull();
    });
});

describe('units', () => {
    it('reads a bare retention as months, as VictoriaMetrics does', () => {
        expect(retention('14')).toBe('14 months');
        expect(retention('90d')).toBe('90 days');
        expect(retention('1y')).toBe('1 year');
        expect(retention('')).toContain('default');
    });
    it('writes numbers as the Prometheus plugin does', () => {
        expect(fmt(48213, 'ops/s')).toBe('48k/s');
        expect(fmt(1.42e6, 'count')).toBe('1.4M');
        expect(fmt(null, 'bytes')).toBe('—');
        expect(fmt(0.061, 'percent')).toBe('6.1%');
        expect(roughly(20 * 86400)).toBe('20 days');
    });
    it('keeps small rates apart', () => {
        expect([0.005, 0.01, 0.015, 0.1].map((v) => fmt(v, 'ops/s'))).toEqual(['0.005/s', '0.01/s', '0.015/s', '0.10/s']);
        expect(fmt(0, 'ops/s')).toBe('0/s');
    });
});

describe('what VictoriaMetrics answers', () => {
    it('cardinality, with and without use tracking', () => {
        const c = cardinality(ANSWERS['/api/v1/status/tsdb']);
        expect(c.total).toBe(1420000);
        expect(c.tracksUse).toBe(true);
        expect(c.metrics.filter((m) => m.requests === 0).length).toBe(5);
        expect(cardinality({ data: { totalSeries: 1, seriesCountByMetricName: [{ name: 'up', value: 1 }] } })).toMatchObject({ tracksUse: false, metrics: [{ requests: null }] });
    });
    it('targets, grouped worst first, with the pool named as people know it', () => {
        const all = targets(ANSWERS['/api/v1/targets']);
        expect(all).toHaveLength(57);
        expect(pools(all)[0]).toMatchObject({ name: 'monitoring/shop-api', down: 2 });
        expect(poolName('my/odd/pool')).toBe('my/odd/pool');
    });
    it('every error in the fixtures has an explanation', () => {
        for (const t of targets(ANSWERS['/api/v1/targets'])) if (t.error) expect(explainScrape(t.error), t.error).not.toBe('');
    });
    it('queries and rules', () => {
        expect(topQueries(ANSWERS['/api/v1/status/top_queries'], 'count')[0]).toMatchObject({ query: 'ALERTS{alertstate="firing"}', count: 3600 });
        const groups = ruleGroups(ANSWERS['/api/v1/rules']);
        expect(groups[2]!.rules[1]).toMatchObject({ ok: false, type: 'alerting' });
    });
    it('survives an answer that is not what it expects', () => {
        for (const junk of [null, undefined, 'no', [], { data: null }, { data: { groups: [null], activeTargets: 'x' } }]) {
            expect(targets(junk)).toEqual([]);
            expect(cardinality(junk).metrics).toEqual([]);
            expect(topQueries(junk, 'sum')).toEqual([]);
            expect(() => ruleGroups(junk)).not.toThrow();
        }
    });
});

describe('the manifest', () => {
    it('declares every service path the pages ask for', () => {
        const paths = Object.fromEntries(manifest.ui.services.map((s) => [s.id, s.paths]));
        expect(paths.select).toContain('/select/0/prometheus/api/v1/status/tsdb');
        expect(paths.single).toContain('/api/v1/targets');
    });
});
