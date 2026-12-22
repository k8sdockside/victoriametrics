// Asking VictoriaMetrics itself, through the services the manifest declares.
//
// A single server and a cluster's vmselect serve the same APIs under different
// paths, and the operator and the charts label their Services differently, so
// which declared service to ask is worked out from the Services that are there.

import type { Estate } from '../model/estate.js';
import { roleOf, type Role } from '../model/estate.js';

export interface Answer {
    body: unknown;
    /** Which Service answered, `namespace/name:port`. */
    from: string;
}

function has(estate: Estate, role: Role, name?: string): boolean {
    return estate.services.some((s) => roleOf(s.metadata.labels) === role && (!name || s.metadata.labels?.['app.kubernetes.io/name'] === name));
}

async function get(service: string, path: string, query?: Record<string, K8sDockside.QueryValue>): Promise<Answer> {
    if (!k8sdockside.services) throw new Error('This version of K8s Dockside cannot ask services in the cluster.');
    const answer = await k8sdockside.services.get({ service, path, ...(query ? { query } : {}) });
    if (answer.status < 200 || answer.status > 299) throw new Error(`${answer.service} answered ${answer.status}: ${answer.body.slice(0, 200)}`);
    try {
        return { body: JSON.parse(answer.body), from: answer.service };
    } catch {
        throw new Error(`${answer.service} did not answer with JSON. The answer may be larger than the 8 MiB the app reads.`);
    }
}

/** Asks the server that answers queries. `perTenant` paths sit below the tenant on a vmselect. */
export function askStore(estate: Estate, path: string, query: Record<string, K8sDockside.QueryValue>, perTenant: boolean): Promise<Answer> {
    if (has(estate, 'single')) return get('single', path, query);
    const at = perTenant ? `/select/0/prometheus${path}` : path;
    if (has(estate, 'select', 'vmselect')) return get('select', at, query);
    if (has(estate, 'select')) return get('select-chart', at, query);
    return Promise.reject(new Error('This cluster has no VictoriaMetrics that answers queries: no single server and no vmselect.'));
}

export function askTargets(estate: Estate): Promise<Answer> {
    // A single server can scrape by itself, with no vmagent beside it.
    if (has(estate, 'agent')) return get('agent', '/api/v1/targets', { state: 'active' });
    if (has(estate, 'single')) return get('single', '/api/v1/targets', { state: 'active' });
    return Promise.reject(new Error('This cluster has no vmagent, and no single server that could scrape by itself.'));
}

export function askRules(estate: Estate): Promise<Answer> {
    if (has(estate, 'alert', 'vmalert')) return get('alert', '/api/v1/rules');
    if (has(estate, 'alert')) return get('alert-chart', '/api/v1/rules');
    return Promise.reject(new Error('This cluster has no vmalert.'));
}
