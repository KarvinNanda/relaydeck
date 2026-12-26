import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../api'
import { store } from '../stores/state'
import type { State, WorkspaceLink } from '../types'
import WorkspaceLinks from './WorkspaceLinks.vue'

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), api: vi.fn() }))
const apiMock = vi.mocked(api)

// A small daemon: it keeps the links and answers GET /api/state from them.
let links: WorkspaceLink[]
let names: string[]
let fail: ApiError | null
const snapshot = (): State => ({
  platform: 'darwin',
  account: { cswap: false, known: false, default: '' },
  workspaces: names.map((name) => ({ name, folders: [] })),
  links: links.map((l) => ({ ...l })),
})

let w: VueWrapper
let opener: HTMLButtonElement
async function open(l: WorkspaceLink[] = [], n = ['blog', 'shop', 'tools']) {
  links = l
  names = n
  store.state.data = snapshot()
  opener = document.body.appendChild(document.createElement('button'))
  opener.focus()
  w = mount(WorkspaceLinks, { attachTo: document.body })
  await flushPromises()
}

beforeEach(() => {
  fail = null
  apiMock.mockReset()
  apiMock.mockImplementation(async (method: string, path: string, body?: unknown) => {
    if (method === 'GET') return snapshot()
    if (fail) throw fail
    const [, a, b] = path.match(/^\/api\/links\/([^/]+)\/([^/]+)$/)!
    links = links.filter((l) => !(l.a === a && l.b === b))
    if (method === 'PUT') links.push({ a, b, ask: (body as { ask: boolean }).ask })
    return undefined
  })
})
afterEach(() => {
  if (w.exists()) w.unmount()
  store.state.data = null
  document.body.innerHTML = ''
})

const writes = () => apiMock.mock.calls.filter(([m]) => m !== 'GET')
const rows = () => w.findAll('li')
const button = (text: string) => w.findAll('button').find((b) => b.text() === text)!
const chosen = () => w.findAll('select').map((s) => (s.element as HTMLSelectElement).value)
const click = async (text: string) => {
  await button(text).trigger('click')
  await flushPromises()
}

describe('WorkspaceLinks', () => {
  it('shows every link and which way it is set', async () => {
    await open([{ a: 'blog', b: 'shop', ask: true }, { a: 'shop', b: 'tools', ask: false }])
    expect(rows().map((r) => r.find('.who').text())).toEqual(['blog and shop', 'shop and tools'])
    expect(rows().map((r) => r.findAll('.seg button').map((b) => b.attributes('aria-pressed')))).toEqual([['true', 'false'], ['false', 'true']])
  })

  it('a new link always asks, and the next free pair is offered after it', async () => {
    await open()
    expect(w.text()).toContain('No links yet.')
    expect(chosen()).toEqual(['blog', 'shop'])
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(writes()).toEqual([['PUT', '/api/links/blog/shop', { ask: true }]])
    expect(rows()).toHaveLength(1)
    expect(chosen()).toEqual(['blog', 'tools'])
  })

  it('links the pair the user picks', async () => {
    await open()
    await w.findAll('select')[0].setValue('tools')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(writes()).toEqual([['PUT', '/api/links/tools/shop', { ask: true }]])
    expect(chosen()).toEqual(['blog', 'shop']) // the next free pair again
  })

  it('gives the focus back to the button that was used, or to Close', async () => {
    await open([], ['blog', 'shop'])
    // jsdom keeps the focus on a disabled button, a browser does not
    apiMock.mockImplementationOnce(async () => {
      ;(document.activeElement as HTMLElement).blur()
      throw new ApiError(500, 'could not save')
    })
    const link = button('Link, ask me').element as HTMLElement
    link.focus()
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(document.activeElement).toBe(link)
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(button('Link, ask me').attributes('disabled')).toBeDefined() // no free pair is left
    expect(document.activeElement).toBe(w.find('.close').element)
  })

  it('cannot link a workspace to itself or a pair twice, in either order', async () => {
    await open([{ a: 'blog', b: 'shop', ask: true }])
    const [first, second] = w.findAll('select')
    await first.setValue('shop')
    await second.setValue('shop')
    expect(w.find('.hint').text()).toBe('Choose two different workspaces.')
    expect(button('Link, ask me').attributes('disabled')).toBeDefined()
    await second.setValue('blog')
    expect(w.find('.hint').text()).toBe('These two are already linked.')
    expect(button('Link, ask me').attributes('disabled')).toBeDefined()
  })

  it('Allow needs a second click, and Cancel changes nothing', async () => {
    await open([{ a: 'blog', b: 'shop', ask: true }])
    await click('Allow')
    expect(writes()).toEqual([])
    expect(w.find('.sure').text()).toContain('without asking you')
    await click('Cancel')
    expect(w.find('.sure').exists()).toBe(false)
    expect(writes()).toEqual([])
    await click('Allow')
    await click('Allow without asking')
    expect(writes()).toEqual([['PUT', '/api/links/blog/shop', { ask: false }]])
    expect(w.find('.sure').exists()).toBe(false)
    expect(button('Allow').attributes('aria-pressed')).toBe('true')
  })

  it('going back to Ask me works with one click', async () => {
    await open([{ a: 'blog', b: 'shop', ask: false }])
    await click('Ask me')
    expect(writes()).toEqual([['PUT', '/api/links/blog/shop', { ask: true }]])
  })

  it('Remove closes the pair and keeps the focus in the dialog', async () => {
    await open([{ a: 'blog', b: 'shop', ask: false }])
    ;(button('Remove').element as HTMLElement).focus()
    await click('Remove')
    expect(writes()).toEqual([['DELETE', '/api/links/blog/shop', undefined]])
    expect(rows()).toHaveLength(0)
    expect(w.element.contains(document.activeElement)).toBe(true)
  })

  it('shows the error of the daemon and keeps the old setting', async () => {
    await open([{ a: 'blog', b: 'shop', ask: true }])
    fail = new ApiError(404, 'workspace not found')
    await click('Allow')
    await click('Allow without asking')
    expect(w.find('[role="alert"]').text()).toBe('workspace not found')
    expect(button('Ask me').attributes('aria-pressed')).toBe('true')
  })

  it('needs two workspaces', async () => {
    await open([], ['shop'])
    expect(w.find('form').exists()).toBe(false)
    expect(w.text()).toContain('Add a second workspace first.')
  })

  it('takes the focus, closes with Escape and gives the focus back', async () => {
    await open()
    expect(document.activeElement).toBe(w.find('.close').element)
    await w.find('[role="dialog"]').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
    expect(document.activeElement).toBe(opener)
  })
})
