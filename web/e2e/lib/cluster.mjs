/**
 * What the cluster under test has, read from the cluster once per suite, so
 * that no suite names a node, a storage class or an architecture. Each can be
 * set in the environment instead:
 *
 *   E2E_NODES            nodes VMs may move between, comma-separated
 *   E2E_STORAGE_CLASS    the class for test disks (default: the default class)
 *   E2E_CPU_MODEL        a CPU model every node in E2E_NODES has
 */
import { avoidNodes } from './env.mjs'
import { Gateway } from './gateway.mjs'
import { list } from './k8s.mjs'

async function read() {
  const gw = await Gateway.connect()
  try {
    const nodes = (await list(gw, { apiVersion: 'v1', resource: 'nodes' })).filter((n) => n.metadata.labels?.['kubevirt.io/schedulable'] === 'true' && !n.spec?.unschedulable && !avoidNodes.includes(n.metadata.name))
    const classes = await list(gw, { apiVersion: 'storage.k8s.io/v1', resource: 'storageclasses' })
    return {
      arch: nodes[0]?.metadata.labels['kubernetes.io/arch'] ?? 'amd64',
      nodes: nodes.map((n) => n.metadata.name),
      storageClass: classes.find((c) => c.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true')?.metadata.name,
    }
  } finally {
    gw.close()
  }
}

const found = await read()

export const arch = found.arch
export const vmNodes = process.env.E2E_NODES?.split(',').map((n) => n.trim()).filter(Boolean) ?? found.nodes
export const storageClass = process.env.E2E_STORAGE_CLASS ?? found.storageClass

/** Westmere runs on every x86 host, so a VM can move between unlike ones. On arm64 KubeVirt takes no other model than the host's. */
export const cpuModel = process.env.E2E_CPU_MODEL ?? (arch === 'arm64' ? 'host-passthrough' : 'Westmere')

/** A network card other than the default. The arm64 emulator has VirtIO only. */
export const nicModel = arch === 'arm64' ? 'virtio' : 'e1000e'

const machine = arch === 'arm64' ? 'aarch64' : 'x86_64'
export const CIRROS_IMAGE = `https://download.cirros-cloud.net/0.6.2/cirros-0.6.2-${machine}-disk.img`
export const ALPINE_ISO = `https://dl-cdn.alpinelinux.org/alpine/v3.20/releases/${machine}/alpine-virt-3.20.3-${machine}.iso`
