import { describe, expect, it } from 'vitest'
import { applyStructured, findCloudInit, lockedBecause, networkData, structuredProblems, toStructured, userData, withData, type Structured } from './cloudinit'
import { loadYaml } from './yaml'

const none: Structured = { user: '', password: '', sshKeys: '', hostname: '', upgrade: false, ipMode: 'unset', address: '', gateway: '', dns: '' }
const fields = (user = '', network = '') => toStructured(user, network).fields
/** The documents after `change`, read again. */
function change(user: string, network: string, changes: Partial<Structured>) {
  const out = applyStructured(user, network, { ...fields(user, network), ...changes })
  return { user: loadYaml(out.userData) as any, network: out.networkData && (loadYaml(out.networkData) as any), text: out }
}

it('finds the drive of either kind', () => {
  expect(findCloudInit({ volumes: [{ name: 'root' }, { name: 'a', cloudInitNoCloud: { userData: 'x' } }] })).toEqual({ name: 'a', kind: 'cloudInitNoCloud', source: { userData: 'x' } })
  expect(findCloudInit({ volumes: [{ name: 'b', cloudInitConfigDrive: {} }] })).toMatchObject({ name: 'b', kind: 'cloudInitConfigDrive' })
  expect([findCloudInit({ volumes: [{ name: 'root' }] }), findCloudInit(undefined)]).toEqual([null, null])
})

it('reads text, or base64', () => {
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode('user: zoë')))
  expect([userData({ userData: 'a' }), userData({ userDataBase64: b64 }), userData({}), userData(null)]).toEqual(['a', 'user: zoë', '', ''])
  expect([networkData({ networkData: 'a' }), networkData({ networkDataBase64: b64 }), networkData(undefined)]).toEqual(['a', 'user: zoë', ''])
})

it('does not offer to change what it cannot show', () => {
  expect(lockedBecause({ secretRef: { name: 'web' } }, 'userData')).toContain('Secret web')
  expect(lockedBecause({ userDataSecretRef: { name: 'web' } }, 'userData')).toContain('Secret web')
  expect(lockedBecause({ networkDataSecretRef: { name: 'net' } }, 'networkData')).toContain('Secret net')
  expect(lockedBecause({ secretRef: { name: 'web' } }, 'networkData')).toBeNull()
  // Gzip, and not base64 at all.
  for (const userDataBase64 of ['H4sIAAAAAAAA/w==', '%%%']) expect(lockedBecause({ userDataBase64 }, 'userData')).toContain('not text')
  expect(lockedBecause({ userData: 'a', userDataBase64: '%%%' }, 'userData')).toBeNull()
  expect(lockedBecause({ userDataBase64: btoa('a') }, 'userData')).toBeNull()
  expect(lockedBecause(undefined, 'networkData')).toBeNull()
})

describe('reading the settings', () => {
  it('takes them as they are commonly written', () => {
    expect(fields('user: ada\npassword: secret\nssh_authorized_keys: [a, b]\nhostname: web\npackage_upgrade: true')).toEqual({ ...none, user: 'ada', password: 'secret', sshKeys: 'a\nb', hostname: 'web', upgrade: true })
    expect(fields('user: { name: ada, shell: /bin/sh }\npassword: 1234\nssh_authorized_keys: a\nhostname: web\nfqdn: web.example.com')).toEqual({ ...none, user: 'ada', password: '1234', sshKeys: 'a', hostname: 'web.example.com' })
    expect(fields('user: { shell: /bin/sh }')).toEqual(none)
    expect(toStructured('#cloud-config\n', '')).toEqual({ fields: none, parsed: true })
  })

  it.each(['#!/bin/sh\necho hello', '#include\nhttps://example.com/a', '#cloud-boothook\ntouch /a', '## template: jinja\n#cloud-config\nuser: ada', 'Content-Type: multipart/mixed; boundary="a"', 'just a line', '- a\n- b', 'user: [unclosed'])('leaves alone what is no plain cloud-config: %s', (text) => {
    expect(toStructured(text, '')).toEqual({ fields: none, parsed: false })
  })

  it('reads the first interface', () => {
    const eth = (value: object) => JSON.stringify({ version: 2, ethernets: { eth0: value } })
    expect(fields('', eth({ dhcp4: true })).ipMode).toBe('dhcp')
    expect(fields('', eth({ addresses: ['10.0.0.2/24', '10.0.0.3/24'], gateway4: '10.0.0.1', nameservers: { addresses: ['1.1.1.1', '9.9.9.9'] } }))).toEqual({ ...none, ipMode: 'static', address: '10.0.0.2/24', gateway: '10.0.0.1', dns: '1.1.1.1 9.9.9.9' })
    expect(fields('', JSON.stringify({ network: { ethernets: { eth0: { addresses: ['10.0.0.2/24'], routes: [{ to: '10.1.0.0/16', via: '10.0.0.9' }, { to: '0.0.0.0/0', via: '10.0.0.1' }] } } } })).gateway).toBe('10.0.0.1')
    expect(fields('', eth({ addresses: ['10.0.0.2/24'] }))).toMatchObject({ gateway: '', dns: '' })
    for (const other of [eth({}), 'version: 1\nconfig: []']) expect(fields('', other).ipMode).toBe('unset')
    expect(toStructured('', 'a: [').parsed).toBe(false)
  })
})

