import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { closed, dialog } from '@/test/story'
import { calls, fail, gatewaySettled, never, theCluster, type Answer } from '@/test/gateway'
import { network } from '@/test/fixtures/catalog'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { namespace, NAMESPACE, node, pvc, usualObjects } from '@/test/fixtures/objects'
import { detail, FINGERPRINT, HOST, hostKey, proxmox, pveDisk, SESSION, session, vms, windowsServer } from '@/test/fixtures/proxmox'
import ProxmoxImportWizard from './ProxmoxImportWizard.vue'

const meta = {
  title: 'Create/ProxmoxImportWizard',
  component: ProxmoxImportWizard,
  render: dialog(ProxmoxImportWizard),
  parameters: { app: { gateway: proxmox } },
  beforeEach: () => {
    localStorage.removeItem('kubevirt-webgui.proxmox.hostKeys')
    localStorage.removeItem('kubevirt-webgui.proxmox.last')
  },
} satisfies Meta<typeof ProxmoxImportWizard>
export default meta
type Story = StoryObj<typeof meta>

const app = (gateway: Record<string, Answer>, rest: object = {}) => ({ app: { gateway: { ...proxmox, ...gateway }, ...rest } })
const wizard = () => within(screen.getByRole('dialog', { name: 'Import: Proxmox VE virtual machine' }))
const nav = (step: string) => within(wizard().getByRole('navigation', { name: 'Steps' })).getByRole('button', { name: new RegExp(`^${step}`) })
const go = (step: string) => userEvent.click(nav(step))
const at = (step: string) => waitFor(() => expect(wizard().getByRole('group', { name: new RegExp(`^${step}, step \\d of 6$`) })).toHaveFocus())
const labelled = (label: string) => new RegExp(`^${label.replace(/[()]/g, '\\$&')}\\*?$`)
const field = (label: string) => wizard().getByLabelText<HTMLInputElement>(labelled(label), { selector: 'input:not([type=radio]), select, textarea' })
const fill = async (label: string, value: string) => {
  await userEvent.clear(field(label))
  if (value) await userEvent.type(field(label), value.replace(/[{[]/g, '$&$&'))
}
const choose = (label: string, value: string) => userEvent.selectOptions(field(label), value)
const press = (name: string | RegExp) => userEvent.click(wizard().getByRole('button', { name }))
const box = (name: string | RegExp) => wizard().getByRole<HTMLInputElement>('checkbox', { name })
const device = (key: string) => within(wizard().getByRole('group', { name: key }))
const summary = () => wizard().getByRole('region', { name: 'Summary' })

async function connect(password = 'not-a-real-password') {
  if (field('Host').value !== HOST) await fill('Host', HOST)
  await fill('Password', password)
  await press('Check host key')
  await userEvent.click(await wizard().findByRole('button', { name: /connect$/ }))
}
/** Sign in and pick a VM: the settings are next. */
async function pick(vm: string) {
  await connect()
  await userEvent.click(await wizard().findByRole('button', { name: vm }))
  await at('Settings')
}

/** Sign in, pick a VM, review, import. */
export const Default: Story = {
  async play() {
    await expect(field('Host')).toHaveFocus()
    await waitFor(() => expect(field('Host')).toHaveAccessibleDescription(`Allowed: ${HOST}, 192.0.2.0/24, *`))
    await expect(wizard().getByRole('button', { name: 'Next' })).toBeDisabled()
    await fill('Host', HOST)
    await press('Check host key')
    const card = within(await wizard().findByRole('group', { name: `Host key of ${HOST}` }))
    await expect(card.getByText(`ssh-ed25519 ${FINGERPRINT}`)).toBeVisible()
    await expect(card.getByText(/ssh_host_ed25519_key.pub/)).toBeVisible()
    await expect(card.getByRole('button', { name: 'Trust and connect' })).toBeDisabled()
    await fill('Password', 'not-a-real-password')
    await userEvent.click(card.getByRole('button', { name: 'Trust and connect' }))
    await expect(calls('proxmox.connect')).toEqual([{ host: HOST, port: 22, user: 'root', fingerprint: FINGERPRINT, password: 'not-a-real-password' }])
    // What signs in stays nowhere in the browser.
    await expect(JSON.stringify({ ...localStorage }) + location.href).not.toContain('not-a-real')

    await at('Virtual machine')
    await expect(await wizard().findByRole('row', { name: /^108 mail/ })).toHaveTextContent('running; shut it down on Proxmox first')
    await expect(wizard().getByRole('row', { name: /^109/ })).toHaveTextContent('locked (backup)')
    await expect(wizard().getByRole('row', { name: /^110 VM 110/ })).toHaveTextContent('node unknown')
    await expect(wizard().getByRole('button', { name: 'mail' })).toBeDisabled()
    await userEvent.click(wizard().getByRole('row', { name: /^108/ }))
    await expect(calls('proxmox.vm')).toEqual([])
    await fill('Filter by id, name, node or tag', 'WEB')
    await expect(wizard().getAllByRole('row')).toHaveLength(2)
    await fill('Filter by id, name, node or tag', 'nothing')
    await expect(wizard().getByText('No virtual machine matches the filter')).toBeVisible()
    await fill('Filter by id, name, node or tag', '')
    await userEvent.click(wizard().getByRole('button', { name: 'intranet' }))
    await at('Settings')
    await choose('Namespace', NAMESPACE)
    await go('Disks')
    await expect(device('ide2').getByRole('checkbox')).toBeDisabled()
    await go('Confirm')
    await expect(summary()).toHaveTextContent('scsi0, 32.0 GiB')
    await userEvent.click(box('Start the VM once its disks are in'))
    await press('Import')
    await waitFor(() => expect(calls('proxmox.import')).toHaveLength(1))
    await expect(calls('proxmox.import')[0]).toMatchObject({ session: SESSION, node: 'pve1', vmid: 107, digest: 'd1', disks: [{ key: 'scsi0', dataVolume: 'intranet-scsi0' }], start: true, vm: { metadata: { namespace: NAMESPACE } } })
    await waitFor(() => expect(closed).toHaveBeenCalledWith({ task: expect.any(String) }))
    await expect(calls('proxmox.disconnect')).toEqual([{ session: SESSION }])
  },
}

/** With a key: what was sent is cleared as soon as it is used. */
export const PrivateKey: Story = {
  async play() {
    await fill('Host', HOST)
    await fill('SSH port', '2222')
    await fill('User', 'importer')
    for (const name of ['SSH private key', 'Password', 'SSH private key']) await userEvent.click(wizard().getByRole('radio', { name }))
    await fill('Private key', 'not a real key')
    await press('Check host key')
    await userEvent.click(await wizard().findByRole('button', { name: 'Trust and connect' }))
    await at('Virtual machine')
    await expect(calls('proxmox.connect')).toEqual([{ host: HOST, port: 2222, user: 'importer', fingerprint: FINGERPRINT, privateKey: 'not a real key', passphrase: undefined }])
    await go('Connect')
    await expect(wizard().getByText(/pve1, pve-manager/)).toBeVisible()
    await press('Disconnect')
    await expect(calls('proxmox.disconnect')).toEqual([{ session: SESSION }])
    await expect(field('Private key')).toHaveValue('')
    await expect(field('SSH port')).toHaveValue(2222)
    await expect(nav('Virtual machine')).toBeDisabled()
    // Again, with a passphrase.
    await fill('Private key', 'not a real key')
    await fill('Passphrase', 'not-a-real-phrase')
    await press('Check host key')
    await expect(await wizard().findByText('Matches the key you accepted before.')).toBeVisible()
    await press('Trust and connect')
    await waitFor(() => expect(calls('proxmox.connect')[1]).toMatchObject({ passphrase: 'not-a-real-phrase' }))
    await expect(localStorage.getItem('kubevirt-webgui.proxmox.last')).toBe(JSON.stringify({ host: HOST, port: 2222, user: 'importer', method: 'key' }))
  },
}

export const HostKeyChanged: Story = {
  beforeEach: () => {
    localStorage.setItem('kubevirt-webgui.proxmox.hostKeys', JSON.stringify({ [`${HOST}:22`]: 'SHA256:another' }))
    localStorage.setItem('kubevirt-webgui.proxmox.last', JSON.stringify({ host: HOST }))
  },
  parameters: app({ 'proxmox.hostKey': () => ({ ...hostKey, algorithm: 'ecdsa-sha2-nistp256' }) }),
  async play() {
    await expect(field('Host')).toHaveValue(HOST)
    await press('Check host key')
    const card = await wizard().findByRole('group', { name: `Host key of ${HOST}` })
    await waitFor(() => expect(card).toHaveFocus())
    await expect(within(card).getByText('The host key has changed')).toBeVisible()
    await expect(within(card).getByRole('button', { name: 'Trust the new key and connect' })).toBeDisabled()
    await press('Not this key')
    await waitFor(() => expect(wizard().getByRole('button', { name: 'Check host key' })).toHaveFocus())
    await expect(calls('proxmox.connect')).toEqual([])
  },
}
export const OtherHostKeys: Story = {
  parameters: app({ 'proxmox.hostKey': ({ params }: any) => ({ ...hostKey, host: params.host, algorithm: params.port === 22 ? 'ecdsa-sha2-nistp256' : 'ssh-rsa' }) }),
  async play() {
    await fill('Host', HOST)
    await press('Check host key')
    await expect(await wizard().findByText(/ssh_host_ecdsa_key.pub/)).toBeVisible()
    // Another port is another server: its key is not known yet.
    await fill('SSH port', '23')
    await expect(wizard().queryByText(/ssh_host_ecdsa_key.pub/)).toBeNull()
    await press('Check host key')
    await expect(await wizard().findByText(/ssh_host_rsa_key.pub/)).toBeVisible()
  },
}

let answer: (value: unknown) => void
let refuse: (reason: unknown) => void
const later = () => new Promise((resolve, reject) => ((answer = resolve), (refuse = reject)))
/** A slow answer for one host is never shown as another's. */
export const HostChangedMeanwhile: Story = {
  parameters: app({ 'proxmox.hostKey': later }),
  async play() {
    await fill('Host', HOST)
    await press('Check host key')
    await waitFor(() => expect(calls('proxmox.hostKey')).toHaveLength(1))
    await expect(wizard().getByRole('button', { name: 'Check host key' })).toBeDisabled()
    await fill('Host', 'pve2.example.com')
    answer(hostKey)
    await gatewaySettled()
    await expect(wizard().queryByRole('group', { name: /^Host key/ })).toBeNull()
    await expect(wizard().getByRole('button', { name: 'Check host key' })).toBeEnabled()
    await press('Check host key')
    await waitFor(() => expect(calls('proxmox.hostKey')).toHaveLength(2))
    await fill('Host', 'pve3.example.com')
    refuse({ status: 502, code: 'ProxmoxError', message: 'no route to host' })
    await press('Check host key')
    await expect(wizard().queryByText(/no route/)).toBeNull()
    await expect(wizard().queryByRole('group', { name: /^Host key/ })).toBeNull()
  },
}

export const NotAllowed: Story = {
  parameters: app({ 'proxmox.hostKey': fail(400, 'BadRequest', 'pve9.example.com is not among the hosts this server may import from (PROXMOX_ALLOWED_HOSTS)') }),
  async play() {
    await fill('Host', 'pve9.example.com')
    await press('Check host key')
    await expect(await wizard().findByText(/is not among the hosts/)).toBeVisible()
    await fill('SSH port', '')
    await expect(wizard().getByRole('button', { name: 'Check host key' })).toBeDisabled()
  },
}
/** A session that cannot be ended ends by itself on the server. */
export const DisconnectFails: Story = {
  parameters: app({ 'proxmox.disconnect': fail(502, 'ProxmoxError', 'the connection is gone') }),
  async play() {
    await connect()
    await at('Virtual machine')
    await go('Connect')
    await press('Disconnect')
    await expect(field('Password')).toHaveValue('')
  },
}
export const WrongPassword: Story = {
  parameters: app({ 'proxmox.connect': fail(502, 'ProxmoxError', 'pve1.example.com refused the sign-in for root') }),
  async play() {
    await connect()
    await expect(await wizard().findByText(/refused the sign-in/)).toBeVisible()
    await expect(field('Password')).toHaveValue('not-a-real-password')
  },
}
/** Nothing is allowed until an administrator says so. A broken memory of the last host does no harm. */
export const NotEnabled: Story = {
  beforeEach: () => localStorage.setItem('kubevirt-webgui.proxmox.last', 'null'),
  parameters: app({ 'proxmox.status': () => ({ enabled: false, allowedHosts: [] }) }),
  async play() {
    await expect(await wizard().findByText('Importing from Proxmox is not enabled')).toBeVisible()
    await fill('Host', HOST)
    await expect(wizard().getByRole('button', { name: 'Check host key' })).toBeDisabled()
    await expect(field('Host')).not.toHaveAccessibleDescription()
  },
}
export const StatusFails: Story = {
  parameters: app({ 'proxmox.status': fail(403, 'Forbidden', 'you may not import virtual machines') }),
  play: async () => expect(await wizard().findByText('you may not import virtual machines')).toBeVisible(),
}
/** A browser that keeps nothing: it only has to be typed again. */
export const NothingRemembered: Story = {
  beforeEach: () => {
    const real = Storage.prototype.setItem
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    return () => void (Storage.prototype.setItem = real)
  },
  play: async () => {
    await connect()
    await at('Virtual machine')
  },
}

/** Closing while it connects: the session that opens after all is ended. */
export const ClosedWhileConnecting: Story = {
  parameters: app({ 'proxmox.connect': later }),
  async play() {
    await connect()
    await waitFor(() => expect(calls('proxmox.connect')).toHaveLength(1))
    await press('Cancel')
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(closed).toHaveBeenCalled())
    await expect(calls('proxmox.disconnect')).toEqual([])
    answer(session)
    await waitFor(() => expect(calls('proxmox.disconnect')).toEqual([{ session: SESSION }]))
  },
}

export const LoadingTheList: Story = {
  parameters: app({ 'proxmox.vms': never }),
  async play() {
    await connect()
    await expect(await wizard().findByText('Loading…')).toBeVisible()
    await expect(wizard().getByRole('button', { name: 'Refresh' })).toBeDisabled()
  },
}
export const NoVirtualMachines: Story = {
  parameters: app({ 'proxmox.vms': () => ({ node: 'pve1', vms: [], nodes: [] }) }),
  async play() {
    await connect()
    await expect(await wizard().findByText('No virtual machines')).toBeVisible()
  },
}
let down = true
/** A list that could not be read is not an empty one. */
export const ListFails: Story = {
  parameters: app({ 'proxmox.vms': () => (down ? Promise.reject({ status: 502, code: 'ProxmoxError', message: 'pvesh: got timeout' }) : vms()) }),
  async play() {
    down = true
    await connect()
    await expect(await wizard().findByText('Could not load the virtual machines')).toBeVisible()
    await expect(wizard().queryByText('No virtual machines')).toBeNull()
    down = false
    await press('Try again')
    await expect(await wizard().findByRole('button', { name: 'intranet' })).toBeVisible()
  },
}

let expired: string[] = []
const orExpired = (method: string, value: Answer): Answer => (ask) => (expired.includes(method) ? Promise.reject({ status: 401, code: 'ProxmoxSessionExpired', message: 'the Proxmox session has ended; connect again' }) : value(ask))
/** An ended session leads back to signing in, and what was chosen is kept. */
export const SessionEnded: Story = {
  parameters: app({ 'proxmox.vms': orExpired('vms', vms), 'proxmox.vm': orExpired('vm', proxmox['proxmox.vm']), 'proxmox.import': orExpired('import', proxmox['proxmox.import']) }),
  beforeEach: () => void (expired = []),
  async play() {
    await pick('intranet')
    await fill('Name', 'intranet-2')
    await go('Confirm')
    expired = ['import']
    await press('Import')
    await expect(await wizard().findByText(/The Proxmox session has ended/)).toBeVisible()
    await at('Connect')
    await expect(nav('Settings')).toBeDisabled()
    expired = ['vms']
    await connect()
    await waitFor(() => expect(calls('proxmox.vms')).toHaveLength(2))
    await expect(await wizard().findByText(/The Proxmox session has ended/)).toBeVisible()
    expired = ['vm']
    await connect()
    await userEvent.click(await wizard().findByRole('button', { name: 'intranet' }))
    await expect(await wizard().findByText(/The Proxmox session has ended/)).toBeVisible()
    expired = []
    await connect()
    await at('Virtual machine')
    await go('Settings')
    await expect(field('Name')).toHaveValue('intranet-2')
    // Another host has other machines.
    await go('Connect')
    await press('Disconnect')
    await fill('Host', 'pve2.example.com')
    await fill('Password', 'not-a-real-password')
    await press('Check host key')
    await userEvent.click(await wizard().findByRole('button', { name: /connect$/ }))
    await at('Virtual machine')
    await expect(nav('Settings')).toBeDisabled()
  },
}

let digest = 'd1'
/** Going back to look, and clicking the same machine again, keeps what was filled in, unless it changed on Proxmox. */
export const SameVmAgain: Story = {
  parameters: app({ 'proxmox.vm': ({ params }: any) => detail({ digest }, params.vmid) }),
  beforeEach: () => void (digest = 'd1'),
  async play() {
    await pick('intranet')
    await fill('Name', 'intranet-2')
    await go('Virtual machine')
    await userEvent.click(await wizard().findByRole('button', { name: 'intranet' }))
    await at('Settings')
    await expect(field('Name')).toHaveValue('intranet-2')
    digest = 'd3'
    await go('Virtual machine')
    await userEvent.click(await wizard().findByRole('button', { name: 'intranet' }))
    await at('Settings')
    await expect(field('Name')).toHaveValue('intranet')
  },
}

const answers = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>()
/** Two quick clicks: the last one counts, whatever answers first. */
export const TwoQuickClicks: Story = {
  parameters: app({ 'proxmox.vm': ({ params }: any) => new Promise((resolve, reject) => answers.set(params.vmid, { resolve, reject })) }),
  async play() {
    await connect()
    await userEvent.click(await wizard().findByRole('button', { name: 'intranet' }))
    await userEvent.click(wizard().getByRole('button', { name: 'Accounts Server' }))
    await expect(wizard().getByText('Reading the configuration of VM 210…')).toBeVisible()
    await waitFor(() => expect(answers.size).toBe(2))
    answers.get(210)!.resolve(windowsServer())
    await at('Settings')
    answers.get(107)!.resolve(detail())
    await go('Virtual machine')
    await go('Settings')
    await expect(field('Name')).toHaveValue('accounts-server')
    await go('Virtual machine')
    await userEvent.click(wizard().getByRole('button', { name: 'intranet' }))
    await waitFor(() => expect(calls('proxmox.vm')).toHaveLength(3))
    const slow = answers.get(107)!
    await userEvent.click(wizard().getByRole('button', { name: 'debian-template' }))
    await waitFor(() => expect(answers.has(900)).toBe(true))
    slow.reject({ status: 502, code: 'ProxmoxError', message: 'too slow' })
    answers.get(900)!.reject({ status: 502, code: 'ProxmoxError', message: 'VM 900 has no configuration' })
    await expect(await wizard().findByText('VM 900 has no configuration')).toBeVisible()
    await expect(wizard().queryByText('too slow')).toBeNull()
  },
}

/** Everything Proxmox has that KubeVirt does otherwise is said before anything is copied. */
export const WindowsServer: Story = {
  parameters: app({}, { objects: () => [...usualObjects(), network('lan'), network('dmz'), network('office', 'lab')] }),
  async play() {
    await pick('Accounts Server')
    await expect(wizard().getByText(/Importing VM 210 \(Accounts Server\) from pve2: win11, UEFI, i440fx/)).toBeVisible()
    await choose('Namespace', NAMESPACE)
    await expect(field('CPU type')).toHaveAccessibleDescription(/^Proxmox: host \(\+aes\)/)
    await expect(box(/Enable \(Proxmox had/)).toBeChecked()
    // Secure Boot goes with UEFI, and is no dead end without it.
    await choose('Firmware', 'bios')
    await expect(box(/Enable \(Proxmox had/)).not.toBeChecked()
    await choose('Firmware', 'uefi')
    await userEvent.click(box(/Enable \(Proxmox had/))
    for (const name of [/Emulated TPM/, /Hyper-V/, /Keep the UUID/, /VGA display/, /USB tablet/, /Allow USB/]) await userEvent.click(box(name))
    for (const name of [/Emulated TPM/, /Hyper-V/, /VGA display/, /USB tablet/, /Allow USB/]) await userEvent.click(box(name))
    await fill('Description', 'Files.')

    await go('Disks')
    await expect(wizard().getByText('Not copied: the EFI variables disk and the TPM state. KubeVirt keeps its own.')).toBeVisible()
    await userEvent.click(device('ide2').getByRole('checkbox'))
    await expect(device('ide2').getByLabelText('Bus')).toBeDisabled()
    await userEvent.click(device('ide2').getByRole('checkbox'))
    const disk = device('ide0')
    await userEvent.selectOptions(disk.getByLabelText('Bus'), 'scsi')
    await waitFor(() => expect(within(disk.getByLabelText('Storage')).getByRole('option', { name: /archive/ })).toBeVisible())
    await userEvent.selectOptions(disk.getByLabelText('Storage'), 'archive')
    await userEvent.selectOptions(disk.getByLabelText('Volume mode'), 'Block')
    await userEvent.selectOptions(disk.getByLabelText('Access mode'), 'ReadWriteMany')

    await go('Network')
    const nic = (key: string) => device(key).getByLabelText<HTMLSelectElement>('Connect to')
    await waitFor(() => expect(nic('net1')).toHaveValue('multus:dmz'))
    await userEvent.selectOptions(nic('net1'), 'multus:lan')
    await userEvent.selectOptions(device('net1').getByLabelText('Model'), 'e1000')
    await userEvent.click(device('net1').getByRole('checkbox', { name: 'Keep BC:24:11:00:00:02' }))
    await expect(device('net2').getByRole('checkbox', { name: 'Proxmox gave it none' })).toBeDisabled()

    await go('Confirm')
    await expect(wizard().getByText('hostpci0: PCI passthrough')).toBeVisible()
    await expect(wizard().getByText(/both copies share its MAC address\.$/)).toBeVisible()
    await expect(summary()).toHaveTextContent('net0 → masquerade, net1 → Multus lan, net2 → Multus dmz')
    await expect(summary()).toHaveTextContent('UEFI + Secure Boot, TPM')
    await press('Import')
    await waitFor(() => expect(calls('proxmox.import')).toHaveLength(1))
    const { vm } = calls('proxmox.import')[0]
    await expect(vm.spec.dataVolumeTemplates[1].spec.storage).toMatchObject({ storageClassName: 'archive', volumeMode: 'Block', accessModes: ['ReadWriteMany'] })
    await expect(vm.spec.template.spec.networks.map((n: any) => n.multus?.networkName ?? 'pod')).toEqual(['pod', 'lan', 'dmz'])
  },
}

/** A network belongs to a namespace, and a NIC someone left out stays out. */
export const NetworksOfAnotherNamespace: Story = {
  parameters: app({}, { objects: () => [...usualObjects(), namespace('empty'), network('lan'), network('office', 'lab')] }),
  async play() {
    await pick('Accounts Server')
    await choose('Namespace', NAMESPACE)
    await go('Network')
    const nic = (key: string) => device(key).getByLabelText<HTMLSelectElement>('Connect to')
    await waitFor(() => expect(nic('net1')).toHaveValue('multus:lan'))
    await userEvent.selectOptions(nic('net2'), 'none')
    await userEvent.selectOptions(nic('net0'), 'multus:lan')
    await go('Settings')
    await choose('Namespace', 'lab')
    await go('Network')
    await waitFor(() => expect(nic('net1')).toHaveValue('multus:office'))
    await expect([nic('net0').value, nic('net2').value]).toEqual(['none', 'none'])
    await go('Settings')
    await choose('Namespace', 'empty')
    await go('Network')
    await expect(await wizard().findByText(/need a Multus NetworkAttachmentDefinition in empty/)).toBeVisible()
    await waitFor(() => expect(nic('net1')).toHaveValue('none'))
    for (const key of ['net0', 'net1']) await userEvent.selectOptions(nic(key), 'bridge')
    await expect(nic('net1')).toHaveAccessibleDescription(/connect net1 to another network or leave it out/)
  },
}
export const WithoutMultus: Story = {
  parameters: app({ 'cluster.discovery': () => discoveryWithout('k8s.cni.cncf.io') }),
  async play() {
    await pick('Accounts Server')
    await go('Network')
    await expect(device('net1').getByLabelText('Connect to')).toHaveValue('none')
  },
}

/** Problems are named at the field, and the step with one is marked. */
export const Problems: Story = {
  parameters: app({ 'proxmox.vm': () => detail({ disks: [pveDisk('scsi0', { sizeBytes: undefined, volid: undefined })] }) }, { objects: () => [...usualObjects(), pvc('intranet-scsi0', {}, 'lab')] }),
  async play() {
    await pick('intranet')
    await expect(nav('Disks')).toHaveAccessibleName('Disks')
    for (const [name, problem] of [['Bad Name', /lowercase letters/], ['web-1', /A VM named web-1 already exists/], ['intranet', /A disk named intranet-scsi0 already exists in lab/]] as const) {
      await fill('Name', name)
      await choose('Namespace', name === 'web-1' ? NAMESPACE : 'lab')
      await waitFor(() => expect(field('Name')).toHaveAccessibleDescription(problem))
    }
    await fill('Name', 'intranet-2')
    await fill('Sockets', '0')
    await expect(field('Sockets')).toHaveAccessibleDescription(/at least 1/)
    await fill('Cores', '')
    await expect(field('Cores')).toBeInvalid()
    await fill('Memory (MiB)', '64')
    await expect(field('Memory (MiB)')).toHaveAccessibleDescription(/at least 128 MiB/)
    await choose('Namespace', 'New namespace…')
    await expect(field('Namespace')).toHaveAccessibleDescription('Choose a valid namespace')
    await go('Disks')
    await expect(device('scsi0').getByRole('checkbox')).toHaveAccessibleDescription(/size of scsi0 is unknown/)
    await go('Confirm')
    await expect(wizard().getByRole('button', { name: 'Import' })).toBeDisabled()
    await expect(nav('Disks')).toHaveAccessibleName('Disks needs attention')
    await userEvent.click(within(wizard().getByRole('alert')).getByRole('button', { name: 'Settings' }))
    await at('Settings')
  },
}

export const NoDisksNoNetwork: Story = {
  parameters: app({ 'proxmox.vm': () => detail({ disks: [], nics: [], ostype: undefined, smbios: {}, tpm: true, vga: 'std', bootOrder: [] }) }),
  async play() {
    await pick('intranet')
    await expect(wizard().getByText(/from pve1: unknown OS, BIOS, q35/)).toBeVisible()
    await expect(box(/Keep the UUID/)).toBeDisabled()
    await fill('CPU type', '')
    await choose('Firmware', 'uefi')
    await go('Disks')
    await expect(wizard().getByText('This VM has no disks.')).toBeVisible()
    await expect(wizard().getByText('Not copied: the TPM state. KubeVirt keeps its own.')).toBeVisible()
    await go('Network')
    await expect(wizard().getByText('This VM has no network devices.')).toBeVisible()
    await go('Confirm')
    await expect(wizard().getByRole('row', { name: /^Disks to copy/ })).toHaveTextContent(/none$/)
    await expect(wizard().getByRole('row', { name: /^Network/ })).toHaveTextContent(/none$/)
    await expect(summary()).toHaveTextContent(/default model.*UEFI, TPM/)
  },
}

const cpu = (name: string, host: string) => {
  const made = node(name)
  made.metadata.labels = { 'kubevirt.io/schedulable': 'true', [`host-model-cpu.node.kubevirt.io/${host}`]: 'true', [`cpu-model.node.kubevirt.io/${host}`]: 'true', 'cpu-model.node.kubevirt.io/Westmere': 'true' }
  return made
}
/** Nodes with different CPUs: the VM starts with a model they share. No namespace has to exist yet. */
export const MixedCpus: Story = {
  parameters: app({}, { objects: () => [cpu('heron', 'EPYC-Rome'), cpu('kestrel', 'Skylake-Client')] }),
  async play() {
    await pick('intranet')
    await expect(field('CPU type')).toHaveValue('Westmere')
    await expect(field('Namespace')).toHaveValue('default')
    await fill('CPU type', 'EPYC-Milan')
    await expect(field('CPU type')).toHaveAccessibleDescription(/No node can run the CPU model EPYC-Milan/)
  },
}
export const AnotherNamespace: Story = {
  parameters: app({}, { objects: () => [namespace('greenhouse')] }),
  async play() {
    await pick('intranet')
    await expect(field('Namespace')).toHaveValue('greenhouse')
  },
}

/** Checked first; and a check is only good for what was checked. */
export const DryRun: Story = {
  async play() {
    await pick('intranet')
    await go('Confirm')
    await press('Validate (dry run)')
    await expect(await wizard().findByText('The API server accepts this virtual machine.')).toBeVisible()
    await go('Settings')
    await fill('Name', 'intranet-2')
    await go('Confirm')
    await expect(wizard().queryByText('The API server accepts this virtual machine.')).toBeNull()
    await go('Settings')
    await choose('Namespace', 'New namespace…')
    await fill('Namespace', 'greenhouse')
    await go('Confirm')
    await press('Validate (dry run)')
    await expect(await wizard().findByText(/greenhouse does not exist yet; it is created when you import/)).toBeVisible()
    await press('Import')
    await waitFor(() => expect(calls('proxmox.import')).toHaveLength(1))
    await expect(theCluster().get({ apiVersion: 'v1', resource: 'namespaces', name: 'greenhouse' })).toBeTruthy()
  },
}
export const NoPermission: Story = {
  parameters: app({}, { denied: ['create virtualmachines'] }),
  async play() {
    await pick('intranet')
    await go('Confirm')
    for (const button of ['Validate (dry run)', 'Import']) {
      await press(button)
      await expect(await wizard().findByText(/cannot create resource "virtualmachines"/)).toBeVisible()
    }
    await expect(calls('proxmox.import')).toEqual([])
  },
}
/** The wizard stays, with the reason. */
export const ImportFails: Story = {
  parameters: app({ 'proxmox.import': fail(502, 'ProxmoxError', 'pve1.example.com is not answering') }),
  async play() {
    await pick('intranet')
    await go('Confirm')
    await press('Import')
    await expect(await wizard().findByText('pve1.example.com is not answering')).toBeVisible()
    await expect(closed).not.toHaveBeenCalled()
  },
}
/** One import, however often it is clicked. */
export const Importing: Story = {
  parameters: app({ 'proxmox.import': never }),
  async play() {
    await pick('intranet')
    await go('Confirm')
    const button = wizard().getByRole('button', { name: 'Import' })
    button.click()
    button.click()
    await waitFor(() => expect(calls('proxmox.import')).toHaveLength(1))
    await expect(wizard().getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await expect(calls('proxmox.import')).toHaveLength(1)
  },
}

export const Phone: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: app({ 'proxmox.vm': () => ({ ...windowsServer(), node: 'a-node-with-a-rather-long-name' }) }),
  async play() {
    await pick('Accounts Server')
    for (const step of ['Disks', 'Network', 'Confirm']) await go(step)
    await expect(summary()).toBeVisible()
  },
}
