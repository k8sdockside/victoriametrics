// Ingestion: every target as a square, why the red ones are red, and what
// vmagent does with what it scraped.

import { explainScrape, pools, targets, type Target } from '../model/apis.js';
import { SCRAPE_KINDS, crd, having, type ScrapeKind } from '../model/estate.js';
import { VM, latest } from '../model/series.js';
import { compact, fmt, plural, type Tone } from '../model/units.js';
import { absent } from '../ui/absent.js';
import { askTargets } from '../ui/ask.js';
import { el, replace } from '../ui/dom.js';
import { graph, graphs, noGraphs, wrongSource } from '../ui/graphs.js';
import { message, start } from '../ui/page.js';
import { barList, card, clickable, heading, nothing, openName, stat } from '../ui/parts.js';

let found: { list: Target[]; from: string } | null = null;
let why = '';

const KIND_LABEL: Record<ScrapeKind, string> = { vmservicescrapes: 'Service scrapes', vmpodscrapes: 'Pod scrapes', vmnodescrapes: 'Node scrapes', vmstaticscrapes: 'Static scrapes', vmprobes: 'Probes', vmscrapeconfigs: 'Scrape configs' };

function squares(list: Target[]): HTMLElement {
    const board = el('div', { class: 'pools' });
    for (const pool of pools(list)) {
        const cells = el('div', { class: 'squares' });
        const order = { down: 0, unknown: 1, up: 2 };
        for (const t of [...pool.targets].sort((a, b) => order[a.health] - order[b.health])) {
            const tone = t.health === 'up' ? 'ok' : t.health === 'down' ? 'error' : 'none';
            cells.append(el('span', { class: `square t-${tone}`, title: `${t.instance}\n${t.health}${t.error ? `: ${t.error}` : ` · ${compact(t.samples)} samples in ${fmt(t.seconds, 'seconds')}`}` }));
        }
        board.append(el('div', {}, el('div', { class: 'pool-head' }, el('span', { class: 'pool-name', title: pool.name }, pool.name), el('span', { class: `pool-count${pool.down ? ' tone-error' : ''}` }, `${pool.up} / ${pool.targets.length}`)), cells));
    }
    return board;
}

function downTable(list: Target[]): HTMLElement | null {
    const down = list.filter((t) => t.health === 'down');
    if (!down.length) return null;
    const rows = down.slice(0, 50).map((t) => el('tr', {}, el('td', { class: 'wrap' }, el('strong', {}, t.instance), el('div', { class: 'faint mono' }, t.url)), el('td', { class: 'wrap' }, el('div', {}, explainScrape(t.error) || 'The scrape failed.'), el('div', { class: 'faint mono' }, t.error || 'no error given'))));
    return card(`Why ${plural(down.length, 'target is', 'targets are')} down`, 'What the error means, and the error as vmagent wrote it.', [el('div', { class: 'table-wrap' }, el('table', { class: 'data' }, el('thead', {}, el('tr', {}, el('th', {}, 'Target'), el('th', {}, 'Why'))), el('tbody', {}, ...rows))), down.length > 50 ? el('p', { class: 'note' }, `+ ${down.length - 50} more`) : null], { icon: 'alert' });
}

