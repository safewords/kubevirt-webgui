/**
 * What a namespace holds besides machines: quotas, limits, rights and firewall
 * rules, as the API server returns them.
 */
import type { KObject } from '@/api/types'
import type { Answer } from '../gateway'
import { DAY, HOUR, NAMESPACE, ago, merge, usualObjects } from './objects'

type Extra = Record<string, any>

const object = (apiVersion: string, kind: string, name: string, namespace: string, rest: Extra, extra: Extra): KObject =>
  merge({ apiVersion, kind, metadata: { name, namespace, uid: `${kind.toLowerCase()}-${namespace}-${name}`, resourceVersion: '4100', creationTimestamp: ago(30 * DAY), labels: {}, annotations: {} }, ...rest }, extra)

/** The controller copies the limits into the status, beside what is used of them. */
export const quota = (name: string, hard: Record<string, string>, used: Record<string, string>, extra: Extra = {}, ns = NAMESPACE) =>
  object('v1', 'ResourceQuota', name, ns, { spec: { hard }, status: { hard, used } }, extra)

export const limitRange = (name: string, limits: Extra[], ns = NAMESPACE) => object('v1', 'LimitRange', name, ns, { spec: { limits } }, {})

export const user = (name: string) => ({ kind: 'User', name, apiGroup: 'rbac.authorization.k8s.io' })
export const group = (name: string) => ({ kind: 'Group', name, apiGroup: 'rbac.authorization.k8s.io' })
export const serviceAccount = (name: string, namespace?: string) => ({ kind: 'ServiceAccount', name, ...(namespace ? { namespace } : {}) })

export const roleBinding = (name: string, role: string, subjects: Extra[], extra: Extra = {}, ns = NAMESPACE) =>
  object('rbac.authorization.k8s.io/v1', 'RoleBinding', name, ns, { roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: role }, subjects }, extra)

export const networkPolicy = (name: string, spec: Extra, comment = '', ns = NAMESPACE) =>
  object('networking.k8s.io/v1', 'NetworkPolicy', name, ns, { spec }, comment ? { metadata: { annotations: { 'kubevirt-webgui/comment': comment } } } : {})

export const ALL_VMS = { matchLabels: { 'kubevirt.io': 'virt-launcher' } }
export const oneVm = (name: string) => ({ matchLabels: { 'vm.kubevirt.io/name': name } })

/** A namespace somebody uses: limits, a team with rights, and a firewall that lets the web in. */
export const namespaceObjects = () => [
  ...usualObjects(),
  quota(
    'team-quota',
    { 'requests.cpu': '16', 'requests.memory': '64Gi', 'requests.storage': '1Ti', 'count/virtualmachines.kubevirt.io': '3', 'limits.cpu': '0' },
    { 'requests.cpu': '4', 'requests.memory': '52Gi', 'requests.storage': '120Gi', 'count/virtualmachines.kubevirt.io': '3' },
  ),
  limitRange('defaults', [
    { type: 'Container', default: { cpu: '2', memory: '4Gi' }, defaultRequest: { cpu: '100m' }, max: { memory: '64Gi' }, maxLimitRequestRatio: { cpu: '20' } },
    { type: 'PersistentVolumeClaim', min: { storage: '1Gi' }, max: { storage: '500Gi' } },
  ]),
  roleBinding('operators', 'kubevirt.io:edit', [user('ada@example.com'), group('platform'), serviceAccount('ci', 'lab')]),
  roleBinding('viewers', 'view', [serviceAccount('dashboard')]),
  networkPolicy('fw-vms-default-drop-in', { podSelector: ALL_VMS, policyTypes: ['Ingress'] }, 'default policy: DROP in'),
  networkPolicy('allow-web', { podSelector: oneVm('web-1'), policyTypes: ['Ingress'], ingress: [{ from: [{ ipBlock: { cidr: '192.0.2.0/24', except: ['192.0.2.128/25'] } }], ports: [{ protocol: 'TCP', port: 443 }, { protocol: 'TCP', port: 8000, endPort: 8080 }] }] }, 'the site'),
  networkPolicy('database-out', { podSelector: oneVm('database'), policyTypes: ['Egress'], egress: [{ to: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'lab' } }, podSelector: {} }] }] }),
]

/** `access.rules`: the status of a `SelfSubjectRulesReview`. */
export const accessRules =
  (incomplete = false): Answer =>
  () => ({
    resourceRules: [
      { verbs: ['get', 'list', 'watch'], apiGroups: [''], resources: ['pods', 'services'] },
      { verbs: ['*'], apiGroups: ['kubevirt.io', 'subresources.kubevirt.io'], resources: ['*'] },
      { verbs: ['get'], apiGroups: ['networking.k8s.io'], resources: ['networkpolicies'] },
      // A rule about paths names no groups and no resources.
      { verbs: ['use'] },
    ],
    nonResourceRules: [{ verbs: ['get'], nonResourceURLs: ['/healthz'] }],
    incomplete,
  })

/** `serviceaccount.token`: a token of the shape Kubernetes signs, that opens nothing. */
export const serviceAccountToken: Answer = ({ params }) => ({
  token: [{ alg: 'RS256' }, { sub: `system:serviceaccount:${params.namespace}:${params.name}` }].map((part) => btoa(JSON.stringify(part)).replace(/=+$/, '')).concat('not-a-signature').join('.'),
  expires: new Date(Date.now() + (params.expirationSeconds ?? HOUR / 1000) * 1000).toISOString().replace(/\.\d+Z$/, 'Z'),
})
