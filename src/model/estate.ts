// What of VictoriaMetrics this cluster runs.
//
// Read from the workloads rather than the operator's objects, because half of
// all installs are Helm charts with no operator: a Deployment labelled
// `vmsingle` is a VMSingle either way. The operator's objects then add what
// only they know -- retention, and why a rollout is stuck.

const GROUP = 'operator.victoriametrics.com';
export const crd = (plural: string) => `crd:${plural}.${GROUP}`;

export type Role = 'single' | 'insert' | 'storage' | 'select' | 'agent' | 'alert' | 'alertmanager' | 'auth';

export const ROLE_NAME: Record<Role, string> = { single: 'Single node', insert: 'vminsert', storage: 'vmstorage', select: 'vmselect', agent: 'vmagent', alert: 'vmalert', alertmanager: 'Alertmanager', auth: 'vmauth' };

interface Workload extends K8sDockside.KubeObject {
    spec?: { replicas?: number; template?: { spec?: { containers?: { name: string; image?: string; args?: string[] }[] } } };
    status?: { readyReplicas?: number; numberReady?: number; desiredNumberScheduled?: number };
}

export interface Resource extends K8sDockside.KubeObject {
    spec?: Record<string, unknown>;
    status?: { updateStatus?: string; reason?: string };
}

export interface Component {
    role: Role;
    name: string;
    namespace: string;
    kind: string;
    want: number;
    ready: number;
    version: string;
    retention: string;
}

export type CrKind = 'vmsingles' | 'vmclusters' | 'vmagents' | 'vmalerts' | 'vmalertmanagers';
export type ScrapeKind = 'vmservicescrapes' | 'vmpodscrapes' | 'vmnodescrapes' | 'vmstaticscrapes' | 'vmprobes' | 'vmscrapeconfigs';
export const CR_KINDS: CrKind[] = ['vmsingles', 'vmclusters', 'vmagents', 'vmalerts', 'vmalertmanagers'];
export const SCRAPE_KINDS: ScrapeKind[] = ['vmservicescrapes', 'vmpodscrapes', 'vmnodescrapes', 'vmstaticscrapes', 'vmprobes', 'vmscrapeconfigs'];

export interface Estate {
    components: Component[];
    /** The operator's objects, by plural. A kind the cluster does not serve is absent. */
    resources: Partial<Record<string, Resource[]>>;
    services: K8sDockside.KubeObject[];
}

/** Which part of VictoriaMetrics an object's labels say it is, or null for none. */
export function roleOf(labels: Record<string, string> = {}): Role | null {
    const name = labels['app.kubernetes.io/name'] ?? '';
    const part = labels['app.kubernetes.io/component'] || labels.app || '';
    switch (name) {
        case 'vmsingle':
        case 'victoria-metrics-single':
            return 'single';
        case 'vminsert':
            return 'insert';
        case 'vmstorage':
            return 'storage';
        case 'vmselect':
            return 'select';
        case 'vmagent':
        case 'victoria-metrics-agent':
            return 'agent';
        case 'vmalert':
            return 'alert';
        case 'vmalertmanager':
            return 'alertmanager';
        case 'vmauth':
        case 'victoria-metrics-auth':
            return 'auth';
        case 'victoria-metrics-alert':
            return part === 'alertmanager' ? 'alertmanager' : 'alert';
        case 'victoria-metrics-cluster':
            return ({ vminsert: 'insert', vmstorage: 'storage', vmselect: 'select', vmauth: 'auth' } as Record<string, Role>)[part] ?? null;
        default:
            return null;
    }
}

const ORDER: Role[] = ['agent', 'auth', 'insert', 'single', 'storage', 'select', 'alert', 'alertmanager'];