describe('changing the settings', () => {
  it('leaves both documents to the letter when nothing changed', () => {
    const user = '#cloud-config\n# keep me\nuser: {name: ada, shell: /bin/zsh}\npassword: 0123\n'
    const network = '# by hand\nversion: 2\nethernets: {eth0: {dhcp4: true, mtu: 9000}}\n'
    expect(change(user, network, {}).text).toEqual({ userData: user, networkData: network })
    expect(change('', '', {}).text).toEqual({ userData: '', networkData: '' })
  })

  it('changes only what was changed', () => {
    const user = '#cloud-config\nuser: {name: ada, shell: /bin/zsh}\npassword: secret\nruncmd: [ls]\nhostname: web\n'
    expect(change(user, '', { user: ' bob ' }).user).toEqual({ user: { name: 'bob', shell: '/bin/zsh' }, password: 'secret', runcmd: ['ls'], hostname: 'web' })
    expect(change(user, '', { password: '' }).user).not.toHaveProperty('password')
    const all = change('#cloud-config\nchpasswd: {list: x}\n', '', { user: 'ada', password: 'new', sshKeys: ' a \n\nb', hostname: 'web.example.com', upgrade: true })
    expect(all.text.userData).toMatch(/^#cloud-config\n/)
    expect(all.user).toEqual({ user: 'ada', password: 'new', chpasswd: { list: 'x', expire: false }, ssh_authorized_keys: ['a', 'b'], hostname: 'web', fqdn: 'web.example.com', package_upgrade: true })
    expect(change('user: ada\nssh_authorized_keys: [a]\nhostname: web\nfqdn: web\npackage_upgrade: true', '', { user: '', sshKeys: ' ', hostname: '', upgrade: false }).text.userData).toBe('#cloud-config\n')
  })

  it('writes a first network config', () => {
    const base = { version: 2, ethernets: { eth0: { match: { name: 'e*' } } } } as any
    expect(change('', '', { ipMode: 'dhcp' }).network).toEqual({ ...base, ethernets: { eth0: { match: { name: 'e*' }, dhcp4: true } } })
    expect(change('', 'version: 1\nconfig: []', { ipMode: 'static', address: ' 10.0.0.2/24 ' }).network.ethernets.eth0).toEqual({ match: { name: 'e*' }, addresses: ['10.0.0.2/24'] })
  })

  it('keeps the other interfaces and settings of an existing one', () => {
    const network = JSON.stringify({ network: { version: 2, ethernets: { ens3: { mtu: 9000, addresses: ['10.0.0.2/24', '10.0.0.3/24'], gateway4: '10.0.0.1', routes: [{ to: '10.1.0.0/16', via: '10.0.0.9' }], nameservers: { search: ['example.com'], addresses: ['1.1.1.1'] } }, ens4: { dhcp4: true } } } })
    expect(change('', network, { address: '10.0.0.7/24', gateway: '10.0.0.254', dns: '9.9.9.9, 1.0.0.1' }).network.network.ethernets).toEqual({
      ens3: { mtu: 9000, addresses: ['10.0.0.7/24', '10.0.0.3/24'], routes: [{ to: '10.1.0.0/16', via: '10.0.0.9' }, { to: 'default', via: '10.0.0.254' }], nameservers: { search: ['example.com'], addresses: ['9.9.9.9', '1.0.0.1'] } },
      ens4: { dhcp4: true },
    })
    expect(change('', network, { ipMode: 'dhcp' }).network.network.ethernets.ens3).toEqual({ mtu: 9000, dhcp4: true, routes: [{ to: '10.1.0.0/16', via: '10.0.0.9' }] })
    expect(change('', network, { gateway: '', dns: '' }).network.network.ethernets.ens3.nameservers).toEqual({ search: ['example.com'] })
    expect(change('', network, { ipMode: 'unset' }).text.networkData).toBe(network)
  })
})

it('checks what was typed', () => {
  const problems = (changes: Partial<Structured>) => Object.keys(structuredProblems({ ...none, ...changes }))
  for (const hostname of ['', 'web', 'Web-1.example.com']) expect(problems({ hostname })).toEqual([])
  for (const hostname of ['web_1', '-web', 'web.', 'a b']) expect(problems({ hostname })).toEqual(['hostname'])
  expect(problems({ ipMode: 'dhcp', address: 'nonsense' })).toEqual([])
  for (const address of ['10.0.0.2/24', '2001:db8::2/64']) expect(problems({ ipMode: 'static', address, gateway: '10.0.0.1', dns: '1.1.1.1 2001:db8::1' })).toEqual([])
  for (const address of ['', '10.0.0.2', '10.0.0.256/24', '10.0.0/24', '10.0.0.2/33', '2001:db8::2/129', '10.0.0.2/x']) expect(problems({ ipMode: 'static', address })).toEqual(['address'])
  expect(structuredProblems({ ...none, ipMode: 'static', address: '10.0.0.2/24', gateway: 'router', dns: '1.1.1.1 quad9' })).toEqual({ gateway: expect.any(String), dns: 'quad9 is not an address' })
})

it('writes only the parts it is given', () => {
  const source = { userDataBase64: 'x', networkDataBase64: 'y' }
  expect(withData(source, 'a', 'b')).toEqual({ userData: 'a', networkData: 'b' })
  expect(withData({ secretRef: { name: 'web' }, networkData: 'b' }, null, ' ')).toEqual({ secretRef: { name: 'web' } })
  expect(withData(source, null, null)).toEqual(source)
})
