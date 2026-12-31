import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NAT, NAT_STATUS, applied, bridgedVm, bridgedVmi, natSetting, natStatus } from '@/test/fixtures/networks'
import { isCidr, isIpv4, isMac, loadPresets, problems, readEntries, readStatus, savePresets, splitRanges, writeEntries } from './offsubnet'

const withSetting = (text: string) => bridgedVm('scada', { spec: { template: { metadata: { annotations: { [NAT]: text } } } } })
const withStatus = (text: string) => bridgedVmi('scada', { metadata: { annotations: { [NAT_STATUS]: text } } })
const entry = { interface: 'lan', clients: ['10.1.0.0/24'], snatTo: '192.0.2.1' }

describe('the setting', () => {
  it('is written as it is read', () => {
    const entries = readEntries(withSetting(natSetting))
    expect(entries).toEqual([{ interface: 'lan', clients: ['10.1.0.0/24', '10.2.0.0/24'], guestIP: 'auto', snatTo: '192.0.2.1', gatewayMAC: 'auto' }])
    expect(writeEntries(entries)).toBe(natSetting)
    expect(writeEntries([{ ...entry, enabled: false }])).toMatch(/enabled: false\n$/)
    expect(writeEntries([{ ...entry, enabled: true }])).not.toMatch(/enabled/)
  })

  it('is taken away when there is nothing to set', () => {
    expect(writeEntries([])).toBeNull()
  })

  it('is nothing when it is absent or unreadable', () => {
    for (const vm of [null, undefined, bridgedVm('scada'), withSetting('{ broken'), withSetting('lan: yes')]) expect(readEntries(vm)).toEqual([])
  })

  it('keeps what can be read of one written by hand', () => {
    expect(readEntries(withSetting('- null\n- lan\n- [lan]\n- clients: []\n- interface: lan\n  clients: 10.1.0.0/24 10.2.0.0/24\n- interface: plant\n- interface: field\n  clients: [10.3.0.0/16, 7]\n')).map((e) => [e.interface, e.clients])).toEqual([['lan', ['10.1.0.0/24', '10.2.0.0/24']], ['plant', []], ['field', ['10.3.0.0/16']]])
  })

})

describe('the report of the node agent', () => {
  it('is read as it is written', () => {
    expect(readStatus(withStatus(natStatus([applied()])))).toMatchObject({ state: 'Applied', node: 'heron', interfaces: [{ interface: 'lan', packets: 12 }] })
  })

  it('is nothing when it is absent or unreadable', () => {
    for (const vmi of [null, undefined, bridgedVmi('scada'), withStatus('{ broken')]) expect(readStatus(vmi)).toBeNull()
  })

  it('may be something else entirely', () => {
    expect(readStatus(withStatus('"yes"'))).toBeNull()
    expect(readStatus(withStatus('{"state":"Pending"}'))).toEqual({ state: 'Pending', interfaces: [] })
    expect(readStatus(withStatus('{"state":"Pending","interfaces":[null,{"interface":"lan"}]}'))!.interfaces).toEqual([{ interface: 'lan' }])
  })

})

describe('what someone typed', () => {
  it('is one range or several', () => {
    expect(splitRanges(' 10.1.0.0/24, 10.2.0.0/24\n10.3.0.0/24;10.4.0.1 ')).toEqual(['10.1.0.0/24', '10.2.0.0/24', '10.3.0.0/24', '10.4.0.1'])
    expect(splitRanges(' ')).toEqual([])
  })

  it('is IPv4, for an address and for a range', () => {
    expect(['192.0.2.1', ' 0.0.0.0 '].every(isIpv4)).toBe(true)
    expect(['192.0.2', '192.0.2.256', '2001:db8::1', 'lan', ''].some(isIpv4)).toBe(false)
    expect(['10.0.0.0/0', '10.0.0.0/8', '10.0.0.1/32', '10.0.0.1'].every(isCidr)).toBe(true)
    expect(['10.0.0.0/33', '10.0.0.0/', '10.0.0.0/8/8', '10.0.0.0/x', '2001:db8::/32', '/8'].some(isCidr)).toBe(false)
  })

  it('has no leading zeros, which the node agent refuses', () => {
    expect(isIpv4('10.0.0.01')).toBe(false)
    expect(isCidr('10.01.0.0/24')).toBe(false)
  })

  it('is a hardware address', () => {
    expect(isMac('02:00:00:00:00:FE')).toBe(true)
    expect(['02-00-00-00-00-fe', '02:00:00:00:00', '02:00:00:00:00:fg'].some(isMac)).toBe(false)
  })

  it('is told what is wrong with it', () => {
    expect(problems(entry)).toEqual([])
    expect(problems({ ...entry, guestIP: 'auto', gatewayMAC: 'auto' })).toEqual([])
    expect(problems({ ...entry, guestIP: '192.0.2.120', gatewayMAC: '02:00:00:00:00:fe' })).toEqual([])
    expect(problems({ interface: 'lan', clients: [], snatTo: '', guestIP: 'guest', gatewayMAC: 'router' })).toEqual([
      'Add at least one client range', 'Translate to must be an IPv4 address on the LAN', 'Guest address must be an IPv4 address', 'Gateway MAC must look like aa:bb:cc:dd:ee:ff',
    ])
    expect(problems({ ...entry, clients: ['10.1.0.0/40'] })).toEqual(['10.1.0.0/40 is not an IPv4 range'])
  })
})

describe('presets', () => {
  beforeEach(() => localStorage.clear())
  const KEY = 'kve.offsubnet.presets'

  it('are kept in this browser', () => {
    expect(loadPresets()).toEqual([])
    savePresets([{ name: 'VPN', clients: ['10.1.0.0/24'] }])
    expect(loadPresets()).toEqual([{ name: 'VPN', clients: ['10.1.0.0/24'] }])
  })

  it('are none when they cannot be read, and are not missed when they cannot be kept', () => {
    for (const text of ['{ broken', '{}']) {
      localStorage.setItem(KEY, text)
      expect(loadPresets()).toEqual([])
    }
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    expect(() => savePresets([])).not.toThrow()
    full.mockRestore()
  })

  it('are only those that have a name and ranges', () => {
    localStorage.setItem(KEY, '[null, "VPN", {"clients":[]}, {"name":"VPN"}, {"name":"Office","clients":["10.9.0.0/16",1]}]')
    expect(loadPresets()).toEqual([{ name: 'VPN', clients: [] }, { name: 'Office', clients: ['10.9.0.0/16'] }])
  })

})