start({
    kinds: ['vmagents', ...SCRAPE_KINDS],
    head: (_state, controls) => heading('Ingestion & targets', 'What is scraped, what is not, and how it reaches the storage.', controls),
    extra: async (state) => {
        try {
            const answer = await askTargets(state.estate!);
            found = { list: targets(answer.body), from: answer.from };
            why = '';
        } catch (err) {
            why = message(err);
        }
        return JSON.stringify([why, found?.list.map((t) => [t.instance, t.pool, t.health, t.error])]);
    },
    draw: (state, body) => {
        const { estate, panel } = state;
        if (!estate) return;
        const gone = absent(estate);
        if (gone) {
            replace(body, gone);
            return;
        }
        const list = found?.list ?? [];
        const down = list.filter((t) => t.health === 'down').length;
        const none = noGraphs(panel, state.errors.get('graphs'));
        const queue = latest(panel, 'vm-agent-queue');
        const dropped = latest(panel, 'vm-agent-trouble', 'blocks dropped');
        const top = pools(list).sort((a, b) => b.samples - a.samples).slice(0, 10).filter((p) => p.samples > 0);
        const slow = [...list].filter((t) => t.health === 'up').sort((a, b) => b.seconds - a.seconds).slice(0, 10);
        const agents = having(estate, 'agent').reduce((n, c) => n + c.want, 0);
        const scrapes = SCRAPE_KINDS.filter((k) => estate.resources[k]);
        const broken = scrapes.flatMap((k) => (estate.resources[k] ?? []).filter((o) => o.status?.updateStatus === 'failed').map((o) => ({ o, kind: crd(k) })));
        replace(
            body,
            none ?? wrongSource(panel),
            el(
                'section',
                { class: 'stats' },
                stat({ icon: 'target', label: 'Targets up', value: found ? `${list.filter((t) => t.health === 'up').length} / ${list.length}` : '—', note: down ? `${down} down` : 'every target answering', tone: down ? 'error' : found ? 'ok' : '', color: 0 }),
                stat({ icon: 'pull', label: 'Scraped', value: fmt(latest(panel, 'vm-agent-flow', 'scraped'), 'ops/s'), note: 'samples per second', color: 0 }),
                stat({ icon: 'activity', label: 'Written to storage', value: fmt(latest(panel, 'samples-ingested', VM), 'ops/s'), note: 'samples per second', color: 0 }),
                stat({ icon: 'layers', label: 'Waiting to be sent', value: fmt(queue, 'bytes'), note: 'should hover near zero', tone: queue === null ? '' : queue > 50 * 1024 * 1024 ? 'warn' : 'ok', color: 0 }),
                stat({ icon: 'alert', label: 'Dropped', value: fmt(dropped, 'ops/s'), note: 'blocks lost for good', tone: dropped === null ? '' : dropped > 0 ? 'error' : 'ok', color: 0 }),
            ),
            card(
                'Every target',
                found ? `One square each, grouped by what scrapes it. Hover one for its address and last scrape. As ${found.from} sees them${agents > 1 ? ': one of several vmagents, so targets that only the others scrape are missing' : ''}.` : '',
                [found ? (list.length ? squares(list) : nothing('vmagent has no targets. Check that its scrape selectors match your scrape objects.')) : why ? nothing(`The targets could not be read. ${why}`, 'alert') : nothing('Asking…', 'clock')],
                { icon: 'target' },
            ),
            downTable(list),
            none ? null : graphs(graph(panel, 'vm-agent-flow', { now: 'none' }), graph(panel, 'vm-agent-queue'), graph(panel, 'vm-agent-trouble'), graph(panel, 'vm-protocols', { stacked: true }), graph(panel, 'targets-up-by-job', { title: 'Targets up by job' }), graph(panel, 'targets-down')),
            el('div', { class: 'gap' }),
            list.length
                ? el(
                      'div',
                      { class: 'grid grid-2' },
                      card('Who sends the most', 'Samples per scrape, by what scrapes them.', [barList(top.map((p) => ({ label: p.name, value: p.samples, color: 0 })), compact)], { icon: 'chart' }),
                      card('Slowest to answer', 'How long the last scrape took. A scrape that takes longer than its timeout is lost.', [barList(slow.map((t) => ({ label: t.instance, value: t.seconds * 1000, tone: (t.seconds > 5 ? 'warn' : 'info') as Tone })), (ms) => fmt(ms / 1000, 'seconds'))], { icon: 'clock' }),
                  )
                : null,
            scrapes.length
                ? card(
                      'What tells vmagent to scrape',
                      '',
                      [
                          barList(scrapes.map((k) => ({ label: KIND_LABEL[k], value: estate.resources[k]?.length ?? 0, color: 0, onPick: () => void k8sdockside.openView(k) })), String),
                          broken.length ? el('ul', { class: 'issues spaced' }, ...broken.map(({ o, kind }) => clickable(el('li', { class: 'issue bare t-warn' }, el('div', { class: 'issue-title' }, `${o.metadata.name} is not in use`), el('div', { class: 'issue-detail' }, o.status?.reason || 'The operator gave no reason.')), () => void k8sdockside.open({ kind, namespace: o.metadata.namespace ?? '', name: o.metadata.name })))) : null,
                          (estate.resources.vmagents ?? []).length ? el('p', { class: 'note' }, 'Selected by ', ...(estate.resources.vmagents ?? []).flatMap((o, i) => [i ? ', ' : '', openName(o.metadata.name, { kind: crd('vmagents'), namespace: o.metadata.namespace ?? '', name: o.metadata.name })]), '.') : null,
                      ],
                      { icon: 'rule' },
                  )
                : null,
        );
    },
});
