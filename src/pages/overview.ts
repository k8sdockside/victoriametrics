// The overview: is monitoring working, where does it hurt, and the same tiles,
// graphs and timeline as the built-in Prometheus plugin, in the same order.

import { ROLE_NAME, having, objectIssues, retentions, type Issue } from '../model/estate.js';
import { ALWAYS_ON, PROM, VM, answered, chartOf, jobs, lanes, latest, latestBy, latestMax, nowOf, overTime, secondsToFull, severityTone, stepOf, type Panel } from '../model/series.js';
import { duration, fmt, percent, plural, retention, roughly, type Tone } from '../model/units.js';
import { absent } from '../ui/absent.js';
import { sparkline } from '../ui/charts.js';
import { button, el, replace } from '../ui/dom.js';
import { graph, graphs, noGraphs, wrongSource } from '../ui/graphs.js';
import type { IconName } from '../ui/icons.js';
import { activeNow, timeline } from '../ui/lanes.js';
import { openView, rangeLabel, start, type State } from '../ui/page.js';
import { barList, card, clickable, gauge, heading, icon, nothing, open, openName, pill, segments, stat } from '../ui/parts.js';
import { pipeline } from '../ui/pipeline.js';

function metricIssues(panel: Panel): Issue[] {
    const out: Issue[] = [];
    const add = (tone: Issue['tone'], title: string, detail: string, view: string) => out.push({ tone, title, detail, ref: null, view });
    const zero = latestBy(panel, 'vm-warnings');
    if ((zero.get('read-only storage') ?? 0) > 0) add('error', 'Storage is read-only', 'The disk is below its free space limit, so new samples are refused. Free some space or grow the volume.', 'storage');
    if ((zero.get('unreachable storage') ?? 0) > 0) add('error', 'A vmstorage cannot be reached', 'vminsert is sending its samples to the other storage nodes instead.', 'storage');
    if ((zero.get('vmagent config rejected') ?? 0) > 0) add('error', 'The scrape configuration was rejected', 'The last one that worked is still in use, so new targets are not picked up. The log says which line is wrong.', 'ingestion');
    if ((zero.get('vmalert config rejected') ?? 0) > 0) add('error', 'vmalert rejected its rules', 'The last ones that worked are still in use.', 'alerts');
    if ((latest(panel, 'vm-agent-trouble', 'blocks dropped') ?? 0) > 0) add('error', 'vmagent is dropping samples', 'The storage refused them, and a dropped block is lost for good.', 'ingestion');
    const full = secondsToFull(panel);
    const used = latestMax(panel, 'vm-disk-used');
    if (used !== null && used > 0.85) add(used > 0.95 ? 'error' : 'warn', `The fullest disk is at ${fmt(used, 'percent')}`, full !== null ? `At this rate it is full in ${roughly(full)}, if nothing expires first.` : 'VictoriaMetrics turns read-only when it fills.', 'storage');
    const slow = latest(panel, 'vm-slow-inserts');
    if (slow !== null && slow > 0.05) add('warn', `${fmt(slow, 'percent')} of inserts are slow`, 'Above 5% for long usually means too little memory for the active series.', 'cardinality');
    const queue = latest(panel, 'vm-agent-queue');
    if (queue !== null && queue > 50 * 1024 * 1024) add('warn', `vmagent has ${fmt(queue, 'bytes')} waiting to be sent`, 'The storage cannot be reached or cannot keep up. The samples arrive late, not lost, while the queue has room.', 'ingestion');
    if ((latest(panel, 'vm-alert-work', 'failed') ?? 0) > 0) add('warn', 'Some rules fail to evaluate', 'An alert that cannot be evaluated cannot fire.', 'alerts');
    return out;
}

