import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { strictContext } from '../office/draw/strict-context'
import { createWorld } from '../office/world'
import { doneStore } from '../stores/done'
import { folderKey } from '../stores/keys'
import { panelStore } from '../stores/panels'
import { prefs } from '../stores/prefs'
import { store } from '../stores/state'
import type { DaemonEvent, FolderState, Message, State } from '../types'
import OfficeView from './OfficeView.vue'

vi.mock('../office/world', { spy: true })

// Like the real panel: its buttons are disabled while a request runs.
const acting = ref(false)
// The real terminal needs a socket. The stub keeps what the chat looks for.
const TerminalStub = defineComponent({
  name: 'TerminalPanel',
  props: ['ws', 'folder', 'showMaximize', 'focused'],
  emits: ['close', 'focus'],
  setup(props, { emit, slots, expose }) {
    expose({ focus: () => emit('focus') })
    const stopped = () =>
      store.state.data?.workspaces.find((w) => w.name === props.ws)?.folders.find((f) => f.name === props.folder)
        ?.status === 'stopped'
    return () =>
      h('div', { class: 'pane', onPointerdown: () => emit('focus') }, [
        slots.where?.(),
        h('button', { class: 'stop', disabled: stopped() }),
        h('button', { class: 'x', onClick: () => emit('close') }),
        stopped()
          ? h('div', { class: 'stopped' }, [h('button', { class: 'btn btn-primary resume', disabled: acting.value })])
          : h('textarea', { class: 'term' }),
      ])
  },
})

function folder(name: string, status: FolderState['status'], x: Partial<FolderState> = {}): FolderState {
  return {
    name, status, path: `/x/${name}`, permission_mode: 'auto', on_default_login: false, pending: 0, awaiting_approval: 0, ...x,
  }
}
function office(...rooms: [string, FolderState[]][]): State {
  return {
    platform: 'darwin',
    account: { cswap: false, known: false, default: '' },
    links: [],
    workspaces: rooms.map(([name, folders]) => ({ name, folders })),
  }
}

let size = { w: 1280, h: 760 }
let resize: () => void = () => {}
let frames: FrameRequestCallback[] = []
let clock = 0
let emitEvent: (e: DaemonEvent) => void = () => {}
let w: VueWrapper | null = null
let refresh: ReturnType<typeof vi.spyOn>

// run lets the animation go on for some seconds.
async function run(seconds: number): Promise<number> {
  let n = 0
  for (const end = clock + seconds * 1000; clock < end; ) {
    clock += 1000 / 60
    const due = frames
    frames = []
    due.forEach((f) => f(clock))
    n += due.length
  }
  await nextTick()
  return n
}

