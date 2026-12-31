/** Who is signed in, and what the server says when a browser connects. */
import type { Hello } from '@/api/gateway'
import type { UserInfo } from '@/api/types'

export const user: UserInfo = {
  username: 'system:serviceaccount:virtual-machines:ada',
  uid: '5b1f3c1e-0a51-4d6c-9c3b-0d0c5f5f6a01',
  groups: ['system:serviceaccounts', 'system:serviceaccounts:virtual-machines', 'system:authenticated'],
  homeNamespace: 'virtual-machines',
}

const extension = (id: string, name: string, description: string, requires: string[], methods: string[], topics: string[] = []) => ({ id, name, version: '0.1.0', description, requires, methods, topics })

export const hello: Hello = {
  server: { name: 'kubevirt-webgui', version: '0.1.0', product: 'kubevirt-webgui', cluster: 'https://kubernetes.example.com:6443/' },
  auth: { methods: ['token'], required: false, open: false },
  extensions: [
    extension('core', 'Core', 'Authentication, discovery, generic resources, watches and tasks.', [], ['auth.login', 'cluster.discovery', 'resource.list'], ['watch', 'tasks']),
    extension('kubevirt', 'KubeVirt', 'Virtual machine power, consoles, migration, snapshots and clones.', ['kubevirt.io/v1/virtualmachines'], ['vm.start', 'vm.stop', 'vm.migrate'], ['migration.progress']),
    extension('metrics', 'Metrics', 'CPU and memory usage graphs for guests and nodes, from metrics-server.', ['metrics.k8s.io/v1beta1/pods'], [], ['metrics.vmi', 'metrics.node', 'metrics.nodes']),
  ],
  pluginUrls: [],
}