function verdict(state: State, issues: Issue[]): { tone: Tone; word: string; sentence: string } {
    const panel = state.panel;
    const firing = activeNow(panel).filter((l) => l.state === 'firing');
    const critical = firing.filter((l) => severityTone(l.severity) === 'error').length;
    const down = Math.round(latest(panel, 'targets-down') ?? 0);
    const worst = issues.find((i) => i.tone === 'error');
    if (worst) return { tone: 'error', word: 'Needs help now', sentence: `${worst.title}. ${worst.detail}` };
    if (critical) return { tone: 'error', word: `${plural(critical, 'critical alert')} firing`, sentence: `${plural(firing.length, 'alert')} in all. VictoriaMetrics itself is working.` };
    if (issues[0]) return { tone: 'warn', word: 'Needs attention', sentence: `${issues[0].title}. ${issues[0].detail}` };
    if (firing.length) return { tone: 'warn', word: `${plural(firing.length, 'alert')} firing`, sentence: 'None of them is critical. VictoriaMetrics itself is working.' };
    if (down) return { tone: 'warn', word: `${plural(down, 'target')} down`, sentence: 'Everything else is being scraped, stored and answered.' };
    if (!panel) return { tone: 'ok', word: 'Running', sentence: 'Every component is ready. Reading the graphs…' };
    if (!answered(panel)) return { tone: 'warn', word: 'Running, but not answering', sentence: 'Every component is ready, but no metrics source answered the app.' };
    return { tone: 'ok', word: 'All good', sentence: 'Everything is scraped, stored and answered, and nothing is firing.' };
}

function hero(state: State, issues: Issue[]): HTMLElement {
    const { panel, estate } = state;
    const v = verdict(state, issues);
    const total = latest(panel, 'targets-by-job');
    const up = latest(panel, 'targets-up-by-job') ?? 0;
    const used = latestMax(panel, 'vm-disk-used');
    const memory = latestMax(panel, 'vm-memory');
    const versions = [...new Set((estate?.components ?? []).filter((c) => c.role !== 'alertmanager').map((c) => c.version).filter(Boolean))];
    const cluster = estate ? having(estate, 'storage').length > 0 : false;
    const keeps = estate ? [...new Set(retentions(estate).map((r) => r.value).filter(Boolean))] : [];
    const level = (x: number, warn: number, bad: number): Tone => (x > bad ? 'error' : x > warn ? 'warn' : 'ok');
    const cell = (node: HTMLElement) => el('div', { class: 'hero-cell' }, node);
    return el(
        'section',
        { class: 'hero' },
        el(
            'div',
            { class: `hero-main t-${v.tone}` },
            el('div', { class: 'hero-verdict' }, el('span', { class: 'hero-word' }, v.word)),
            el('p', { class: 'hero-sentence' }, v.sentence),
            el(
                'div',
                { class: 'hero-meta' },
                pill(cluster ? 'cluster' : estate && having(estate, 'single').length ? 'single node' : 'no storage here'),
                ...versions.map((x) => pill(`v${x}`)),
                ...keeps.map((k) => pill(`keeps ${retention(k)}`)),
                answered(panel) ? pill(`graphs from ${panel?.source.describe}`) : null,
            ),
        ),
        cell(total ? gauge(percent(up, total), up < total ? 'warn' : 'ok', fmt(up / total, 'percent'), 'targets up') : gauge(0, '', '—', 'targets up')),
        cell(used !== null ? gauge(used * 100, level(used, 0.7, 0.85), fmt(used, 'percent'), 'fullest disk') : gauge(0, '', '—', 'fullest disk')),
        cell(memory !== null ? gauge(memory * 100, level(memory, 0.75, 0.9), fmt(memory, 'percent'), 'most memory used') : gauge(0, '', '—', 'most memory used')),
    );
}

