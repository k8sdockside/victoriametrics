// Alerts & rules: what fires, what every rule costs, and which are broken.

import { ruleGroups, type Rule, type RuleGroup } from '../model/apis.js';
import { crd } from '../model/estate.js';
import { chartOf, severityTone } from '../model/series.js';
import { duration, fmt, plural, type Tone } from '../model/units.js';
import { absent } from '../ui/absent.js';
import { askRules } from '../ui/ask.js';
import { el, replace } from '../ui/dom.js';
import { graph, graphs, noGraphs } from '../ui/graphs.js';
import { timeline } from '../ui/lanes.js';
import { message, start } from '../ui/page.js';
import { barList, card, clickable, donut, heading, nothing, pill, stat } from '../ui/parts.js';

let groups: RuleGroup[] | null = null;
let from = '';
let why = '';
let filter = '';

const search = el('input', { type: 'search', placeholder: 'Find a rule or group', 'aria-label': 'Find a rule or group' });

const stateOf = (r: Rule): { word: string; tone: Tone | 'none'; rank: number } =>
    !r.ok ? { word: 'failing', tone: 'error', rank: 0 } : r.state === 'firing' ? { word: 'firing', tone: severityTone(r.severity), rank: 1 } : r.state === 'pending' ? { word: 'pending', tone: 'warn', rank: 2 } : { word: r.type === 'recording' ? 'recording' : 'quiet', tone: 'ok', rank: 3 };

function table(rules: Rule[]): HTMLElement {
    const shown = rules.filter((r) => !filter || `${r.name} ${r.group}`.toLowerCase().includes(filter)).sort((a, b) => stateOf(a).rank - stateOf(b).rank || b.seconds - a.seconds);
    if (!shown.length) return nothing('No rule matches.');
    const rows = shown.slice(0, 100).map((r) => {
        const s = stateOf(r);
        return el(
            'tr',
            {},
            el('td', {}, pill(s.word, s.tone)),
            el('td', { class: 'wrap' }, el('strong', {}, r.name), el('div', { class: 'faint' }, r.group), r.error ? el('div', { class: 'tone-error' }, r.error) : null),
            el('td', { class: 'wrap' }, el('code', { class: 'mono query' }, r.query)),
            el('td', { class: 'num' }, r.type === 'recording' ? `${r.samples} series` : r.active ? plural(r.active, 'alert') : '—'),
            el('td', { class: 'num' }, fmt(r.seconds, 'seconds')),
        );
    });
    return el('div', {}, el('div', { class: 'table-wrap' }, el('table', { class: 'data' }, el('thead', {}, el('tr', {}, ...['State', 'Rule', 'Query', 'Result', 'Took'].map((h) => el('th', {}, h)))), el('tbody', {}, ...rows))), shown.length > 100 ? el('p', { class: 'note' }, `The first 100 of ${shown.length}. Search to narrow it down.`) : null);
}