beforeEach(() => {
  size = { w: 1280, h: 760 }
  frames = []
  clock = 0
  localStorage.clear()
  Object.assign(prefs, { view: 'office', chatSize: 'popup', termFont: 12 })
  document.body.innerHTML = '<div id="layout-slot"></div>'
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    // the stage next to a Side chat is smaller
    return size.w - (parseFloat(this.style.right) || 0)
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => size.h)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => strictContext()) as never)
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f))
  vi.stubGlobal('cancelAnimationFrame', () => (frames = []))
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: () => void) {
      resize = cb
    }
    observe() {}
    disconnect() {}
  })
  vi.spyOn(store, 'onEvent').mockImplementation((fn) => {
    emitEvent = fn
    return () => (emitEvent = () => {})
  })
  refresh = vi.spyOn(store, 'refresh').mockResolvedValue()
  store.state.connection = 'connected'
  store.ui.workspace = null
  store.ui.messagesOpen = false
})
afterEach(() => {
  w?.unmount()
  w = null
  store.state.data = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function open(data: State): Promise<VueWrapper> {
  store.state.data = data
  w = mount(OfficeView, { attachTo: document.body, global: { stubs: { TerminalPanel: TerminalStub, AddFolderDialog: true } } })
  await flushPromises()
  return w
}
const labels = () => w!.findAll('.person').map((b) => b.attributes('aria-label'))
const person = (name: string) => w!.find(`.person[aria-label^="${name} in "]`)
const chat = () => w!.find('.chat')
const TWO = () => office(['one', [folder('api', 'busy'), folder('web', 'idle', { pending: 2 })]], ['two', [folder('api', 'stopped')]])

describe('people and rooms', () => {
  it('has one button per person with name, status and unread messages, in workspace and folder order', async () => {
    await open(TWO())
    expect(labels()).toEqual(['api in one, working. Open chat', 'web in one, idle, 2 waiting. Open chat', 'api in two, stopped. Open chat'])
    expect(w!.findAll('section h2').map((x) => x.text())).toEqual(['one', 'two'])
    expect(document.querySelector('.counts')!.textContent).toContain('1working')
  })

  it('the label follows the state at once, also while the person still walks', async () => {
    await open(TWO())
    store.state.data!.workspaces[0].folders[1].status = 'attention'
    await nextTick()
    expect(labels()[1]).toBe('web in one, needs you, 2 waiting. Open chat')
  })

  it('an open trust dialog needs you', async () => {
    await open(office(['one', [folder('api', 'starting', { screen: 'trust' })]]))
    expect(labels()).toEqual(['api in one, needs you. Open chat'])
  })

  it('done shows until the user opens the chat', async () => {
    vi.spyOn(doneStore, 'has').mockImplementation((_ws, f) => f === 'web')
    await open(TWO())
    expect(labels()[1]).toBe('web in one, done, 2 waiting. Open chat')
  })

  it('shows names as text, never as HTML', async () => {
    await open(office(['one', [folder('<img src=x>', 'busy')]]))
    expect(w!.find('.person img').exists()).toBe(false)
    expect(w!.find('.person').attributes('title')).toBe('one / <img src=x>: working')
  })

  it('a workspace without folders offers to add one, and no workspace at all too', async () => {
    await open(office(['one', []]))
    await w!.find('.empty-room').trigger('click')
    expect(w!.findComponent({ name: 'AddFolderDialog' }).props('ws')).toBe('one')
    store.state.data = office()
    await flushPromises()
    await w!.find('.none button').trigger('click')
    expect(document.querySelector('#new-ws')).not.toBeNull()
  })

  it('too many folders for this screen: a text and a way to Panels', async () => {
    size = { w: 375, h: 600 }
    await open(office(['one', Array.from({ length: 40 }, (_, i) => folder(`f${i}`, 'busy'))]))
    expect(w!.text()).toContain('Too many folders for the office on this screen.')
    expect(frames).toHaveLength(0)
    await w!.find('.instead button').trigger('click')
    expect(prefs.view).toBe('panels')
  })

  it('a browser without a canvas gets a text and a way to Panels', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null as never)
    await open(TWO())
    expect(w!.text()).toContain('This browser cannot draw the office.')
  })
})

describe('whose person it is', () => {
  const marked = () => w!.findAll('.person').filter((b) => !(b.find('.mark').element as HTMLElement).hidden).map((b) => b.attributes('title'))

  it('every room has its own shape on the sign, hidden from screen readers', async () => {
    await open(TWO())
    const shapes = w!.findAll('.sign h2 .shape')
    expect(shapes).toHaveLength(2)
    expect(shapes[0].find('path').attributes('d')).not.toBe(shapes[1].find('path').attributes('d'))
    expect(shapes.every((s) => s.attributes('aria-hidden') === 'true')).toBe(true)
  })

  it('the shape is smaller when people are small, so it does not cover them', async () => {
    const mark = () => parseInt((person('web').element as HTMLElement).style.getPropertyValue('--mark'))
    await open(TWO())
    const large = mark()
    w!.unmount()
    size = { w: 375, h: 600 }
    await open(TWO())
    expect(large).toBe(20)
    expect(mark()).toBeLessThan(18)
  })

  it('people carry the shape in the lounge, where the sign of their room is far away', async () => {
    await open(TWO())
    expect(marked()).toEqual(['one / web: idle', 'two / api: stopped'])
    store.state.data!.workspaces[0].folders[1].status = 'busy'
    await flushPromises()
    await run(0.1)
    expect(marked()).toEqual(['two / api: stopped'])
  })
})

describe('approvals', () => {
  it('the count on the room sign opens the drawer of that workspace', async () => {
    await open(office(['one', [folder('api', 'busy')]], ['two', [folder('web', 'busy', { awaiting_approval: 3 })]]))
    expect(w!.findAll('.held')).toHaveLength(1)
    await w!.find('.held').trigger('click')
    expect(store.ui.workspace).toBe('two')
    expect(store.ui.messagesOpen).toBe(true)
  })
})

