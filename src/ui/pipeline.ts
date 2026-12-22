// A sample's way through VictoriaMetrics, drawn: scraped by vmagent, written
// to storage, read by queries, and by vmalert on its way to somebody's phone.
//
// The dots move along a wire while something is moving through it, faster for
// more, and stop when it stops -- so a broken link is the part of the drawing
// that is standing still. They keep still for a reader who asks for less motion.

import { ROLE_NAME, having, type Component, type Estate, type Role } from '../model/estate.js';
import { VM, chartOf, latest, latestBy, secondsToFull, type Panel } from '../model/series.js';
import { fmt, plural, roughly } from '../model/units.js';
import { activeNow } from './lanes.js';
import { responsive } from './charts.js';
import { el, svgEl } from './dom.js';
import { openView } from './page.js';
import { clickable } from './parts.js';

interface Stage {
    name: string;
    big: string;
    note: string;
    tone: string;
    absent?: boolean;
    view: string;
}

function health(list: Component[]): string {
    if (!list.length) return 'none';
    if (list.some((c) => c.want > 0 && c.ready === 0)) return 'error';
    return list.some((c) => c.ready < c.want) ? 'warn' : 'ok';
}

const ready = (list: Component[]) => `${list.reduce((n, c) => n + c.ready, 0)} of ${list.reduce((n, c) => n + c.want, 0)} ready`;
const named = (list: Component[], fallback: Role) => [...new Set(list.map((c) => ROLE_NAME[c.role]))].join(' + ') || ROLE_NAME[fallback];

