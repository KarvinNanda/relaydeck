import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, DRAFT_ERROR, NOT_RUNNING_ERROR } from '../api'
import { themeOf } from '../office/draw/furniture'
import { store } from '../stores/state'
import type { AgentStatus, FolderState } from '../types'
import StopAgents from './StopAgents.vue'

vi.mock('../api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../api')>()
  return { ...real, api: vi.fn() }
})
const apiMock = vi.mocked(api)

function folder(name: string, status: AgentStatus): FolderState {
  return {
    name, status, path: `/x/${name}`, permission_mode: 'auto', session_id: `s-${name}`, on_default_login: false, pending: 0, awaiting_approval: 0,
  }
}
const folderNamed = (name: string) => store.state.data!.workspaces[0].folders.find((f) => f.name === name)!

let w: VueWrapper
let opener: HTMLButtonElement
function open(): void {
  w = mount(StopAgents, { props: { ws: 'one', theme: themeOf(0), at: { x: 10, y: 20 }, opener, words: {} }, attachTo: document.body })
}
const boxes = () => w.findAll<HTMLInputElement>('.rows input')
const all = () => w.find<HTMLInputElement>('.all input')
const go = () => w.find<HTMLButtonElement>('.go')
const names = () => w.findAll('.rows .nm').map((x) => x.text())
const picked = () => names().filter((_, i) => boxes()[i].element.checked)
const sent = () => apiMock.mock.calls.map(([method, path]) => `${method} ${path}`)
async function pick(...list: string[]): Promise<void> {
  for (const n of list) await boxes()[names().indexOf(n)].setValue(true)
}
// Somebody who reads the question first. now is the clock of the page.
let now = 0
async function stop(): Promise<void> {
  now += 1000
  await go().trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  apiMock.mockReset()
  apiMock.mockResolvedValue(undefined)
  opener = document.createElement('button')
  document.body.append(opener)
  store.state.connection = 'connected'
  store.state.data = {
    platform: 'darwin',
    account: { cswap: false, known: false, default: '' },
    links: [],
    workspaces: [{ name: 'one', folders: [folder('api', 'busy'), folder('web', 'idle'), folder('docs', 'idle'), folder('old', 'stopped')] }],
  }
})
afterEach(() => {
  w.unmount()
  store.state.data = null
  document.body.innerHTML = ''
})

describe('the list', () => {
  it('shows the agents that run, says how many do not, and picks nobody', () => {
    open()
    expect(names()).toEqual(['api', 'web', 'docs'])
    expect(w.text()).toContain('1 already stopped')
    expect(picked()).toEqual([])
    expect(go().text()).toBe('Stop agents')
    expect(go().element.disabled).toBe(true)
    expect(document.activeElement).toBe(all().element)
  })

  it('Select all picks everybody, one can be taken out again, and the next click picks all', async () => {
    open()
    await all().setValue(true)
    expect(picked()).toEqual(['api', 'web', 'docs'])
    expect(go().text()).toBe('Stop 3 agents')
    await boxes()[1].setValue(false)
    expect(all().element.indeterminate).toBe(true)
    expect(w.find('.all').text()).toContain('2 of 3')
    await all().trigger('change')
    expect(picked()).toEqual(['api', 'web', 'docs'])
    await all().trigger('change')
    expect(picked()).toEqual([])
  })

  it('says what a working agent loses, only when it is picked', async () => {
    open()
    const text = 'Its current turn will be cut off.'
    await pick('web')
    expect(w.text()).not.toContain(text)
    await pick('api')
    expect(w.text()).toContain(text)
  })

  it('follows the agents while it is open', async () => {
    open()
    await pick('web', 'docs')
    folderNamed('web').status = 'stopped'
    await flushPromises()
    expect(names()).toEqual(['api', 'docs'])
    expect(go().text()).toBe('Stop 1 agent')
    folderNamed('web').status = 'idle' // started again by somebody else
    await flushPromises()
    expect(picked()).toEqual(['docs'])
  })
})

