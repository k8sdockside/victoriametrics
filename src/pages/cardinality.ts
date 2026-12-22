// Cardinality: which metrics and labels make the most series, and which of
// them nobody has ever queried.
//
// The counts come from /api/v1/status/tsdb and are for one day (UTC): today's.

import { cardinality, type Cardinality, type Count } from '../model/apis.js';
import { compact, plural } from '../model/units.js';
import { absent } from '../ui/absent.js';
import { askStore } from '../ui/ask.js';
import { treemapChart } from '../ui/charts.js';
import { button, el, replace } from '../ui/dom.js';
import { graph, graphs, noGraphs } from '../ui/graphs.js';
import { message, start, type State } from '../ui/page.js';
import { barList, card, heading, nothing, stat } from '../ui/parts.js';

let data: Cardinality | null = null;
let from = '';
let why = '';
let metric = '';
let round = 0;

async function read(state: State): Promise<string> {
    if (!state.estate) return '';
    const mine = ++round;
    try {
        // A metric name goes into a selector as a quoted string; JSON quotes as PromQL does.
        const answer = await askStore(state.estate, '/api/v1/status/tsdb', { topN: 40, ...(metric ? { 'match[]': `{__name__=${JSON.stringify(metric)}}` } : {}) }, true);
        if (mine !== round) return '';
        data = cardinality(answer.body);
        from = answer.from;
        why = '';
    } catch (err) {
        if (mine === round) why = message(err);
    }
    return JSON.stringify([metric, why, data]);
}

function focus(state: State, name: string): void {
    metric = name;
    data = null;
    state.draw();
    void read(state).then(() => state.draw());
}

const bars = (list: Count[], color: number, onPick?: (name: string) => void) => (list.length ? barList(list.slice(0, 12).map((c) => ({ label: c.name, value: c.value, color, ...(onPick ? { onPick: () => onPick(c.name) } : {}) })), compact) : nothing('Nothing counted.'));

start({
    kinds: [],
    head: (_state, controls) => heading('Cardinality', 'Every distinct set of labels is a series, and series are what cost memory.', controls),
    extra: read,
    draw: (state, body) => {
        const { estate, panel } = state;
        if (!estate) return;
        const gone = absent(estate);
        if (gone) {
            replace(body, gone);
            return;
        }
        const none = noGraphs(panel, state.errors.get('graphs'));
        const trend = none ?? graphs(graph(panel, 'head-series'), graph(panel, 'vm-churn'), graph(panel, 'vm-slow-inserts'), graph(panel, 'vm-memory', { now: 'max' }));
        if (!data) {
            replace(body, why ? nothing(`The series could not be counted. ${why}`, 'alert') : nothing('Counting series…', 'clock'), el('div', { class: 'gap' }), trend);
            return;
        }
        const d = data;
        const top = d.metrics[0];
        const unused = d.metrics.filter((m) => m.requests === 0);
        const share = (n: number) => `${((n / Math.max(1, d.total)) * 100).toFixed(1)}% of all series`;
        // The label with the most values is usually the one to drop.
        const worst = d.values.filter((v) => v.name !== '__name__')[0];
        const map = d.metrics.map((m) => ({ id: m.name, label: m.name, sub: compact(m.value), value: m.value, color: m.requests === 0 ? 4 : 0, tone: '', tip: `${m.name}: ${m.value} series, ${share(m.value)}${m.requests === null ? '' : m.requests ? `, queried ${plural(m.requests, 'time')}` : ', never queried'}`, onPick: () => focus(state, m.name) }));
        replace(
            body,
            metric ? el('div', { class: 'toolbar' }, button('← All metrics', () => focus(state, ''), { class: 'btn' }), el('strong', { class: 'mono' }, metric)) : null,
            why ? nothing(`This is the last count that worked. ${why}`, 'alert') : null,
            el(
                'section',
                { class: 'stats' },
                stat({ icon: 'layers', label: metric ? 'Series of this metric' : 'Series today', value: compact(d.total), note: 'since midnight UTC', color: 0 }),
                metric ? null : stat({ icon: 'chart', label: 'Biggest metric', value: top ? compact(top.value) : '—', note: top?.name ?? '', color: 0 }),
                stat({ icon: 'activity', label: 'Label with most values', value: worst ? compact(worst.value) : '—', note: worst?.name ?? '', color: 2 }),
                metric ? null : stat({ icon: 'search', label: 'Never queried', value: d.tracksUse ? String(unused.length) : '—', note: d.tracksUse ? `of the ${d.metrics.length} biggest metrics` : 'this server does not count use', color: 4 }),
            ),
            metric
                ? null
                : card('Where the series are', `The ${d.metrics.length} biggest metrics, sized by their series${d.tracksUse ? '; the other colour has never been queried' : ''}. Pick one to see its labels. From ${from}.`, [d.metrics.length ? treemapChart(map, 340) : nothing('No series were written today.')], { icon: 'layers' }),
            el(
                'div',
                { class: 'grid grid-2' },
                card('Values per label', 'A label with thousands of values, such as a request id, multiplies every metric it is on.', [bars(d.values, 2)], { icon: 'activity' }),
                card('Series per label=value', 'The pairs most series carry. A job here is the exporter to look at first.', [bars(d.pairs, 0)], { icon: 'target' }),
            ),
            unused.length && !metric
                ? card('Stored, but never queried', 'Not asked for since the server began counting, by a dashboard, a rule or a person. Drop them with a metricRelabelConfigs rule on the scrape, once you are sure nothing uses them rarely.', [bars(unused, 4, (n) => focus(state, n))], { icon: 'search' })
                : null,
            trend,
        );
    },
});
