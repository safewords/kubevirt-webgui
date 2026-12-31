/** Reading and writing cloud-init user data and network config. */
import { dump } from 'js-yaml'
import { loadYaml } from './yaml'

export type CloudInitKind = 'cloudInitNoCloud' | 'cloudInitConfigDrive'

export interface CloudInitVolume {
  name: string
  kind: CloudInitKind
  source: any
}

export function findCloudInit(spec: any): CloudInitVolume | null {
  for (const volume of spec?.volumes ?? []) {
    if (volume.cloudInitNoCloud) return { name: volume.name, kind: 'cloudInitNoCloud', source: volume.cloudInitNoCloud }
    if (volume.cloudInitConfigDrive) return { name: volume.name, kind: 'cloudInitConfigDrive', source: volume.cloudInitConfigDrive }
  }
  return null
}

function decode(base64: string | undefined): string | undefined {
  if (!base64) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))
  } catch {
    return undefined
  }
}

export function userData(source: any): string {
  return source?.userData ?? decode(source?.userDataBase64) ?? ''
}

export function networkData(source: any): string {
  return source?.networkData ?? decode(source?.networkDataBase64) ?? ''
}

/** Why the user data, or the network config, cannot be changed here. Saving it would lose what is there. */
export function lockedBecause(source: any, part: 'userData' | 'networkData'): string | null {
  const secret = source?.[`${part}SecretRef`] ?? (part === 'userData' ? source?.secretRef : undefined)
  const what = part === 'userData' ? 'user data' : 'network config'
  if (secret) return `The ${what} comes from the Secret ${secret.name}. Edit the Secret to change it.`
  const encoded = source?.[`${part}Base64`]
  return encoded && !source[part] && decode(encoded) === undefined ? `The ${what} is not text (compressed, perhaps), so it cannot be shown or changed here.` : null
}

/** The Proxmox-style fields, as far as the user data can be read as them. */
export interface Structured {
  user: string
  password: string
  sshKeys: string
  hostname: string
  upgrade: boolean
  ipMode: 'dhcp' | 'static' | 'unset'
  address: string
  gateway: string
  dns: string
}

/** What cloud-init runs, includes or fills in rather than reads as cloud-config. As YAML it would look like a comment, or one long string. */
const NOT_CONFIG = /^\s*(#!|#include|#cloud-boothook|#cloud-config-archive|#cloud-config-jsonp|#part-handler|## *template:|content-type:|mime-version:)/i

type Doc = Record<string, any>
const isMap = (value: unknown): value is Doc => !!value && typeof value === 'object' && !Array.isArray(value)

/** A document as a map: empty when there is nothing in it, `null` when it is something else. */
function read(text: string): Doc | null {
  try {
    const doc = loadYaml(text) ?? {}
    return isMap(doc) ? doc : null
  } catch {
    return null
  }
}

const cloudConfig = (user: string) => (NOT_CONFIG.test(user) ? null : read(user))
const interfacesIn = (network: Doc | null): Doc => network?.ethernets ?? network?.network?.ethernets ?? {}
const isDefault = (route: any) => ['default', '0.0.0.0/0', '::/0'].includes(route.to)

export function toStructured(user: string, network: string): { fields: Structured; parsed: boolean } {
  const fields: Structured = { user: '', password: '', sshKeys: '', hostname: '', upgrade: false, ipMode: 'unset', address: '', gateway: '', dns: '' }
  const doc = cloudConfig(user)
  if (doc) {
    fields.user = String((isMap(doc.user) ? doc.user.name : doc.user) ?? '')
    fields.password = String(doc.password ?? '')
    fields.sshKeys = [doc.ssh_authorized_keys ?? []].flat().join('\n')
    fields.hostname = String(doc.fqdn ?? doc.hostname ?? '')
    fields.upgrade = !!doc.package_upgrade
  }
  const net = read(network)
  const [first] = Object.values(interfacesIn(net))
  if (first?.dhcp4) fields.ipMode = 'dhcp'
  else if (first?.addresses?.length) {
    fields.ipMode = 'static'
    fields.address = String(first.addresses[0])
    fields.gateway = first.gateway4 ?? first.routes?.find(isDefault)?.via ?? ''
    fields.dns = (first.nameservers?.addresses ?? []).join(' ')
  }
  return { fields, parsed: !!doc && !!net }
}

const IPV4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)(\.(?!$)|$)){4}$/
const isAddress = (text: string) => IPV4.test(text) || (text.includes(':') && /^[0-9a-f:]+$/i.test(text))
const words = (text: string) => text.split(/[\s,]+/).filter(Boolean)