export function componentsFrom(kind: string, items: K8sDockside.KubeObject[]): Component[] {
    const out: Component[] = [];
    for (const item of items as Workload[]) {
        // The pod template carries the component label even where a chart leaves it off the workload.
        const template = item.spec?.template as { metadata?: { labels?: Record<string, string> } } | undefined;
        const role = roleOf({ ...template?.metadata?.labels, ...item.metadata.labels });
        if (!role) continue;
        const containers = item.spec?.template?.spec?.containers ?? [];
        const main = containers.find((c) => /victoria-?metrics|vm(agent|alert|auth|insert|select|storage|single)|alertmanager/.test(c.image ?? '')) ?? containers[0];
        const flag = (main?.args ?? []).map((a) => /^--?retentionPeriod=(.+)$/.exec(a)?.[1]).find(Boolean);
        out.push({
            role,
            name: item.metadata.name,
            namespace: item.metadata.namespace ?? '',
            kind,
            want: kind === 'daemonsets' ? (item.status?.desiredNumberScheduled ?? 0) : (item.spec?.replicas ?? 1),
            ready: (kind === 'daemonsets' ? item.status?.numberReady : item.status?.readyReplicas) ?? 0,
            version: /:v?(\d+\.\d+\.\d+)/.exec(main?.image ?? '')?.[1] ?? '',
            retention: flag ?? '',
        });
    }
    return out;
}

export function sortComponents(list: Component[]): Component[] {
    return [...list].sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role) || a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name));
}

export function having(estate: Estate, ...roles: Role[]): Component[] {
    return estate.components.filter((c) => roles.includes(c.role));
}

/** The retention each storage is set to: the running flag where there is one, else the operator's object. */
export function retentions(estate: Estate): { name: string; namespace: string; value: string }[] {
    const seen = having(estate, 'single', 'storage').map((c) => ({ name: c.name, namespace: c.namespace, value: c.retention }));
    if (seen.some((s) => s.value)) return seen;
    const objects = [...(estate.resources.vmsingles ?? []), ...(estate.resources.vmclusters ?? [])];
    if (objects.length) return objects.map((o) => ({ name: o.metadata.name, namespace: o.metadata.namespace ?? '', value: String(o.spec?.retentionPeriod ?? '') }));
    return seen;
}

export interface Issue {
    tone: 'error' | 'warn';
    title: string;
    detail: string;
    ref: K8sDockside.ObjectRef | null;
    view?: string;
}

/** Everything the objects alone say is wrong, worst first. */
export function objectIssues(estate: Estate): Issue[] {
    const out: Issue[] = [];
    for (const c of estate.components) {
        if (c.ready >= c.want) continue;
        const none = c.ready === 0;
        out.push({
            tone: none ? 'error' : 'warn',
            title: `${ROLE_NAME[c.role]} ${c.name} ${none ? 'is not running' : `has ${c.ready} of ${c.want} replicas ready`}`,
            detail: none ? CONSEQUENCE[c.role] : PARTLY[c.role],
            ref: { kind: c.kind, namespace: c.namespace, name: c.name },
        });
    }
    for (const [plural, items] of Object.entries(estate.resources)) {
        for (const o of items ?? []) {
            if (o.status?.updateStatus !== 'failed') continue;
            out.push({ tone: 'warn', title: `The operator could not apply ${o.metadata.name}`, detail: o.status.reason || 'It gave no reason.', ref: { kind: crd(plural), namespace: o.metadata.namespace ?? '', name: o.metadata.name } });
        }
    }
    return out.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'error' ? -1 : 1));
}

/** What it means while some replicas still run, which is less than an outage. */
const PARTLY: Record<Role, string> = {
    single: 'It still answers, with less in reserve.',
    insert: 'The others still take samples, with less in reserve.',
    storage: 'Queries miss the data this instance holds, unless it is replicated.',
    select: 'The others still answer, with less in reserve.',
    agent: 'With sharding, the targets of the missing one are not scraped. With plain replicas, the others cover for it.',
    alert: 'The others still evaluate the rules.',
    alertmanager: 'The others still send notifications.',
    auth: 'The others still let requests through.',
};

/** What it means when none runs. */
const CONSEQUENCE: Record<Role, string> = {
    single: 'Nothing is stored or answered while it is down. vmagent keeps what it scrapes in its queue until it is back.',
    insert: 'New samples cannot be written. vmagent keeps them in its queue until it is back.',
    storage: 'Queries miss the data this instance holds, unless it is replicated.',
    select: 'Queries, dashboards and rules get no answer.',
    agent: 'Nothing is scraped, which leaves a gap in every graph.',
    alert: 'No rule is evaluated, so no alert can fire.',
    alertmanager: 'Alerts fire but nobody is told.',
    auth: 'Whatever reaches VictoriaMetrics through it is refused.',
};
