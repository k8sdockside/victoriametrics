// Storage: what fills the disk, when it will be full, and how the data is kept.

import { crd, having, retentions } from '../model/estate.js';
import { PROM, VM, latest, latestBy, latestMax, secondsToFull, type Panel } from '../model/series.js';
import { fmt, plural, retention, roughly, type Tone } from '../model/units.js';
import { absent } from '../ui/absent.js';
import { el, replace } from '../ui/dom.js';
import { graph, graphs, noGraphs, wrongSource } from '../ui/graphs.js';
import { start } from '../ui/page.js';
import { barList, card, donut, heading, nothing, openName, stat } from '../ui/parts.js';

function tone(used: number): Tone {
    return used > 0.85 ? 'error' : used > 0.7 ? 'warn' : 'ok';
}

function disks(panel: Panel): HTMLElement {
    const rows = [...latestBy(panel, 'vm-disk-used')].sort((a, b) => b[1] - a[1]).map(([name, used]) => ({ label: name, value: 1, note: '', parts: [{ label: `${fmt(used, 'percent')} used`, value: used, tone: tone(used) }, { label: 'free', value: 1 - used, tone: '' as Tone }], used }));
    if (!rows.length) return nothing('No storage instance reports its disk.');
    const list = barList(rows, () => '');
    // The bars share a scale of one whole disk; the number beside each is how full it is.
    list.querySelectorAll('.bar-value').forEach((node, i) => (node.textContent = fmt(rows[i]?.used, 'percent')));
    return list;
}

/** Bytes per sample against what a raw sample is: an 8-byte time and an 8-byte value. */
function compression(panel: Panel): HTMLElement {
    const vm = latest(panel, 'vm-bytes-per-sample', VM);
    const prom = latest(panel, 'vm-bytes-per-sample', PROM);
    if (vm === null) return nothing('Not reported yet.');
    const rows = [
        { label: 'Uncompressed', value: 16, tone: '' as Tone },
        ...(prom === null ? [] : [{ label: 'Prometheus here', value: prom, color: 1 }]),
        { label: 'VictoriaMetrics here', value: vm, color: 0 },
    ];
    return el('div', {}, barList(rows, (n) => `${n.toFixed(n < 10 ? 2 : 0)} B`), el('p', { class: 'note' }, `Each sample is ${Math.round(16 / Math.max(vm, 0.01))} times smaller on disk than in memory. Slowly changing values compress best.`));
}

start({
    head: (_state, controls) => heading('Storage', 'What fills the disk, when it will be full, and how the data is kept.', controls),
    draw: (state, body) => {
        const { estate, panel } = state;
        if (!estate) return;
        const gone = absent(estate) ?? noGraphs(panel, state.errors.get('graphs'));
        if (gone) {
            replace(body, gone);
            return;
        }
        const parts = latestBy(panel, 'vm-disk-parts');
        const full = secondsToFull(panel);
        const used = latestMax(panel, 'vm-disk-used');
        const miss = latestMax(panel, 'vm-cache-miss');
        const slow = latest(panel, 'vm-slow-inserts');
        const keeps = retentions(estate);
        const replication = (estate.resources.vmclusters ?? []).map((c) => Number(c.spec?.replicationFactor ?? 1));
        const kept = el('table', { class: 'data' }, el('tbody', {}, ...keeps.map((k) => el('tr', {}, el('td', {}, k.name), el('td', { class: 'faint' }, k.namespace), el('td', { class: 'num' }, retention(k.value))))));
        const objects = [...(estate.resources.vmsingles ?? []).map((o) => ({ o, kind: crd('vmsingles') })), ...(estate.resources.vmclusters ?? []).map((o) => ({ o, kind: crd('vmclusters') }))];
        replace(
            body,
            wrongSource(panel),
            el(
                'section',
                { class: 'stats' },
                stat({ icon: 'disk', label: 'Data on disk', value: fmt(latest(panel, 'tsdb-disk', VM), 'bytes'), note: 'samples and index', color: 0 }),
                stat({ icon: 'clock', label: 'Full in', value: full === null ? '—' : roughly(full), note: 'at this rate, if nothing expires', color: 0, tone: full === null ? '' : full < 7 * 86400 ? 'error' : full < 30 * 86400 ? 'warn' : 'ok' }),
                stat({ icon: 'gauge', label: 'Fullest disk', value: fmt(used, 'percent'), note: 'read-only when it fills', color: 0, tone: used === null ? '' : tone(used) }),
                stat({ icon: 'bolt', label: 'Slow inserts', value: fmt(slow, 'percent'), note: 'should stay below 5%', color: 0, tone: slow === null ? '' : slow > 0.05 ? 'warn' : 'ok' }),
                stat({ icon: 'search', label: 'Worst cache misses', value: fmt(miss, 'percent'), note: 'of the lookups in one cache', color: 0 }),
            ),
            el(
                'div',
                { class: 'grid grid-3' },
                card('What the disk holds', '', [
                    parts.size
                        ? donut(
                              [
                                  { label: 'Samples', value: parts.get('samples') ?? 0, color: 0 },
                                  { label: 'Index', value: parts.get('index') ?? 0, color: 2 },
                                  { label: 'Free', value: parts.get('free') ?? 0, tone: '' },
                              ],
                              { centre: fmt((parts.get('samples') ?? 0) + (parts.get('index') ?? 0), 'bytes'), unit: 'used', format: (n) => fmt(n, 'bytes') },
                          )
                        : nothing('Not reported yet.'),
                    (parts.get('index') ?? 0) > (parts.get('samples') ?? 0) ? nothing('The index is bigger than the samples, which means many short-lived series. Look at Cardinality for the label that keeps changing.', 'alert') : null,
                ], { icon: 'disk' }),
                card('Disk per instance', '', [disks(panel)], { icon: 'server' }),
                card('What one sample costs', '', [compression(panel)], { icon: 'layers' }),
            ),
            graphs(
                graph(panel, 'tsdb-disk'),
                graph(panel, 'vm-disk-parts', { stacked: true, keep: (s) => s !== 'free', title: 'Samples and index' }),
                graph(panel, 'vm-bytes-per-sample'),
                graph(panel, 'vm-merges'),
                graph(panel, 'vm-cache-miss', { now: 'max' }),
                graph(panel, 'vm-slow-inserts'),
                graph(panel, 'vm-memory', { now: 'max' }),
                graph(panel, 'vm-disk-used', { now: 'max' }),
            ),
            el('div', { class: 'gap' }),
            card(
                'How long data is kept',
                replication.some((r) => r > 1) ? `Every sample is stored ${plural(Math.max(...replication), 'time')}.` : having(estate, 'storage').length > 1 ? 'Every sample is stored once: losing a vmstorage loses its share of the data until it is back.' : '',
                [keeps.length ? kept : nothing('No storage in this cluster.'), objects.length ? el('p', { class: 'note' }, 'Set on ', ...objects.flatMap(({ o, kind }, i) => [i ? ', ' : '', openName(o.metadata.name, { kind, namespace: o.metadata.namespace ?? '', name: o.metadata.name })]), '.') : null],
                { icon: 'clock' },
            ),
        );
    },
});