/** What is wrong with the fields, by field. */
export function structuredProblems(fields: Structured): Partial<Record<keyof Structured, string>> {
  const out: Partial<Record<keyof Structured, string>> = {}
  if (fields.hostname.trim() && !/^([a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?(\.(?!$)|$))+$/i.test(fields.hostname.trim())) out.hostname = 'Letters, digits and dashes, with dots between the parts'
  if (fields.ipMode !== 'static') return out
  const [address, prefix] = fields.address.trim().split('/')
  if (!isAddress(address) || !/^\d+$/.test(prefix ?? '') || Number(prefix) > (address.includes(':') ? 128 : 32)) out.address = 'Use an address with its prefix, e.g. 192.168.10.20/24'
  if (fields.gateway.trim() && !isAddress(fields.gateway.trim())) out.gateway = 'Use an address, e.g. 192.168.10.1'
  const wrong = words(fields.dns).find((dns) => !isAddress(dns))
  if (wrong) out.dns = `${wrong} is not an address`
  return out
}

/**
 * cloud-config keys for a guest hostname. `hostname` alone loses on Fedora and
 * RHEL-family images: they prefer the FQDN, which cloud-init otherwise takes from
 * the meta-data KubeVirt writes (`local-hostname`, the VM name). Setting `fqdn`
 * as well makes the chosen name stick everywhere.
 */
export function hostnameKeys(name: string): { hostname: string; fqdn: string } {
  const fqdn = name.trim()
  return { hostname: fqdn.split('.')[0], fqdn }
}

/** Put the fields that differ into the existing documents, keeping everything else in them. */
export function applyStructured(user: string, network: string, fields: Structured): { userData: string; networkData: string } {
  const { fields: before } = toStructured(user, network)
  const differ = (...keys: Array<keyof Structured>) => keys.some((key) => fields[key] !== before[key])
  return {
    userData: differ('user', 'password', 'sshKeys', 'hostname', 'upgrade') ? changedUser(user, before, fields) : user,
    networkData: fields.ipMode !== 'unset' && differ('ipMode', 'address', 'gateway', 'dns') ? changedNetwork(network, fields) : network,
  }
}

function changedUser(user: string, before: Structured, fields: Structured): string {
  const doc = cloudConfig(user) ?? {}
  const set = (key: string, value: unknown) => {
    if (!value || (Array.isArray(value) && !value.length)) delete doc[key]
    else doc[key] = value
  }
  if (fields.user !== before.user) set('user', isMap(doc.user) ? { ...doc.user, name: fields.user.trim() } : fields.user.trim())
  if (fields.password !== before.password) {
    set('password', fields.password)
    if (fields.password) doc.chpasswd = { ...doc.chpasswd, expire: false }
  }
  if (fields.sshKeys !== before.sshKeys) set('ssh_authorized_keys', fields.sshKeys.split('\n').map((k) => k.trim()).filter(Boolean))
  if (fields.hostname !== before.hostname) for (const [key, value] of Object.entries(hostnameKeys(fields.hostname))) set(key, value)
  if (fields.upgrade !== before.upgrade) set('package_upgrade', fields.upgrade)
  return `#cloud-config\n${Object.keys(doc).length ? dump(doc, { lineWidth: 200, noRefs: true }) : ''}`
}

function changedNetwork(network: string, fields: Structured): string {
  let net = read(network)
  if (!net || !Object.keys(interfacesIn(net)).length) net = { version: 2, ethernets: { eth0: { match: { name: 'e*' } } } }
  const interfaces = interfacesIn(net)
  const [name] = Object.keys(interfaces)
  const { dhcp4, addresses = [], gateway4, routes = [], nameservers = {}, ...rest } = interfaces[name]
  const others = routes.filter((route: any) => !isDefault(route))
  if (fields.ipMode === 'dhcp') {
    interfaces[name] = { ...rest, dhcp4: true, ...(others.length ? { routes: others } : {}) }
    return dump(net)
  }
  const gateway = fields.gateway.trim()
  if (gateway) others.push({ to: 'default', via: gateway })
  const { addresses: _, ...search } = nameservers
  const dns = words(fields.dns)
  if (dns.length) search.addresses = dns
  interfaces[name] = {
    ...rest,
    addresses: [fields.address.trim(), ...addresses.slice(1)],
    ...(others.length ? { routes: others } : {}),
    ...(Object.keys(search).length ? { nameservers: search } : {}),
  }
  return dump(net)
}

/** The volume source with new data. A part that is `null` stays as it is; base64 becomes plain text. */
export function withData(source: any, user: string | null, network: string | null): any {
  const next = { ...source }
  if (user !== null) {
    delete next.userDataBase64
    next.userData = user
  }
  if (network !== null) {
    delete next.networkDataBase64
    if (network.trim()) next.networkData = network
    else delete next.networkData
  }
  return next
}
