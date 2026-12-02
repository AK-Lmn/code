import { describe, expect, test } from 'bun:test'
import {
  ACTIONS,
  DEFAULT_BINDINGS,
  KEYMAP,
  ShortcutError,
  buildKeymap,
  canonicalCombo,
  combosFor,
  eventCombo,
  findConflicts,
  parseCombo,
  resolve,
} from './shortcuts.js'

const ev = (key: string, extra: Record<string, boolean> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...extra,
})

describe('default keymap', () => {
  test('covers every action in ACTIONS', () => {
    const bound = new Set(KEYMAP.map((b) => b.action))
    for (const a of ACTIONS) expect(bound.has(a)).toBe(true)
  })

  test('has no conflicts', () => {
    expect(findConflicts(DEFAULT_BINDINGS)).toEqual([])
    expect(findConflicts(KEYMAP)).toEqual([])
  })

  test('is frozen', () => {
    expect(Object.isFrozen(KEYMAP)).toBe(true)
    expect(Object.isFrozen(KEYMAP[0])).toBe(true)
  })
})

describe('resolve', () => {
  test('maps each default combo to its action (Ctrl and Cmd both work for mod)', () => {
    expect(resolve(ev('Enter', { ctrlKey: true }))).toBe('send')
    expect(resolve(ev('Enter', { metaKey: true }))).toBe('send')
    expect(resolve(ev('Escape'))).toBe('cancel')
    expect(resolve(ev('M', { metaKey: true, shiftKey: true }))).toBe('toggleMode')
    expect(resolve(ev('T', { ctrlKey: true, shiftKey: true }))).toBe('focusTranscript')
    expect(resolve(ev('i', { ctrlKey: true, shiftKey: true }))).toBe('focusComposer')
    expect(resolve(ev('S', { metaKey: true, shiftKey: true }))).toBe('focusSidebar')
    expect(resolve(ev('g', { ctrlKey: true, shiftKey: true }))).toBe('focusGitPanel')
  })

  test('shift must match exactly', () => {
    expect(resolve(ev('Enter', { ctrlKey: true, shiftKey: true }))).toBeNull()
    expect(resolve(ev('m', { ctrlKey: true }))).toBeNull()
  })

  test('plain Enter and a bare letter do not match', () => {
    expect(resolve(ev('Enter'))).toBeNull()
    expect(resolve(ev('t'))).toBeNull()
  })

  test('escape with a modifier does not cancel', () => {
    expect(resolve(ev('Escape', { ctrlKey: true }))).toBeNull()
  })

  test('returns null for events without a key or with a non-object event', () => {
    expect(resolve({ ctrlKey: true } as never)).toBeNull()
    expect(resolve({ key: '', ctrlKey: true } as never)).toBeNull()
    expect(resolve(null as never)).toBeNull()
    expect(resolve(undefined as never)).toBeNull()
  })

  test('missing modifier fields count as false', () => {
    expect(resolve({ key: 'Escape' } as never)).toBe('cancel')
  })

  test('uses a custom keymap when given one', () => {
    const km = buildKeymap([{ combo: 'f1', action: 'focusSidebar' }])
    expect(resolve(ev('F1'), km)).toBe('focusSidebar')
    expect(resolve(ev('Escape'), km)).toBeNull()
  })

  test('does not mutate the event', () => {
    const e = ev('Enter', { ctrlKey: true })
    resolve(e)
    expect(e).toEqual(ev('Enter', { ctrlKey: true }))
  })
})

describe('eventCombo', () => {
  test('lowercases the key and reads modifiers', () => {
    expect(eventCombo(ev('K', { metaKey: true, shiftKey: true }))).toEqual({ mod: true, shift: true, key: 'k' })
  })

  test('null for a missing key', () => {
    expect(eventCombo({} as never)).toBeNull()
  })
})

describe('parseCombo and canonicalCombo', () => {
  test('parses modifiers and key', () => {
    expect(parseCombo('mod+shift+T')).toEqual({ mod: true, shift: true, key: 't' })
    expect(parseCombo('escape')).toEqual({ mod: false, shift: false, key: 'escape' })
  })

  test('canonical form ignores case and modifier order', () => {
    expect(canonicalCombo('Shift+Mod+T')).toBe('mod+shift+t')
    expect(canonicalCombo('mod+shift+t')).toBe('mod+shift+t')
  })

  test('rejects bad combos with BAD_COMBO', () => {
    for (const bad of ['', '   ', 'mod+', 'ctrl+k', 'alt+k', 'mod+mod+k', 'shift+shift+k', null, 3]) {
      try {
        parseCombo(bad as never)
        throw new Error(`expected a throw for ${String(bad)}`)
      } catch (e) {
        expect(e).toBeInstanceOf(ShortcutError)
        expect((e as ShortcutError).code).toBe('BAD_COMBO')
      }
    }
  })
})

describe('conflict detection', () => {
  test('flags two actions sharing a combo, even when written differently', () => {
    const conflicts = findConflicts([
      { combo: 'mod+shift+t', action: 'focusTranscript' },
      { combo: 'Shift+Mod+T', action: 'focusSidebar' },
    ])
    expect(conflicts).toEqual([{ combo: 'mod+shift+t', actions: ['focusTranscript', 'focusSidebar'] }])
  })

  test('buildKeymap throws CONFLICT when two actions share a combo', () => {
    try {
      buildKeymap([
        { combo: 'mod+enter', action: 'send' },
        { combo: 'mod+enter', action: 'cancel' },
      ])
      throw new Error('expected a throw')
    } catch (e) {
      expect((e as ShortcutError).code).toBe('CONFLICT')
      expect((e as Error).message).toContain('send')
      expect((e as Error).message).toContain('cancel')
    }
  })

  test('buildKeymap rejects an unknown action', () => {
    try {
      buildKeymap([{ combo: 'escape', action: 'explode' }])
      throw new Error('expected a throw')
    } catch (e) {
      expect((e as ShortcutError).code).toBe('BAD_ACTION')
    }
  })

  test('buildKeymap rejects a bad combo', () => {
    expect(() => buildKeymap([{ combo: 'ctrl+x', action: 'send' }])).toThrow(ShortcutError)
  })

  test('buildKeymap returns canonical, frozen entries', () => {
    const km = buildKeymap([{ combo: 'Mod+Enter', action: 'send' }])
    expect(km).toEqual([{ combo: 'mod+enter', action: 'send' }])
    expect(Object.isFrozen(km)).toBe(true)
  })
})

describe('combosFor', () => {
  test('lists combos bound to an action', () => {
    expect(combosFor('send')).toEqual(['mod+enter'])
    expect(combosFor('cancel')).toEqual(['escape'])
    expect(combosFor('nothing')).toEqual([])
  })
})