describe('stopping', () => {
  it('sends one normal stop per agent, tells how many and closes', async () => {
    open()
    await pick('api', 'web')
    await stop()
    expect(sent()).toEqual(['POST /api/agents/one/api/stop', 'POST /api/agents/one/web/stop'])
    expect(w.emitted('stopped')).toEqual([[2]])
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('an agent that had already stopped is fine, but was not stopped here', async () => {
    apiMock.mockImplementation(async (_m, path) => {
      if (path.includes('web')) throw new ApiError(409, NOT_RUNNING_ERROR)
    })
    open()
    await pick('api', 'web')
    await stop()
    expect(w.emitted('stopped')).toEqual([[1]])
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('another error stays with its agent', async () => {
    apiMock.mockImplementation(async (_m, path) => {
      if (path.includes('web')) throw new ApiError(500, 'boom')
    })
    open()
    await pick('api', 'web')
    await stop()
    expect(w.emitted('close')).toBeUndefined()
    expect(picked()).toEqual(['web'])
    expect(w.findAll('.rows .row')[1].text()).toContain('boom')
  })

  it('is locked while the requests run', async () => {
    let done = () => {}
    apiMock.mockImplementation(() => new Promise((r) => (done = () => r(undefined))))
    open()
    await pick('web')
    await stop()
    expect(go().text()).toBe('Stopping...')
    expect(w.findAll<HTMLInputElement>('input, button').every((x) => x.element.disabled)).toBe(true)
    await w.trigger('keydown', { key: 'Escape' })
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(w.emitted('close')).toBeUndefined()
    done()
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(1)
  })
})

describe('an unsent draft', () => {
  const drafts = new Set<string>()
  beforeEach(() => {
    drafts.clear()
    drafts.add('web')
    apiMock.mockImplementation(async (_m, path) => {
      const name = path.split('/')[4]
      if (drafts.has(name) && !path.includes('force')) throw new ApiError(409, DRAFT_ERROR)
    })
  })
  const forced = () => sent().filter((x) => x.includes('force'))

  it('is kept until the user says so, and only that agent is forced', async () => {
    open()
    await pick('api', 'web')
    await stop()
    expect(forced()).toEqual([])
    expect(w.emitted('stopped')).toEqual([[1]])
    expect(w.emitted('close')).toBeUndefined()
    expect(picked()).toEqual(['web'])
    expect(w.find('.ask').text()).toBe('web has an unsent draft. Stop anyway discards it.')
    expect(go().text()).toBe('Stop anyway')
    await pick('docs')
    await stop()
    expect(forced()).toEqual(['POST /api/agents/one/web/stop?force=true'])
    expect(sent()).toContain('POST /api/agents/one/docs/stop')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('a double click does not answer a question nobody has read', async () => {
    open()
    await pick('web')
    await stop()
    expect(go().text()).toBe('Stop anyway')
    now += 200
    await go().trigger('click')
    await flushPromises()
    expect(sent()).toEqual(['POST /api/agents/one/web/stop'])
    expect(go().text()).toBe('Stop anyway')
  })

  it('the keyboard is not on Stop anyway, so a held Enter does not press it', async () => {
    open()
    await pick('web')
    go().element.focus()
    await stop()
    expect(document.activeElement).toBe(w.find('[role="dialog"]').element)
  })

  it('names every agent that has one', async () => {
    drafts.add('docs')
    open()
    await pick('web', 'docs')
    await stop()
    expect(w.find('.ask').text()).toBe('web, docs have unsent drafts. Stop anyway discards them.')
  })

  it('a new agent in the same session is not the one the user was asked about', async () => {
    open()
    await pick('web')
    await stop()
    for (const s of ['stopped', 'starting', 'idle'] as const) folderNamed('web').status = s // all before the next render
    await flushPromises()
    expect(w.find('.ask').exists()).toBe(false)
    expect(picked()).toEqual([])
    await pick('web')
    await stop()
    expect(forced()).toEqual([])
  })

  it('an agent that starts to work would lose more than a draft, so it is asked again', async () => {
    open()
    await pick('web')
    await stop()
    folderNamed('web').status = 'busy'
    await flushPromises()
    expect(w.find('.ask').exists()).toBe(false)
    expect(picked()).toEqual(['web'])
    expect(w.text()).toContain('Its current turn will be cut off.')
    await stop()
    expect(forced()).toEqual([])
  })

  it('a lost connection may hide a restart, so it is asked again', async () => {
    open()
    await pick('web')
    await stop()
    store.state.connection = 'disconnected'
    store.state.connection = 'connected'
    await flushPromises()
    await stop()
    expect(forced()).toEqual([])
  })

  it('an answer about an agent that changed meanwhile gives no right to force', async () => {
    let refuse = () => {}
    apiMock.mockImplementationOnce(() => new Promise((_, no) => (refuse = () => no(new ApiError(409, DRAFT_ERROR)))))
    open()
    await pick('web')
    await stop()
    folderNamed('web').status = 'busy'
    folderNamed('web').status = 'idle'
    refuse()
    await flushPromises()
    expect(go().text()).toBe('Stop 1 agent')
  })

  it('taking the agent out of the list and back in asks again', async () => {
    open()
    await pick('web')
    await stop()
    await boxes()[1].setValue(false)
    await pick('web')
    await stop()
    expect(forced()).toEqual([])
  })
})

describe('the keyboard', () => {
  it('stays in the list when the row it was on disappears', async () => {
    open()
    boxes()[1].element.focus()
    folderNamed('web').status = 'stopped'
    await flushPromises()
    expect(document.activeElement).toBe(w.find('[role="dialog"]').element)
  })
})

describe('leaving', () => {
  it.each([
    ['Esc', () => w.find('[role="dialog"]').trigger('keydown', { key: 'Escape' })],
    ['Cancel', () => w.find('.cancel').trigger('click')],
    ['a click outside', () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))],
  ])('%s closes and stops nobody', async (_name, leave) => {
    open()
    await pick('web')
    await leave()
    expect(w.emitted('close')).toHaveLength(1)
    expect(sent()).toEqual([])
  })

  it('a click inside or on its own button does not count as outside', () => {
    open()
    w.find('[role="dialog"]').element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    opener.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(w.emitted('close')).toBeUndefined()
  })
})

it('the error texts are the ones of the daemon', () => {
  const go = readFileSync(join(dirname(expect.getState().testPath ?? ''), '../../../internal/daemon/daemon.go'), 'utf8')
  expect(go).toContain(`errors.New("${DRAFT_ERROR}")`)
  expect(go).toContain(`errors.New("${NOT_RUNNING_ERROR}")`)
})