start({
    kinds: ['vmalerts', 'vmrules'],
    head: (_state, controls) => heading('Alerts & rules', 'What fires, what each rule costs, and which ones are broken.', controls),
    extra: async (state) => {
        try {
            const answer = await askRules(state.estate!);
            groups = ruleGroups(answer.body);
            from = answer.from;
            why = '';
        } catch (err) {
            why = message(err);
        }
        // Evaluation times move every round; what is worth a redraw does not.
        return JSON.stringify([why, groups?.map((g) => [g.name, g.rules.map((r) => [r.name, r.state, r.error, r.active])])]);
    },
    draw: (state, body) => {
        const { estate, panel } = state;
        if (!estate) return;
        const gone = absent(estate);
        if (gone) {
            replace(body, gone);
            return;
        }
        search.oninput = () => {
            filter = search.value.trim().toLowerCase();
            state.draw();
        };
        const none = noGraphs(panel, state.errors.get('graphs'));
        const rules = (groups ?? []).flatMap((g) => g.rules);
        const alerting = rules.filter((r) => r.type === 'alerting');
        const count = (word: string) => rules.filter((r) => stateOf(r).word === word).length;
        const failing = count('failing');
        const firing = count('firing');
        const refused = (estate.resources.vmrules ?? []).filter((o) => o.status?.updateStatus === 'failed');
        const slow = [...(groups ?? [])].filter((g) => g.interval > 0).sort((a, b) => b.seconds / b.interval - a.seconds / a.interval).slice(0, 10);
        const known = (word: number | string) => (groups ? String(word) : '—');
        replace(
            body,
            none,
            el(
                'section',
                { class: 'stats' },
                stat({ icon: 'bell', label: 'Rules firing', value: known(firing), note: groups ? `of ${plural(alerting.length, 'alerting rule')}` : '', tone: !groups ? '' : firing ? 'warn' : 'ok', color: 4 }),
                stat({ icon: 'clock', label: 'Pending', value: known(count('pending')), note: 'waiting out their “for”', color: 0 }),
                stat({ icon: 'alert', label: 'Failing', value: known(failing), note: failing ? 'cannot be evaluated' : 'every rule evaluates', tone: !groups ? '' : failing ? 'error' : 'ok', color: 0 }),
                stat({ icon: 'rule', label: 'Recording rules', value: known(rules.length - alerting.length), note: groups ? `in ${plural(groups.length, 'group')} altogether` : '', color: 0 }),
            ),
            none ? null : card('Alert timeline', '', [chartOf(panel, 'alerts-active')?.error ? nothing(chartOf(panel, 'alerts-active')?.error ?? '', 'alert') : timeline(panel)], { icon: 'clock' }),
            refused.length
                ? card('Rules the operator refused', 'They are not loaded, so they never fire.', [el('ul', { class: 'issues' }, ...refused.map((o) => clickable(el('li', { class: 'issue bare t-error' }, el('div', { class: 'issue-title' }, `${o.metadata.namespace}/${o.metadata.name}`), el('div', { class: 'issue-detail' }, o.status?.reason || 'The operator gave no reason.')), () => void k8sdockside.open({ kind: crd('vmrules'), namespace: o.metadata.namespace ?? '', name: o.metadata.name }))))], { icon: 'alert' })
                : null,
            groups
                ? el(
                      'div',
                      { class: 'grid grid-2' },
                      card('Rules by state', '', [
                          donut(
                              [
                                  { label: 'Failing', value: failing, tone: 'error' },
                                  { label: 'Firing', value: firing, color: 4 },
                                  { label: 'Pending', value: count('pending'), tone: 'warn' },
                                  { label: 'Quiet', value: count('quiet'), tone: 'ok' },
                                  { label: 'Recording', value: count('recording'), color: 0 },
                              ],
                              { centre: String(rules.length), unit: 'rules' },
                          ),
                      ], { icon: 'rule' }),
                      card('Groups closest to falling behind', 'Time to evaluate a group’s rules one by one, against its interval. A group that needs more than 100% skips rounds.', [
                          slow.length ? barList(slow.map((g) => ({ label: g.name, value: (g.seconds / g.interval) * 100, note: `${fmt(g.seconds, 'seconds')} of ${duration(g.interval)}`, tone: (g.seconds > g.interval ? 'error' : g.seconds > g.interval / 2 ? 'warn' : 'info') as Tone })), (n) => `${n.toFixed(n < 10 ? 1 : 0)}%`) : nothing('No groups.'),
                      ], { icon: 'gauge' }),
                  )
                : null,
            none ? null : graphs(graph(panel, 'vm-alert-work', { now: 'none' })),
            el('div', { class: 'gap' }),
            card('Every rule', from ? `Broken and firing first, then the slowest. From ${from}.` : '', [groups ? (rules.length ? table(rules) : nothing('vmalert has loaded no rules. Check that its ruleSelector matches your VMRules.')) : why ? nothing(`The rules could not be read. ${why}`, 'alert') : nothing('Asking…', 'clock')], { icon: 'rule', actions: [search] }),
        );
    },
});
