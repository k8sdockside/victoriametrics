import type { Estate } from '../model/estate.js';
import { roleOf } from '../model/estate.js';
import { button, el } from './dom.js';

/** Said instead of a page when none of VictoriaMetrics is in the cluster. Null when some of it is. */
export function absent(estate: Estate): HTMLElement | null {
    if (estate.components.length || estate.services.some((s) => roleOf(s.metadata.labels))) return null;
    return el(
        'section',
        { class: 'card' },
        el('h2', {}, 'VictoriaMetrics is not in this cluster'),
        el('p', { class: 'note' }, 'No Deployment, StatefulSet, DaemonSet or Service here carries the labels its operator or its Helm charts set. If VictoriaMetrics runs outside this cluster, the app’s own graphs still work: set its address under Metrics in this cluster’s settings in the sidebar.'),
        el('p', {}, button('How to install it', () => void k8sdockside.openUrl('https://docs.victoriametrics.com/helm/victoria-metrics-k8s-stack/'), { class: 'btn' })),
    );
}