describe('chat', () => {
  it('a click opens the terminal, makes the workspace active and leaves the panels alone', async () => {
    await open(TWO())
    await w!.findAll('.person')[2].trigger('click')
    const t = w!.findComponent({ name: 'TerminalPanel' })
    expect(t.props()).toMatchObject({ ws: 'two', folder: 'api', showMaximize: false })
    expect(store.ui.workspace).toBe('two')
    expect(panelStore.panels).toHaveLength(0)
  })

  it('a stopped agent: the keyboard goes to Resume, and Esc closes the chat and returns to the person', async () => {
    await open(TWO())
    const b = w!.findAll('.person')[2]
    await b.trigger('click')
    await flushPromises()
    expect(document.activeElement!.className).toContain('resume')
    await w!.find('.resume').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(chat().exists()).toBe(false)
    expect(document.activeElement).toBe(b.element)
  })

  it('an agent stopped with the Stop button: the keyboard goes to Resume, not to the dead button', async () => {
    await open(TWO())
    await person('api').trigger('click')
    ;(w!.find('.stop').element as HTMLElement).focus()
    store.state.data!.workspaces[0].folders[0].status = 'stopped'
    await flushPromises()
    expect(document.activeElement!.className).toContain('resume')
  })

  it('while the stop request still runs, the chat itself has the keyboard, so Esc closes it', async () => {
    await open(TWO())
    await person('api').trigger('click')
    ;(w!.find('.stop').element as HTMLElement).focus()
    acting.value = true
    store.state.data!.workspaces[0].folders[0].status = 'stopped'
    await flushPromises()
    expect(document.activeElement).toBe(w!.find('.one').element)
    acting.value = false
    await w!.find('.one').trigger('keydown', { key: 'Escape' })
    expect(chat().exists()).toBe(false)
  })

  it('Esc never closes the chat of a running agent, the close button does', async () => {
    await open(TWO())
    await person('api').trigger('click')
    await w!.find('.term').trigger('keydown', { key: 'Escape' })
    expect(chat().exists()).toBe(true)
    await w!.find('.x').trigger('click')
    await flushPromises()
    expect(chat().exists()).toBe(false)
  })

  it('Esc first closes a session list that is open', async () => {
    await open(TWO())
    await w!.findAll('.person')[2].trigger('click')
    const pop = document.createElement('div')
    pop.className = 'pop-wrap'
    w!.find('.one').element.append(pop)
    await w!.find('.resume').trigger('keydown', { key: 'Escape' })
    expect(chat().exists()).toBe(true)
  })

  it('Popup: the office behind it is inert and a click there closes the chat', async () => {
    await open(TWO())
    await person('api').trigger('click')
    expect(w!.find('.over').attributes('inert')).toBeDefined()
    await w!.find('.scrim').trigger('click')
    expect(chat().exists()).toBe(false)
    expect(w!.find('.over').attributes('inert')).toBeUndefined()
  })

  it.each([
    [1280, 'side', 'side'],
    [960, 'side', 'side'],
    [959, 'side', 'popup'],
    [768, 'popup', 'popup'],
    [767, 'popup', 'full'],
    [767, 'side', 'full'],
  ] as const)('at %i px the choice %s gives %s', async (width, choice, want) => {
    size = { w: width, h: 760 }
    prefs.chatSize = choice
    await open(TWO())
    await person('api').trigger('click')
    expect(chat().classes()).toContain(want)
    expect(w!.find('.bar').exists()).toBe(width >= 768)
    expect(prefs.chatSize).toBe(choice)
  })

  it('keeps the chosen size', async () => {
    await open(TWO())
    await person('api').trigger('click')
    await w!.findAll('.seg button')[2].trigger('click')
    expect(prefs.chatSize).toBe('full')
    expect(chat().classes()).toContain('full')
  })

  it('tells the done rule which terminal is on screen, and nothing after it closes', async () => {
    const show = vi.spyOn(doneStore, 'show')
    await open(TWO())
    await person('api').trigger('click')
    expect(show).toHaveBeenLastCalledWith('office', [folderKey('one', 'api')])
    w!.unmount()
    w = null
    expect(show).toHaveBeenLastCalledWith('office', [])
  })

  it('a folder removed in another tab closes its chat, another folder does not', async () => {
    await open(TWO())
    await person('api').trigger('click')
    store.state.data = office(['one', [folder('api', 'busy')]])
    await flushPromises()
    expect(chat().exists()).toBe(true)
    store.state.data = office(['one', [folder('web', 'busy')]])
    await flushPromises()
    expect(chat().exists()).toBe(false)
  })
})