export function pipeline(estate: Estate, panel: Panel): HTMLElement {
    const host = el('div', { class: 'pipe' });
    const agents = having(estate, 'agent');
    const stores = having(estate, 'single', 'insert', 'storage');
    const readers = having(estate, 'single', 'select');
    const alerts = having(estate, 'alert');
    const managers = having(estate, 'alertmanager');

    const total = latest(panel, 'targets-by-job');
    const up = latest(panel, 'targets-up-by-job');
    const down = total !== null && up !== null ? Math.round(total - up) : 0;
    const flow = latestBy(panel, 'vm-agent-flow');
    const scraped = agents.length ? (flow.get('scraped') ?? null) : null;
    const written = latest(panel, 'samples-ingested', VM);
    const queue = latest(panel, 'vm-agent-queue');
    const reads = latest(panel, 'vm-query-rate');
    const rules = latest(panel, 'vm-alert-work', 'evaluated');
    const firing = activeNow(panel).filter((l) => l.state === 'firing').length;
    const full = secondsToFull(panel);
    const missing = (chart: string) => (chartOf(panel, chart) ? '—' : '…');

    const stages: Record<'targets' | 'agent' | 'store' | 'read' | 'alert' | 'notify', Stage> = {
        targets: { name: 'Targets', big: total === null ? missing('targets-by-job') : `${Math.round(up ?? 0)} / ${Math.round(total)}`, note: down ? `${down} down` : 'up', tone: down ? 'warn' : total ? 'ok' : 'none', view: 'ingestion' },
        agent: { name: 'vmagent', big: agents.length ? `${fmt(queue, 'bytes')}` : 'none', note: agents.length ? `queued · ${ready(agents)}` : 'samples arrive directly', tone: health(agents), absent: !agents.length, view: 'ingestion' },
        store: { name: stores.length ? named(stores, 'single') : 'Storage', big: stores.length ? fmt(latest(panel, 'tsdb-disk', VM), 'bytes') : 'elsewhere', note: stores.length ? (full !== null ? `full in ${roughly(full)}` : ready(stores)) : 'not in this cluster', tone: health(stores), absent: !stores.length, view: 'storage' },
        read: { name: 'Queries', big: readers.length ? fmt(reads, 'ops/s') : 'elsewhere', note: readers.length ? ready(readers) : 'not in this cluster', tone: health(readers), absent: !readers.length, view: 'queries' },
        alert: { name: 'vmalert', big: alerts.length ? fmt(rules, 'ops/s') : 'none', note: alerts.length ? `rules · ${ready(alerts)}` : 'no rules evaluated', tone: health(alerts), absent: !alerts.length, view: 'alerts' },
        notify: { name: 'Alertmanager', big: managers.length || firing ? `${firing} firing` : 'none', note: managers.length ? ready(managers) : 'not in this cluster', tone: managers.length ? (health(managers) === 'ok' && firing ? 'warn' : health(managers)) : 'none', absent: !managers.length, view: 'alerts' },
    };

    return responsive(host, (available) => {
        const width = Math.max(760, available);
        const W = Math.min(172, (width - 3 * 70) / 4);
        const H = 76;
        const gap = (width - 4 * W - 4) / 3;
        const at = (col: number, row: number): [number, number] => [2 + col * (W + gap), 6 + row * 122];
        const root = svgEl('svg', { width, height: 212, class: 'pipe-svg', role: 'group', 'aria-label': 'How samples move through VictoriaMetrics' });

        const wire = (d: string, color: number, rate: number | null, label: string, lx: number, ly: number, anchor = 'middle') => {
            const moving = rate !== null && rate > 0;
            // Thickness on a log scale: ten times the traffic is one step wider.
            const thick = moving ? Math.max(3, Math.min(14, 2 + Math.log10(rate + 1) * 2.2)) : 2;
            root.append(svgEl('path', { d, class: `wire c-${color}${moving ? '' : ' idle'}`, 'stroke-width': thick.toFixed(1) }));
            if (moving) {
                const pulse = svgEl('path', { d, class: `pulse-line c-${color}` });
                pulse.style.setProperty('--speed', `${Math.max(0.5, 2.4 - Math.log10(rate + 1) * 0.35).toFixed(2)}s`);
                root.append(pulse);
            }
            if (label) root.append(svgEl('text', { x: lx, y: ly, class: 'wire-label', 'text-anchor': anchor }, label));
        };
        const across = (col: number, row: number, color: number, rate: number | null, label: string) => {
            const [x, y] = at(col, row);
            wire(`M${x + W + 6},${y + H / 2}H${x + W + gap - 6}`, color, rate, label, x + W + gap / 2, y + H / 2 - 13);
        };
        across(0, 0, 0, scraped ?? (agents.length ? null : written), scraped === null ? '' : fmt(scraped, 'ops/s'));
        across(1, 0, 0, written, written === null ? '' : fmt(written, 'ops/s'));
        across(2, 0, 2, reads, reads === null ? '' : fmt(reads, 'ops/s'));
        const [sx, sy] = at(2, 0);
        const [ax] = at(2, 1);
        wire(`M${sx + W / 2},${sy + H + 6}V${sy + 122 - 6}`, 3, alerts.length ? rules : null, alerts.length ? 'rules' : '', ax + W / 2 + 12, sy + H + 27, 'start');
        across(2, 1, 4, managers.length && firing ? firing : null, managers.length && firing ? plural(firing, 'alert') : '');

        const place = (stage: Stage, col: number, row: number) => {
            const [x, y] = at(col, row);
            const g = svgEl('g', { class: `stage t-${stage.tone}${stage.absent ? ' absent' : ''}` });
            g.append(
                svgEl('rect', { x, y, width: W, height: H, rx: 11 }),
                svgEl('circle', { cx: x + W - 14, cy: y + 15, r: 4 }),
                svgEl('text', { x: x + 13, y: y + 19, class: 'stage-name' }, stage.name.length > 22 ? `${stage.name.slice(0, 21)}…` : stage.name),
                svgEl('text', { x: x + 13, y: y + 44, class: 'stage-big' }, stage.big),
                svgEl('text', { x: x + 13, y: y + 62 }, stage.note.length > 28 ? `${stage.note.slice(0, 27)}…` : stage.note),
                svgEl('title', {}, `${stage.name}: ${stage.big}, ${stage.note}`),
            );
            clickable(g, () => openView(stage.view), `${stage.name}: ${stage.big}, ${stage.note}. Open the page about it.`);
            root.append(g);
        };
        place(stages.targets, 0, 0);
        place(stages.agent, 1, 0);
        place(stages.store, 2, 0);
        place(stages.read, 3, 0);
        place(stages.alert, 2, 1);
        place(stages.notify, 3, 1);
        return root;
    });
}
