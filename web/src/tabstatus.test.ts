import { describe, expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import { createTabTracker, faviconHref, startTabStatus, tabSourceOf, tabTitle } from './tabstatus'
import type { AgentStatus, FolderState, State } from './types'

function folder(name: string, status: AgentStatus): FolderState {
  return { name, path: `/p/${name}`, permission_mode: 'auto', status, on_default_login: true, pending: 0, awaiting_approval: 0 }
}

// state builds a State from { workspace: { folder: status } }.
function state(spec: Record<string, Record<string, AgentStatus>>): State {
  return {
    platform: 'darwin',
    account: { cswap: false, known: false, default: '' },
    links: [],
    workspaces: Object.entries(spec).map(([name, folders]) => ({
      name,
      folders: Object.entries(folders).map(([f, s]) => folder(f, s)),
    })),
  }
}

describe('tabTitle', () => {
  it('is just the name when nothing runs', () => {
    expect(tabTitle({ needs: 0, done: 0, busy: 0 })).toBe('relaydeck')
  })
  it('leaves out the parts that are zero', () => {
    expect(tabTitle({ needs: 0, done: 0, busy: 3 })).toBe('3 busy · relaydeck')
    expect(tabTitle({ needs: 0, done: 1, busy: 0 })).toBe('1 done · relaydeck')
    expect(tabTitle({ needs: 2, done: 0, busy: 0 })).toBe('2 needs you · relaydeck')
  })
  it('puts what needs the user first: needs you, done, busy', () => {
    expect(tabTitle({ needs: 1, done: 2, busy: 3 })).toBe('1 needs you · 2 done · 3 busy · relaydeck')
  })
  it('says so when the daemon is not connected', () => {
    expect(tabTitle('disconnected')).toBe('disconnected · relaydeck')
  })
})

describe('faviconHref', () => {
  it('is the plain icon file without anything to look at', () => {
    expect(faviconHref({ needs: 0, done: 0, busy: 0 })).toBe('/favicon.svg')
    expect(faviconHref({ needs: 0, done: 0, busy: 4 })).toBe('/favicon.svg')
    expect(faviconHref('disconnected')).toBe('/favicon.svg')
  })
  it('has an amber dot when an agent needs the user, even with done ones', () => {
    const href = decodeURIComponent(faviconHref({ needs: 1, done: 2, busy: 0 }))
    expect(href.startsWith('data:image/svg+xml,')).toBe(true)
    expect(href).toContain('#FBBF24')
    expect(href).not.toContain('<circle cx="18" cy="18" r="3.8" fill="#22C55E"')
  })
  it('has a green dot when agents are only done', () => {
    const href = decodeURIComponent(faviconHref({ needs: 0, done: 1, busy: 2 }))
    expect(href).toContain('<circle cx="18" cy="18" r="3.8" fill="#22C55E"')
    expect(href).not.toContain('#FBBF24')
  })
})

describe('createTabTracker', () => {
  it('counts busy and needs you over every workspace', () => {
    const t = createTabTracker()
    const c = t.update(state({ a: { x: 'busy', y: 'attention', z: 'idle' }, b: { x: 'busy', w: 'starting', v: 'stopped' } }), false)
    expect(c).toEqual({ needs: 1, done: 0, busy: 2 })
  })
  it('does not mark done while the page is visible', () => {
    const t = createTabTracker()
    t.update(state({ a: { x: 'busy' } }), false)
    expect(t.update(state({ a: { x: 'idle' } }), false).done).toBe(0)
  })
  it('marks done when a busy agent goes idle while hidden', () => {
    const t = createTabTracker()
    t.update(state({ a: { x: 'busy' } }), true)
    expect(t.update(state({ a: { x: 'idle' } }), true)).toEqual({ needs: 0, done: 1, busy: 0 })
  })
  it('marks done when the agent passes through starting on its way to idle', () => {
    const t = createTabTracker()
    t.update(state({ a: { x: 'busy' } }), true)
    t.update(state({ a: { x: 'starting' } }), true)
    expect(t.update(state({ a: { x: 'idle' } }), true).done).toBe(1)
  })
  it('marks done for an agent that was already busy when the page was hidden', () => {
    const t = createTabTracker()
    const s = state({ a: { x: 'busy' } })
    t.update(s, false)
    t.update(s, true) // the page goes to the background
    expect(t.update(state({ a: { x: 'idle' } }), true).done).toBe(1)
  })
  it('clears done when the page is visible again', () => {
    const t = createTabTracker()
    t.update(state({ a: { x: 'busy' } }), true)
    const idle = state({ a: { x: 'idle' } })
    t.update(idle, true)
    expect(t.update(idle, false).done).toBe(0)
    expect(t.update(idle, true).done).toBe(0)
  })
  it('drops a done agent whose folder was removed', () => {
    const t = createTabTracker()
    t.update(state({ a: { x: 'busy', y: 'idle' } }), true)
    t.update(state({ a: { x: 'idle', y: 'idle' } }), true)
    expect(t.update(state({ a: { y: 'idle' } }), true).done).toBe(0)
  })
  it('counts a done agent that now needs the user once, as needs you', () => {
    const t = createTabTracker()
    t.update(state({ a: { x: 'busy' } }), true)
    t.update(state({ a: { x: 'idle' } }), true)
    expect(t.update(state({ a: { x: 'attention' } }), true)).toEqual({ needs: 1, done: 0, busy: 0 })
  })
  it('never counts a stopped agent as done', () => {
    const t = createTabTracker()
    t.update(state({ a: { x: 'busy' } }), true)
    expect(t.update(state({ a: { x: 'stopped' } }), true).done).toBe(0)
  })
  it('forgets a stopped agent, so a restart that ends idle is not done', () => {
    const t = createTabTracker()
    t.update(state({ a: { x: 'busy' } }), true)
    t.update(state({ a: { x: 'stopped' } }), true)
    t.update(state({ a: { x: 'starting' } }), true)
    expect(t.update(state({ a: { x: 'idle' } }), true).done).toBe(0)
  })
  it('forgets a removed folder, so the same name added again is not done', () => {
    const t = createTabTracker()
    t.update(state({ a: { x: 'busy' } }), true)
    t.update(state({ a: {} }), true)
    expect(t.update(state({ a: { x: 'idle' } }), true).done).toBe(0)
  })
  it('keeps the same folder name in two workspaces apart', () => {
    const t = createTabTracker()
    t.update(state({ a: { x: 'busy' }, b: { x: 'idle' } }), true)
    expect(t.update(state({ a: { x: 'idle' }, b: { x: 'idle' } }), true).done).toBe(1)
  })
})

describe('startTabStatus', () => {
  // A source like the store: plain getters over reactive state.
  function setup(initial: State | null, connected = true) {
    const src = reactive({ data: initial as State | null, connected })
    let visibility: DocumentVisibilityState = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
    document.head.innerHTML = '<link rel="icon" type="image/svg+xml" href="/favicon.svg">'
    document.title = 'relaydeck'
    const stop = startTabStatus({ data: () => src.data, connected: () => src.connected })
    const setVisibility = (v: DocumentVisibilityState) => {
      visibility = v
      document.dispatchEvent(new Event('visibilitychange'))
    }
    const icon = () => document.head.querySelector<HTMLLinkElement>('link[rel="icon"]')!.getAttribute('href')
    return { src, stop, setVisibility, icon }
  }

  it('sets the title and the icon from the state and follows changes', async () => {
    const { src, stop, icon } = setup(state({ a: { x: 'busy', y: 'busy' } }))
    expect(document.title).toBe('2 busy · relaydeck')
    expect(icon()).toBe('/favicon.svg')
    src.data = state({ a: { x: 'busy', y: 'attention' } })
    await nextTick()
    expect(document.title).toBe('1 needs you · 1 busy · relaydeck')
    expect(icon()).toContain('data:image/svg+xml,')
    stop()
  })

  it('marks an agent done when it finishes while the page is hidden, and clears it on return', async () => {
    const { src, stop, setVisibility, icon } = setup(state({ a: { x: 'busy' } }))
    setVisibility('hidden')
    src.data = state({ a: { x: 'idle' } })
    await nextTick()
    expect(document.title).toBe('1 done · relaydeck')
    expect(decodeURIComponent(icon()!)).toContain('#22C55E')
    setVisibility('visible')
    expect(document.title).toBe('relaydeck')
    expect(icon()).toBe('/favicon.svg')
    stop()
  })

  it('says disconnected while the daemon is not connected', async () => {
    const { src, stop } = setup(state({ a: { x: 'busy' } }))
    src.connected = false
    await nextTick()
    expect(document.title).toBe('disconnected · relaydeck')
    stop()
  })

  it('still follows visibility while disconnected, so done is not shown again after a reconnect', async () => {
    const { src, stop, setVisibility } = setup(state({ a: { x: 'busy' } }))
    setVisibility('hidden')
    src.data = state({ a: { x: 'idle' } })
    await nextTick()
    expect(document.title).toBe('1 done · relaydeck')
    src.connected = false
    await nextTick()
    setVisibility('visible') // the user looks at the tab while it is disconnected
    setVisibility('hidden')
    src.connected = true
    await nextTick()
    expect(document.title).toBe('relaydeck')
    stop()
  })

  it('keeps the plain name before the first state arrives', () => {
    const { stop } = setup(null, false)
    expect(document.title).toBe('relaydeck')
    stop()
  })

  it('stops following the page after stop', async () => {
    const { src, stop, setVisibility } = setup(state({ a: { x: 'busy' } }))
    stop()
    setVisibility('hidden')
    src.data = state({ a: { x: 'idle' } })
    await nextTick()
    expect(document.title).toBe('1 busy · relaydeck')
  })
})

describe('tabSourceOf', () => {
  it('reads a refused token as not connected, so the title does not keep old counts', () => {
    const s = reactive({ connection: 'connected' as const, unauthorized: false, data: null })
    const src = tabSourceOf({ state: s })
    expect(src.connected()).toBe(true)
    s.unauthorized = true
    expect(src.connected()).toBe(false)
  })
})

