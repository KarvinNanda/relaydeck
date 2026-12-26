import { afterEach, describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import type { AgentStatus, State } from '../types'
import { createDone, doneStore, startDone } from './done'
import { folderKey } from './keys'

function state(folders: Record<string, AgentStatus>): State {
  return {
    platform: 'darwin',
    account: { cswap: false, known: false, default: '' },
    links: [],
    workspaces: [
      {
        name: 'one',
        folders: Object.entries(folders).map(([name, status]) => ({
          name, status, path: `/x/${name}`, permission_mode: 'auto', on_default_login: false, pending: 0, awaiting_approval: 0,
        })),
      },
    ],
  }
}

const api = folderKey('one', 'api')

function after(list: AgentStatus[], seen: (i: number) => boolean = () => false): boolean {
  const d = createDone()
  let out = new Set<string>()
  list.forEach((s, i) => (out = d.update(state({ api: s }), () => seen(i))))
  return out.has(api)
}

describe('the done rule', () => {
  it.each<[AgentStatus[], boolean]>([
    [['idle'], false],
    [['busy', 'idle'], true],
    [['attention', 'idle'], true],
    [['busy', 'attention', 'busy', 'idle'], true],
    [['busy', 'starting', 'idle'], true], // /clear
    [['starting', 'idle'], false], // a new session
    [['busy', 'stopped', 'starting', 'idle'], false],
    [['busy', 'idle', 'idle'], true],
    [['busy', 'idle', 'busy'], false],
    [['busy', 'idle', 'starting'], false],
    [['busy', 'idle', 'stopped'], false],
    [['busy', 'idle', 'starting', 'idle'], false],
  ])('%j: %s', (list, want) => {
    expect(after(list)).toBe(want)
  })

  it('is not set while the user sees the terminal, and is not set later either', () => {
    expect(after(['busy', 'idle'], (i) => i === 1)).toBe(false)
    expect(after(['busy', 'idle', 'idle'], (i) => i === 1)).toBe(false)
  })

  it('goes away for good once the user has seen the terminal', () => {
    expect(after(['busy', 'idle', 'idle', 'idle'], (i) => i === 2)).toBe(false)
  })

  it('forgets a removed folder', () => {
    const d = createDone()
    d.update(state({ api: 'busy' }), () => false)
    d.update(state({}), () => false)
    expect(d.update(state({ api: 'idle' }), () => false).size).toBe(0)
  })
})

describe('the done store', () => {
  let stop = () => {}
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  function hide(v: boolean): void {
    doc.visibilityState = v ? 'hidden' : 'visible'
    doc.dispatchEvent(new Event('visibilitychange'))
  }
  function start(first: AgentStatus) {
    const src = reactive({ state: { data: state({ api: first }) as State | null } })
    stop = startDone(src, doc as unknown as Document)
    return (s: AgentStatus) => (src.state.data!.workspaces[0].folders[0].status = s)
  }
  afterEach(() => {
    stop()
    doneStore.show('panels', [])
    doneStore.show('office', [])
    doc.visibilityState = 'visible'
  })

  it('sees busy and idle that arrive in the same tick', () => {
    const set = start('idle')
    set('busy')
    set('idle')
    expect(doneStore.has('one', 'api')).toBe(true)
  })

  it.each(['panels', 'office'] as const)('a terminal on screen in %s counts, but not on a hidden page', (view) => {
    const set = start('busy')
    doneStore.show(view, [api])
    set('idle')
    expect(doneStore.has('one', 'api')).toBe(false)
    set('busy')
    hide(true)
    set('idle')
    expect(doneStore.has('one', 'api')).toBe(true)
    hide(false)
    expect(doneStore.has('one', 'api')).toBe(false)
  })

  it('opening the terminal clears it', () => {
    const set = start('busy')
    set('idle')
    expect(doneStore.has('one', 'api')).toBe(true)
    doneStore.show('office', [api])
    expect(doneStore.has('one', 'api')).toBe(false)
  })
})
