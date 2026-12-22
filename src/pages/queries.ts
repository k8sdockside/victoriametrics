// Queries: how many, how fast, and which of them cost the most.

import { topQueries, type QueryOrder, type TopQuery } from '../model/apis.js';
import { apiName, latest, latestMax } from '../model/series.js';
import { duration, fmt, plural } from '../model/units.js';
import { absent } from '../ui/absent.js';
import { askStore } from '../ui/ask.js';
import { el, replace } from '../ui/dom.js';
import { graph, graphs, noGraphs, wrongSource } from '../ui/graphs.js';
import { message, start } from '../ui/page.js';
import { card, heading, meter, nothing, segmented, stat } from '../ui/parts.js';

let raw: unknown = null;
let from = '';
let why = '';
let order: QueryOrder = 'sum';

const ORDERS: { value: QueryOrder; label: string; note: string; unit: string }[] = [
    { value: 'sum', label: 'Total time', note: 'What keeps the server busiest: slow, or merely asked for all the time.', unit: 'seconds' },
    { value: 'avg', label: 'Slowest', note: 'What a person waits for.', unit: 'seconds' },
    { value: 'count', label: 'Most often', note: 'Usually a dashboard on a short refresh, or a rule.', unit: 'count' },
    { value: 'memory', label: 'Most memory', note: 'What can take the server down when several run at once.', unit: 'bytes' },
];

function ranks(list: TopQuery[], unit: string): HTMLElement {
    const max = Math.max(...list.map((q) => q.value), 1e-9);
    return el('ol', { class: 'ranks' }, ...list.map((q) => el('li', {}, el('code', { class: 'mono query' }, q.query), el('div', { class: 'rank-top' }, el('span', { class: 'faint' }, `${plural(q.count, 'time')}, ${q.rangeSeconds ? `over ${duration(q.rangeSeconds)} of data` : 'at one moment'}`), meter((q.value / max) * 100, 'info'), el('strong', {}, unit === 'count' ? `${q.value}×` : fmt(q.value, unit))))));
}

start({
    kinds: [],
    head: (_state, controls) => heading('Queries', 'How many, how fast, and which of them cost the most.', controls),
    extra: async (state) => {
        try {
            const answer = await askStore(state.estate!, '/api/v1/status/top_queries', { topN: 15, maxLifetime: '30m' }, false);
            raw = answer.body;
            from = answer.from;
            why = '';
        } catch (err) {
            why = message(err);
        }
        return JSON.stringify([why, raw]);
    },
    draw: (state, body) => {
        const { estate, panel } = state;
        if (!estate) return;
        const gone = absent(estate);
        if (gone) {
            replace(body, gone);
            return;
        }
        const none = noGraphs(panel, state.errors.get('graphs'));
        const chosen = ORDERS.find((o) => o.value === order) ?? ORDERS[0]!;
        const list = topQueries(raw, order).filter((q) => q.query);
        const slow = latest(panel, 'vm-query-trouble', 'slow');
        const failed = latest(panel, 'vm-query-trouble', 'failed');
        const p99 = latestMax(panel, 'vm-query-latency');
        replace(
            body,
            none ?? wrongSource(panel),
            el(
                'section',
                { class: 'stats' },
                stat({ icon: 'search', label: 'Queries', value: fmt(latest(panel, 'vm-query-rate'), 'ops/s'), note: 'rules and dashboards included', color: 0 }),
                stat({ icon: 'clock', label: 'Slowest p99', value: fmt(p99, 'seconds'), note: '99 of 100 finish within this', color: 0, tone: p99 === null ? '' : p99 > 5 ? 'warn' : 'ok' }),
                stat({ icon: 'alert', label: 'Slow', value: fmt(slow, 'ops/s'), note: 'over 5 s, by default', color: 0, tone: slow === null ? '' : slow > 0 ? 'warn' : 'ok' }),
                stat({ icon: 'alert', label: 'Failed', value: fmt(failed, 'ops/s'), note: 'answered with an error', color: 0, tone: failed === null ? '' : failed > 0 ? 'warn' : 'ok' }),
            ),
            none ? null : graphs(graph(panel, 'vm-query-rate', { name: apiName, stacked: true }), graph(panel, 'vm-query-latency', { name: apiName, now: 'max' }), graph(panel, 'vm-query-trouble')),
            el('div', { class: 'gap' }),
            card(
                'The queries that cost the most',
                `${chosen.note} From the last 30 minutes${from ? `, as ${from} saw them` : ''}.`,
                [raw ? (list.length ? ranks(list, chosen.unit) : nothing('No query was worth recording: the server skips those under a millisecond.', 'check')) : why ? nothing(`The queries could not be read. ${why}`, 'alert') : nothing('Asking…', 'clock')],
                {
                    icon: 'search',
                    actions: [
                        segmented(ORDERS, order, (v) => {
                            order = v;
                            state.draw();
                        }, 'Rank by'),
                    ],
                },
            ),
        );
    },
});
