import { expect, it } from 'vitest'
import { shownStatus } from './status'

it('an open trust dialog counts as needs you, except for a stopped agent', () => {
  expect(shownStatus({ status: 'starting', screen: 'trust' })).toBe('attention')
  expect(shownStatus({ status: 'idle', screen: 'trust' })).toBe('attention')
  expect(shownStatus({ status: 'stopped', screen: 'trust' })).toBe('stopped')
  expect(shownStatus({ status: 'starting', screen: 'waiting_for_prompt' })).toBe('starting')
  expect(shownStatus({ status: 'busy' })).toBe('busy')
})