/** The Prometheus overview's six tiles, in its order and its words. */
function tiles(state: State): HTMLElement {
    const p = state.panel;
    const total = latest(p, 'targets-by-job');
    const up = latest(p, 'targets-up-by-job') ?? 0;
    const down = total === null ? 0 : Math.round(total - up);
    const firing = activeNow(p).filter((l) => l.state === 'firing');
    const critical = firing.filter((l) => severityTone(l.severity) === 'error').length;
    const volume = latestMax(p, 'tsdb-volume-full') ?? latestMax(p, 'vm-disk-used');
    const volumeId = latestMax(p, 'tsdb-volume-full') !== null ? 'tsdb-volume-full' : 'vm-disk-used';
    const tile = (iconName: IconName, label: string, value: string, note: string, tone: Tone, points: { v: number }[], color: number, view: string, versus?: string | null) =>
        stat({
            icon: iconName,
            label,
            value,
            note,
            tone,
            color,
            extra: el('div', {}, versus ? el('div', { class: 'versus' }, versus) : null, sparkline(points.map((x) => x.v), color)),
            onPick: () => openView(view),
        });
    const engine = (id: string) => overTime(p, id, (s) => s === VM);
    const beside = (id: string, unit: string) => {
        const other = latest(p, id, PROM);
        return other === null ? null : `Prometheus: ${fmt(other, unit)}`;
    };
    return el(
        'section',
        { class: 'stats' },
        tile('target', 'Targets up', total === null ? '—' : `${Math.round(up)} / ${Math.round(total)}`, down ? `${plural(down, 'target')} down` : 'every target answering', down ? 'error' : 'ok', overTime(p, 'targets-up-by-job'), 0, 'ingestion'),
        tile(
            'bell',
            'Firing alerts',
            String(firing.length),
            critical ? `${critical} critical` : firing.length ? 'none critical' : 'quiet',
            critical ? 'error' : firing.length ? 'warn' : 'ok',
            overTime(p, 'alerts-active', (name) => /alertstate=firing/.test(name) && ![...ALWAYS_ON].some((a) => name.includes(`alertname=${a}`))),
            4,
            'alerts',
        ),
        tile('activity', 'Samples ingested', fmt(latest(p, 'samples-ingested', VM), 'ops/s'), 'written per second', '', engine('samples-ingested'), 0, 'ingestion', beside('samples-ingested', 'ops/s')),
        tile('layers', 'Active series', fmt(latest(p, 'head-series', VM), 'count'), 'written to in the last hour', '', engine('head-series'), 0, 'cardinality', beside('head-series', 'count')),
        tile('disk', 'Data on disk', fmt(latest(p, 'tsdb-disk', VM), 'bytes'), 'samples and index', '', engine('tsdb-disk'), 0, 'storage', beside('tsdb-disk', 'bytes')),
        tile('gauge', 'Fullest volume', fmt(volume, 'percent'), volume === null ? 'no volume found' : 'of a VictoriaMetrics volume', volume === null ? '' : volume > 0.85 ? 'error' : volume > 0.7 ? 'warn' : 'ok', overTime(p, volumeId, undefined, true), 0, 'storage'),
    );
}

function firingCard(panel: Panel): HTMLElement {
    const live = activeNow(panel);
    const now = nowOf(panel);
    const start0 = now - (panel?.range ?? 360) * 60;
    const list = el('ul', { class: 'firing' });
    for (const l of live.slice(0, 8)) {
        const since = l.since <= start0 + stepOf(panel) ? `over ${rangeLabel(panel?.range ?? 360)}` : duration(now - l.since);
        list.append(el('li', {}, pill(l.severity || 'no severity', severityTone(l.severity)), el('strong', {}, l.alertname), l.namespace ? el('span', { class: 'faint' }, l.namespace) : null, el('span', { class: 'when' }, `${l.state} ${since}`)));
    }
    const watchdog = lanes(panel).find((l) => l.alertname === 'Watchdog');
    return card(
        live.length ? 'Firing now' : 'Nothing firing',
        '',
        [
            live.length ? list : nothing('No alert is pending or firing. vmalert has to have a remote write address for its alerts to show here.', 'check'),
            watchdog && watchdog.state !== 'firing' ? nothing('Watchdog is not firing. It is meant to fire all the time, so rule evaluation may not be working.', 'alert') : null,
        ],
        { icon: 'bell', actions: [button(live.length > 8 ? `All ${live.length}` : 'Alerts & rules', () => openView('alerts'), { class: 'btn' })] },
    );
}

function healthCard(panel: Panel): HTMLElement {
    const all = jobs(panel);
    const rows = all.slice(0, 12).map((j) => ({
        label: j.job || '(no job label)',
        value: j.total,
        parts: [
            { label: `${j.up} up`, value: j.up, tone: 'ok' as Tone },
            { label: `${j.down} down`, value: j.down, tone: 'error' as Tone },
        ],
        note: j.down ? `${j.down} down` : '',
    }));
    return card('Scrape health', all.length ? 'Targets per job, the ones with trouble first.' : '', [rows.length ? barList(rows, (n) => String(n)) : nothing('No scrape targets are reported.'), all.length > 12 ? el('p', { class: 'note' }, `+ ${plural(all.length - 12, 'more job')}`) : null], {
        icon: 'target',
        actions: [button('Every target', () => openView('ingestion'), { class: 'btn' })],
    });
}

function issuesCard(issues: Issue[]): HTMLElement | null {
    if (!issues.length) return null;
    const list = el('ul', { class: 'issues' });
    for (const i of issues.slice(0, 8)) {
        const row = el('li', { class: `issue t-${i.tone}` }, icon('alert'), el('div', { class: 'issue-title' }, i.title), el('div', { class: 'issue-detail' }, i.detail));
        list.append(clickable(row, () => (i.ref ? open(i.ref) : openView(i.view ?? 'overview')), i.title));
    }
    return card('Needs attention', 'Worst first. Each row opens what it is about.', [list, issues.length > 8 ? el('p', { class: 'note' }, `+ ${issues.length - 8} more`) : null], { icon: 'alert' });
}

