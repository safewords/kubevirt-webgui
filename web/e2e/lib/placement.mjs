/**
 * Keeping test workloads off nodes that cannot run them.
 *
 * A node whose containerd lacks `device_ownership_from_security_context`
 * cannot open block-mode volumes, so a VM or CDI pod using one fails when it is
 * scheduled there. Name such nodes in `E2E_AVOID_NODES`.
 */
import { avoidNodes } from './env.mjs'

/** Add a required node affinity that keeps a VM off the avoided nodes. */
export function avoidBadNodes(vm) {
  if (!avoidNodes.length) return vm
  vm.spec.template.spec.affinity = {
    nodeAffinity: {
      requiredDuringSchedulingIgnoredDuringExecution: {
        nodeSelectorTerms: [{ matchExpressions: [{ key: 'kubernetes.io/hostname', operator: 'NotIn', values: avoidNodes }] }],
      },
    },
  }
  return vm
}

/** The same, for a plain pod spec. */
export function avoidBadNodesPod(pod) {
  if (!avoidNodes.length) return pod
  pod.spec.affinity = avoidBadNodes({ spec: { template: { spec: {} } } }).spec.template.spec.affinity
  return pod
}
