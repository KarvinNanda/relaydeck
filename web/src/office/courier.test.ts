import { describe, expect, it } from 'vitest'
import type { Message, MessageState } from '../types'
import { createCourier } from './courier'

const NOW = Date.parse('2026-12-26T10:00:00Z')
const msg = (id: string, state: MessageState, ageSeconds = 0): Message => ({
  id, workspace: 'one', from_workspace: 'one', from: 'api', to: 'web', body: 'hello', hop: 0, state,
  created: new Date(NOW - ageSeconds * 1000).toISOString(),
})

describe('courier', () => {
  it('flies once per message, also when it waits for approval', () => {
    const c = createCourier(() => NOW)
    expect(c.handle(msg('a', 'queued'))).toBe('fly')
    expect(c.handle(msg('a', 'nudged'))).toBeNull()
    expect(c.handle(msg('b', 'awaiting_approval'))).toBe('fly')
  })

  it('stays quiet for an old message whose state changes after a page load', () => {
    const c = createCourier(() => NOW)
    expect(c.handle(msg('a', 'nudged', 11))).toBeNull()
    expect(c.handle(msg('b', 'nudged', 9))).toBe('fly')
    expect(c.handle({ ...msg('c', 'queued'), created: 'not a date' })).toBeNull()
  })

  it('says who it is from when it is delivered, once, and nothing when rejected', () => {
    const c = createCourier(() => NOW)
    c.handle(msg('a', 'queued'))
    expect(c.handle(msg('a', 'delivered'))).toBe('say')
    expect(c.handle(msg('a', 'delivered'))).toBeNull()
    expect(c.handle(msg('b', 'rejected'))).toBeNull()
  })

  it('does not fly again after hundreds of other messages, within the memory it keeps', () => {
    const c = createCourier(() => NOW)
    c.handle(msg('a', 'queued'))
    for (let i = 0; i < 400; i++) c.handle(msg(`m${i}`, 'queued'))
    expect(c.handle(msg('a', 'nudged'))).toBeNull()
  })
})
