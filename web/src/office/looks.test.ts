import { beforeEach, describe, expect, it } from 'vitest'
import { createLooks, LOOKS_KEY } from './looks'

const ws = (name: string, ...folders: string[]) => ({ name, folders: folders.map((f) => ({ name: f })) })

beforeEach(() => localStorage.clear())

describe('looks', () => {
  it('gives every folder and room its own number, and keeps it after a reload', () => {
    const a = createLooks(localStorage)
    a.sync([ws('one', 'api', 'web'), ws('two', 'api')], true)
    const seen = [a.folder('one', 'api'), a.folder('one', 'web'), a.folder('two', 'api')]
    expect(new Set(seen).size).toBe(3)
    expect(a.room('one')).not.toBe(a.room('two'))
    const b = createLooks(localStorage)
    // another order and a new folder in front change nobody
    b.sync([ws('two', 'docs', 'api'), ws('one', 'web', 'api')], true)
    expect([b.folder('one', 'api'), b.folder('one', 'web'), b.folder('two', 'api')]).toEqual(seen)
    expect(b.room('one')).toBe(a.room('one'))
  })

  it('removing a folder changes no other, and its number is free again', () => {
    const a = createLooks(localStorage)
    a.sync([ws('one', 'api', 'web', 'docs')], true)
    const docs = a.folder('one', 'docs')
    const api = a.folder('one', 'api')
    a.sync([ws('one', 'web', 'docs')], true)
    expect(a.folder('one', 'docs')).toBe(docs)
    a.sync([ws('one', 'web', 'docs', 'worker')], true)
    expect(a.folder('one', 'worker')).toBe(api)
  })

  it('forgets nobody while the state is not from a live connection', () => {
    const a = createLooks(localStorage)
    a.sync([ws('one', 'api', 'web')], true)
    const web = a.folder('one', 'web')
    a.sync([], false)
    a.sync([ws('one', 'web')], false)
    expect(a.folder('one', 'web')).toBe(web)
  })

  it.each(['not json', '[]', '{"folders":[1],"rooms":7}', '{"folders":{"a":-1,"b":"x","c":1.5}}'])(
    'survives damaged storage: %s',
    (raw) => {
      localStorage.setItem(LOOKS_KEY, raw)
      const a = createLooks(localStorage)
      a.sync([ws('one', 'api', 'web')], true)
      expect([a.folder('one', 'api'), a.folder('one', 'web')]).toEqual([0, 1])
    },
  )

  it('works without storage and with storage that throws', () => {
    const blocked = {
      getItem() {
        throw new Error('blocked')
      },
      setItem() {
        throw new Error('blocked')
      },
    } as unknown as Storage
    for (const s of [null, blocked]) {
      const a = createLooks(s)
      a.sync([ws('one', 'api', 'web')], true)
      expect([a.folder('one', 'api'), a.folder('one', 'web')]).toEqual([0, 1])
    }
  })

  it('a workspace named like an object member is a normal workspace', () => {
    const a = createLooks(null)
    a.sync([ws('constructor', 'api')], true)
    expect(a.room('constructor')).toBe(0)
  })
})
