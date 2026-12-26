import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../api'
import { store } from '../stores/state'
import AddWorkspaceForm from './AddWorkspaceForm.vue'

vi.mock('../api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../api')>()
  return { ...real, api: vi.fn() }
})
const apiMock = vi.mocked(api)

beforeEach(() => {
  apiMock.mockReset()
  vi.spyOn(store, 'refresh').mockResolvedValue()
})
afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('AddWorkspaceForm', () => {
  it('puts the cursor in the name', () => {
    const w = mount(AddWorkspaceForm, { attachTo: document.body })
    expect(document.activeElement).toBe(w.find('input').element)
    w.unmount()
  })

  it('posts the name, refreshes and closes', async () => {
    apiMock.mockResolvedValue(undefined)
    const w = mount(AddWorkspaceForm)
    await w.find('input').setValue('tools')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(apiMock).toHaveBeenCalledWith('POST', '/api/workspaces', { name: 'tools' })
    expect(store.refresh).toHaveBeenCalledOnce()
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('stays open with the reason when the name is wrong or the server refuses', async () => {
    const w = mount(AddWorkspaceForm)
    await w.find('input').setValue('Bad Name')
    await w.find('form').trigger('submit')
    expect(apiMock).not.toHaveBeenCalled()
    expect(w.find('input').attributes('aria-invalid')).toBe('true')
    apiMock.mockRejectedValue(new ApiError(409, 'workspace "tools" already exists'))
    await w.find('input').setValue('tools')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(w.find('[role="alert"]').text()).toContain('already exists')
    expect(w.emitted('close')).toBeFalsy()
  })

  it('closes on Cancel and on Escape', async () => {
    const w = mount(AddWorkspaceForm)
    await w.find('button[type="button"]').trigger('click')
    await w.find('input').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(2)
  })
})