function componentsCard(state: State): HTMLElement {
    const rows = (state.estate?.components ?? []).map((c) =>
        el(
            'tr',
            {},
            el('td', {}, ROLE_NAME[c.role]),
            el('td', {}, openName(c.name, { kind: c.kind, namespace: c.namespace, name: c.name })),
            el('td', { class: 'faint' }, c.namespace),
            el('td', {}, c.version ? `v${c.version}` : '—'),
            el('td', {}, segments([{ label: `${c.ready} ready`, value: c.ready, tone: 'ok' }, { label: `${c.want - c.ready} not ready`, value: Math.max(0, c.want - c.ready), tone: 'error' }])),
            el('td', { class: 'num' }, `${c.ready} / ${c.want}`),
        ),
    );
    if (!rows.length) return card('Components', '', [nothing('Services with VictoriaMetrics’ labels are here, but none of its workloads could be read.')], { icon: 'server' });
    const head = el('tr', {}, ...['Component', 'Name', 'Namespace', 'Version', 'Replicas', ''].map((h) => el('th', {}, h)));
    return card('Components', '', [el('div', { class: 'table-wrap' }, el('table', { class: 'data' }, el('thead', {}, head), el('tbody', {}, ...rows)))], { icon: 'server' });
}

function foot(state: State): HTMLElement {
    const links = state.ctx.plugin?.links ?? [];
    return el('footer', { class: 'foot' }, el('span', {}, state.ctx.plugin?.version ? `Plugin ${state.ctx.plugin.version}` : 'About'), ...links.map((l) => button(l.label, () => void k8sdockside.openUrl(l.url), { class: 'link-name' })));
}

start({
    head: (state, controls) => heading('VictoriaMetrics', state.ctx.contextName, controls),
    draw: (state, body) => {
        const { estate, panel } = state;
        if (!estate) return;
        const gone = absent(estate);
        if (gone) {
            replace(body, gone, foot(state));
            return;
        }
        const issues = [...objectIssues(estate), ...metricIssues(panel)].sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'error' ? -1 : 1));
        const none = noGraphs(panel, state.errors.get('graphs'));
        const both = latest(panel, 'head-series', PROM) !== null;
        const flow = card('From target to answer', 'Live rates. A wire that stands still has nothing moving through it. Pick a box to open its page.', [pipeline(estate, panel)], { icon: 'flow' });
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
            el('div', { class: 'grid grid-2' }, firingCard(panel), healthCard(panel)),
            card('Alert timeline', '', [chartOf(panel, 'alerts-active')?.error ? nothing(chartOf(panel, 'alerts-active')?.error ?? '', 'alert') : timeline(panel)], { icon: 'clock' }),
            el('h2', { class: 'section-title' }, both ? 'Side by side with Prometheus' : 'The same graphs as Prometheus'),
            el('p', { class: 'note section-note' }, both ? 'Both store metrics about themselves here, so both are drawn on the same axes.' : 'These measure what the Prometheus plugin’s overview measures, in the same units. When the metrics of a Prometheus are stored here too, it is drawn beside VictoriaMetrics.'),
            graphs(
                graph(panel, 'samples-ingested'),
                graph(panel, 'head-series'),
                graph(panel, 'tsdb-disk'),
                graph(panel, 'vm-bytes-per-sample'),
                graph(panel, 'targets-up-by-job', { title: 'Targets up by job' }),
                graph(panel, volumeChart(panel), { title: 'Volumes full', now: 'max' }),
            ),
            el('h2', { class: 'section-title' }, 'How VictoriaMetrics is doing'),
            el('p', { class: 'note section-note' }, 'What only it reports about itself.'),
            graphs(graph(panel, 'vm-query-rate', { name: api, stacked: true }), graph(panel, 'vm-query-latency', { name: api, now: 'max' }), graph(panel, 'vm-churn'), graph(panel, 'vm-slow-inserts')),
            componentsCard(state),
            foot(state),
        );
    },
});

function api(path: string): string {
    return path.replace(/^.*\/api\/v1\//, '');
}

function volumeChart(panel: Panel): string {
    return latestMax(panel, 'tsdb-volume-full') !== null ? 'tsdb-volume-full' : 'vm-disk-used';
}