describe('several chats', () => {
  const MANY = () => office(['one', ['api', 'web', 'docs', 'search', 'mobile'].map((n) => folder(n, 'busy'))], ['two', [folder('lobby', 'stopped')]])
  const terminals = () => w!.findAllComponents({ name: 'TerminalPanel' })
  const open_ = () => terminals().map((t) => t.props('folder'))
  const focused = () => terminals().filter((t) => t.props('focused')).map((t) => t.props('folder'))
  const notice = () => document.querySelector('.notice')!.textContent
  async function click(...names: string[]): Promise<void> {
    for (const n of names) await person(n).trigger('click')
    await flushPromises()
  }
  beforeEach(() => {
    size = { w: 1440, h: 800 }
    prefs.chatSize = 'side'
  })

  it('a click on another person adds a chat, a click on an open one only goes back to it', async () => {
    await open(MANY())
    await click('api', 'web')
    expect(w!.find('.over').attributes('inert')).toBeUndefined()
    expect(open_()).toEqual(['api', 'web'])
    expect(focused()).toEqual(['web'])
    await click('api')
    expect(open_()).toEqual(['api', 'web'])
    expect(focused()).toEqual(['api'])
    expect(w!.findAll('.person.sel')).toHaveLength(2)
    expect(person('api').attributes('aria-label')).toBe('api in one, working. Go to chat')
    expect(person('docs').attributes('aria-label')).toBe('docs in one, working. Open chat')
    expect(panelStore.panels).toHaveLength(0)
  })

  it('every chat says whose agent it is', async () => {
    await open(MANY())
    await click('api', 'lobby')
    expect(w!.findAll('.whose').map((x) => x.text())).toEqual(['one', 'two'])
    expect(w!.findAll('.whose .shape')).toHaveLength(2)
    expect(w!.findAll('.one').map((x) => x.attributes('aria-label'))).toEqual(['Chat with api in one', 'Chat with lobby in two'])
  })

  it('the fifth does not fit: nothing changes and a note says why', async () => {
    await open(MANY())
    await click('api', 'web', 'docs', 'search')
    store.ui.workspace = 'one'
    await click('lobby')
    expect(open_()).toEqual(['api', 'web', 'docs', 'search'])
    expect(focused()).toEqual(['search'])
    expect(store.ui.workspace).toBe('one')
    expect(notice()).toBe('At most 4 chats fit on this screen. Close one first.')
  })

  it('a click on a person changes the workspace of the drawer, going from chat to chat does not', async () => {
    await open(MANY())
    await click('api', 'lobby')
    expect(store.ui.workspace).toBe('two')
    await w!.findAll('.pane')[0].trigger('pointerdown')
    expect(focused()).toEqual(['api'])
    expect(store.ui.workspace).toBe('two')
  })

  it('closing goes to the chat opened last, and from the last one to its person', async () => {
    await open(MANY())
    await click('api', 'web', 'docs')
    await w!.findAll('.x')[2].trigger('click')
    await flushPromises()
    expect(open_()).toEqual(['api', 'web'])
    expect(focused()).toEqual(['web'])
    await w!.findAll('.x')[1].trigger('click')
    await w!.find('.x').trigger('click')
    await flushPromises()
    expect(chat().exists()).toBe(false)
    expect(document.activeElement).toBe(person('api').element)
  })

  it('Esc closes only the stopped agent it was pressed in', async () => {
    await open(MANY())
    await click('api', 'lobby')
    await w!.findAll('.one')[0].trigger('keydown', { key: 'Escape' })
    expect(open_()).toEqual(['api', 'lobby'])
    await w!.findAll('.one')[1].trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(open_()).toEqual(['api'])
  })

  it('an agent that stops elsewhere does not take the keyboard from the chat in use', async () => {
    await open(MANY())
    await click('api', 'web')
    const typing = w!.findAll('.term')[1].element as HTMLElement
    typing.focus()
    store.state.data!.workspaces[0].folders[0].status = 'stopped'
    await flushPromises()
    expect(document.activeElement).toBe(typing)
  })

  it('Popup is a look at one agent, so it is off while more are open', async () => {
    await open(MANY())
    const popup = () => w!.findAll<HTMLButtonElement>('.seg button')[0].element
    await click('api')
    expect(popup().disabled).toBe(false)
    await click('web')
    expect(popup().disabled).toBe(true)
    await w!.findAll('.seg button')[2].trigger('click')
    expect(chat().classes()).toEqual(expect.arrayContaining(['full', 'n2']))
    expect(open_()).toEqual(['api', 'web'])
  })

  it('all of them count as seen for the done rule', async () => {
    const show = vi.spyOn(doneStore, 'show')
    await open(MANY())
    await click('api', 'web')
    expect(show).toHaveBeenLastCalledWith('office', [folderKey('one', 'api'), folderKey('one', 'web')])
  })

  it('a folder removed in another tab closes only its own chat', async () => {
    await open(MANY())
    await click('api', 'web')
    store.state.data = office(['one', [folder('api', 'busy'), folder('docs', 'busy')]])
    await flushPromises()
    expect(open_()).toEqual(['api'])
    expect(focused()).toEqual(['api'])
  })

  it('a narrower window closes the oldest, but keeps the one in use', async () => {
    await open(MANY())
    await click('api', 'web', 'docs')
    await click('api')
    size = { w: 1200, h: 800 }
    resize()
    await flushPromises()
    expect(open_()).toEqual(['api', 'docs'])
    size = { w: 800, h: 800 }
    resize()
    await flushPromises()
    expect(open_()).toEqual(['api'])
    expect(chat().classes()).toContain('popup')
  })

  it('the note about the limit goes away when the limit changes', async () => {
    await open(MANY())
    await click('api', 'web', 'docs', 'search', 'mobile')
    expect(notice()).toBe('At most 4 chats fit on this screen. Close one first.')
    size = { w: 1200, h: 800 }
    resize()
    await flushPromises()
    expect(notice()).toBe('')
  })

  it('a larger font closes nothing, it only leaves no room for more', async () => {
    await open(MANY())
    await click('api', 'web', 'docs')
    prefs.termFont = 16
    await flushPromises()
    resize()
    await flushPromises()
    expect(open_()).toEqual(['api', 'web', 'docs'])
    await click('search')
    expect(open_()).toEqual(['api', 'web', 'docs'])
    expect(notice()).toBe('At most 2 chats fit on this screen. Close one first.')
  })

  it('three or four take more of the screen than two', async () => {
    await open(MANY())
    const right = () => parseFloat((w!.find('.stage').element as HTMLElement).style.right)
    await click('api', 'web')
    expect(right()).toBeCloseTo(633.6)
    await click('docs')
    expect(right()).toBe(944)
    expect((chat().element as HTMLElement).style.width).toBe('944px')
  })
})

