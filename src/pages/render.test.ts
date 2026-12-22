// @vitest-environment happy-dom
//
// Does each page draw, for each kind of cluster it may meet? The model tests
// say the numbers are right; these say they reach the screen.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chart, empty, fakeBridge, single } from '../fixtures.js';

const PAGES: Record<string, () => Promise<unknown>> = {
    overview: () => import('./overview.js'),
    storage: () => import('./storage.js'),
    ingestion: () => import('./ingestion.js'),
    cardinality: () => import('./cardinality.js'),
    queries: () => import('./queries.js'),
    alerts: () => import('./alerts.js'),
};

async function settle(): Promise<void> {
    for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

async function render(page: string, kinds: Parameters<typeof fakeBridge>[0], opts: Parameters<typeof fakeBridge>[1] = {}): Promise<string> {
    document.body.innerHTML = '<div id="head"></div><div id="body"></div>';
    (globalThis as unknown as { k8sdockside: unknown }).k8sdockside = fakeBridge(kinds, opts);
    vi.resetModules();
    await PAGES[page]?.();
    await settle();
    return document.body.textContent ?? '';
}

declare function setImmediate(fn: (value: unknown) => void): void;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
    vi.useRealTimers();
});

describe.each(Object.keys(PAGES))('%s', (page) => {
    it.each([
        ['an operator install', single, {}],
        ['the cluster chart, with no operator', chart, {}],
        ['no metrics source', single, { none: true }],
        ['a metrics source that is not VictoriaMetrics', single, { foreign: true }],
        ['services that refuse', single, { refuse: 'not allowed to reach the service' }],
        ['no VictoriaMetrics at all', empty, {}],
    ] as const)('draws for %s', async (_name, kinds, opts) => {
        const text = await render(page, kinds, opts);
        expect(text).not.toContain('That did not work');
        expect(text).not.toMatch(/NaN|undefined|Infinity|\[object/);
        expect(text.length).toBeGreaterThan(80);
    });
});

describe('what the pages say', () => {
    it('overview: the same six tiles as Prometheus, side by side with it', async () => {
        const text = await render('overview', single);
        for (const label of ['Targets up', 'Firing alerts', 'Samples ingested', 'Active series', 'Data on disk', 'Fullest volume']) expect(text).toContain(label);
        expect(text).toContain('Side by side with Prometheus');
        expect(text).toContain('Prometheus: 1');
        expect(text).toContain('vmagent vmagent-main has 1 of 2 replicas ready');
    });
    it('overview: alone, it does not mention a Prometheus that is not there', async () => {
        const text = await render('overview', single, { alone: true });
        expect(text).toContain('The same graphs as Prometheus');
        expect(text).not.toContain('Prometheus: ');
    });
    it('overview: read-only storage outranks everything', async () => {
        const text = await render('overview', single, { warnings: { 'read-only storage': 1 } });
        expect(text).toContain('Needs help now');
        expect(text).toContain('Storage is read-only');
    });
    it('says when the graphs come from the wrong place', async () => {
        expect(await render('overview', single, { foreign: true })).toContain('holds no metrics about VictoriaMetrics itself');
    });
    it('storage: the headline leaves out what the graph leaves out', async () => {
        await render('storage', single);
        const now = (title: string) => [...document.querySelectorAll('.metric')].find((m) => m.querySelector('.metric-title')?.textContent === title)?.querySelector('.metric-now')?.textContent;
        // Free space is left out: 61 GiB, not 100.
        expect(parseFloat(now('Samples and index') ?? '')).toBeCloseTo(parseFloat(now('Data on disk') ?? ''), 0);
    });
    it('ingestion: says why targets are down', async () => {
        const text = await render('ingestion', single);
        expect(text).toContain('Why 4 targets are down');
        expect(text).toContain('Nothing listens on that port');
        expect(text).toContain('legacy is not in use');
    });
    it('cardinality: names the metrics nobody queries', async () => {
        const text = await render('cardinality', single);
        expect(text).toContain('Never queried');
        expect(text).toContain('shop_cart_items');
        expect(text).toContain('request_id');
    });
    it('alerts: a broken rule comes first', async () => {
        await render('alerts', single);
        const rows = [...document.querySelectorAll('tbody tr')].map((r) => r.textContent ?? '');
        expect(rows[0]).toContain('ShopCheckoutErrors');
        expect(rows[0]).toContain('duplicate time series');
    });
});

describe('asks the right service', () => {
    it.each([
        ['cardinality', single, 'single', '/api/v1/status/tsdb'],
        ['cardinality', chart, 'select-chart', '/select/0/prometheus/api/v1/status/tsdb'],
        ['queries', chart, 'select-chart', '/api/v1/status/top_queries'],
        ['ingestion', single, 'agent', '/api/v1/targets'],
        ['alerts', single, 'alert', '/api/v1/rules'],
    ] as const)('%s', async (page, kinds, service, path) => {
        const asked: { service: string; path: string }[] = [];
        await render(page, kinds, { asked });
        expect(asked[0]).toMatchObject({ service, path });
    });
});