describe('stop agents', () => {
  const button = (ws: string) => w!.find(`.stopb[aria-label="Stop agents in ${ws}"]`)
  const list = () => w!.findComponent({ name: 'StopAgents' })
  const notice = () => document.querySelector('.notice')!.textContent

  it('the button on a room opens the list of that room, a second click closes it', async () => {
    await open(TWO())
    await button('one').trigger('click')
    expect(list().props('ws')).toBe('one')
    expect(button('one').attributes('aria-expanded')).toBe('true')
    await button('one').trigger('click')
    expect(list().exists()).toBe(false)
  })

  it('does nothing in a room where everybody is stopped', async () => {
    await open(TWO())
    expect(button('one').attributes('aria-disabled')).toBeUndefined()
    expect(button('two').attributes('aria-disabled')).toBe('true')
    await button('two').trigger('click')
    expect(list().exists()).toBe(false)
  })

  it('says how many were stopped, and the keyboard stays on the button even when nobody is left', async () => {
    await open(TWO())
    expect(notice()).toBe('')
    await button('one').trigger('click')
    list().vm.$emit('stopped', 2)
    list().vm.$emit('close')
    for (const f of store.state.data!.workspaces[0].folders) f.status = 'stopped'
    await flushPromises()
    expect(list().exists()).toBe(false)
    expect(notice()).toBe('Stopped 2 agents in one.')
    expect(document.activeElement).toBe(button('one').element)
    expect((button('one').element as HTMLButtonElement).disabled).toBe(false)
  })

  it('the text goes away again', async () => {
    vi.useFakeTimers()
    await open(TWO())
    await button('one').trigger('click')
    list().vm.$emit('stopped', 1)
    await nextTick()
    expect(notice()).toBe('Stopped 1 agent in one.')
    vi.advanceTimersByTime(4100)
    await nextTick()
    expect(notice()).toBe('')
  })

  it('a workspace removed in another tab takes its list with it', async () => {
    await open(TWO())
    await button('one').trigger('click')
    store.state.data = office(['two', [folder('api', 'idle')]])
    await flushPromises()
    expect(list().exists()).toBe(false)
  })

  it('stays open while its requests run, whatever is clicked', async () => {
    const answers: (() => void)[] = []
    vi.stubGlobal('fetch', vi.fn(() => new Promise((ok) => answers.push(() => ok(new Response(null, { status: 204 }))))))
    await open(office(['one', [folder('api', 'idle')]], ['two', [folder('api', 'idle')]]))
    await button('one').trigger('click')
    await list().find('.all input').setValue(true)
    await list().find('.go').trigger('click')
    await button('one').trigger('click')
    await button('two').trigger('click')
    expect(list().props('ws')).toBe('one')
    answers.forEach((ok) => ok())
    await flushPromises()
    expect(list().exists()).toBe(false)
    expect(notice()).toBe('Stopped 1 agent in one.')
  })

  it('an open chat whose agent stops does not take the keyboard from the list', async () => {
    prefs.chatSize = 'side'
    await open(TWO())
    await person('api').trigger('click')
    await flushPromises()
    await button('one').trigger('click')
    const box = list().findAll<HTMLInputElement>('.rows input')[1].element
    box.focus()
    store.state.data!.workspaces[0].folders[0].status = 'stopped'
    await flushPromises()
    expect(w!.find('.resume').exists()).toBe(true)
    expect(document.activeElement).toBe(box)
  })

  it('a phone shows the list at the bottom', async () => {
    size = { w: 375, h: 700 }
    await open(TWO())
    await button('one').trigger('click')
    expect(list().props('at')).toBeNull()
  })
})

describe('messages', () => {
  const message = (id: string, state: Message['state']): DaemonEvent => ({
    type: 'message', ws: 'one', folder: 'web',
    message: { id, workspace: 'one', from_workspace: 'one', from: 'api', to: 'web', body: 'secret', hop: 0, created: new Date().toISOString(), state },
  })
  const bubbles = () => w!.findAll('.bubble').filter((b) => !(b.element as HTMLElement).hidden).map((b) => b.text())

  it('a delivered message shows who it is from for a moment, never its text', async () => {
    await open(TWO())
    emitEvent(message('a', 'delivered'))
    await run(0.2)
    expect(bubbles()).toEqual(['from api'])
    await run(2)
    expect(bubbles()).toEqual([])
    expect(w!.html()).not.toContain('secret')
  })
})

describe('messages between workspaces', () => {
  const message = (state: Message['state']): DaemonEvent => ({
    type: 'message', ws: 'two', folder: 'api',
    message: { id: 'x', workspace: 'two', from_workspace: 'one', from: 'api', to: 'api', body: '', hop: 1, created: new Date().toISOString(), state },
  })

  it('fly from room to room, stop while they wait, and name the workspace', async () => {
    await open(office(['one', [folder('api', 'busy')]], ['two', [folder('api', 'busy')]]))
    const fly = vi.spyOn(vi.mocked(createWorld).mock.results.at(-1)!.value, 'fly')
    emitEvent(message('awaiting_approval'))
    expect(fly).toHaveBeenLastCalledWith(folderKey('one', 'api'), folderKey('two', 'api'), true)
    emitEvent(message('delivered'))
    await run(0.2)
    expect(w!.findAll('.bubble').filter((b) => !(b.element as HTMLElement).hidden).map((b) => b.text())).toEqual(['from one/api'])
  })
})

describe('messages nobody could see', () => {
  const message = (id: string): DaemonEvent => ({
    type: 'message', ws: 'one', folder: 'web',
    message: { id, workspace: 'one', from_workspace: 'one', from: 'api', to: 'web', body: '', hop: 0, created: new Date().toISOString(), state: 'delivered' },
  })

  it('are not replayed when the page comes back', async () => {
    await open(TWO())
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    emitEvent(message('a'))
    visible.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    await run(0.1)
    expect(w!.findAll('.bubble').every((b) => (b.element as HTMLElement).hidden)).toBe(true)
  })

  it('the Office stops listening when it is closed', async () => {
    await open(TWO())
    const before = emitEvent
    w!.unmount()
    w = null
    expect(emitEvent).not.toBe(before)
  })
})

describe('the animation', () => {
  it('draws about 30 frames per second, and 60 while a capsule flies', async () => {
    let drawn = 0
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation((() => {
      const c = strictContext()
      return new Proxy(c, {
        get(t, k) {
          if (k === 'setTransform') drawn++
          return Reflect.get(t, k)
        },
        set: (t, k, v) => Reflect.set(t, k, v),
      })
    }) as never)
    await open(office(['one', [folder('api', 'busy'), folder('web', 'busy')]]))
    drawn = 0
    await run(1)
    expect(drawn / 2).toBeGreaterThan(27) // two setTransform calls per frame
    expect(drawn / 2).toBeLessThan(32)
    drawn = 0
    emitEvent({
      type: 'message', ws: 'one', folder: 'web',
      message: { id: 'm', workspace: 'one', from_workspace: 'one', from: 'api', to: 'web', body: '', hop: 0, created: new Date().toISOString(), state: 'queued' },
    })
    await run(0.4)
    expect(drawn / 2).toBeGreaterThan(20)
  })

  it('stops on a hidden page, when disconnected and under a Full chat, and goes on after it', async () => {
    await open(TWO())
    expect(await run(0.2)).toBeGreaterThan(0)

    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(await run(0.2)).toBe(0)
    visible.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(await run(0.2)).toBeGreaterThan(0)

    store.state.connection = 'disconnected'
    await flushPromises()
    expect(await run(0.2)).toBe(0)
    expect(w!.text()).toContain('Disconnected. This is the last known state.')
    store.state.connection = 'connected'
    await flushPromises()
    expect(await run(0.2)).toBeGreaterThan(0)

    prefs.chatSize = 'full'
    await person('api').trigger('click')
    await flushPromises()
    expect(await run(0.2)).toBe(0)
  })

  it('reduced motion: no animation, but the bubble of a message still comes and goes', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    await open(TWO())
    expect(await run(0.3)).toBe(0)
    emitEvent({
      type: 'message', ws: 'one', folder: 'web',
      message: { id: 'm', workspace: 'one', from_workspace: 'one', from: 'api', to: 'web', body: '', hop: 0, created: new Date().toISOString(), state: 'delivered' },
    })
    expect(await run(2.5)).toBeGreaterThan(0)
    expect(await run(0.3)).toBe(0)
  })

  it('leaves nothing running after it is closed', async () => {
    await open(TWO())
    w!.unmount()
    w = null
    expect(await run(0.3)).toBe(0)
  })

  it('a new window size moves the people', async () => {
    await open(TWO())
    const at = (person('api').element as HTMLElement).style.transform
    size = { w: 900, h: 500 }
    resize()
    await flushPromises()
    expect((person('api').element as HTMLElement).style.transform).not.toBe(at)
  })
})

describe('trust dialog', () => {
  it('asks for the state every 5 s only while a folder starts or shows the dialog', async () => {
    vi.useFakeTimers()
    await open(office(['one', [folder('api', 'starting')]]))
    vi.advanceTimersByTime(10_500)
    expect(refresh).toHaveBeenCalledTimes(2)
    store.state.data = office(['one', [folder('api', 'idle')]])
    await nextTick()
    vi.advanceTimersByTime(20_000)
    expect(refresh).toHaveBeenCalledTimes(2)
  })
})
