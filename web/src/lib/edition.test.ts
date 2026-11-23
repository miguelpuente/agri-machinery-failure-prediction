import { describe, expect, it } from 'vitest'

import { resolveEdition } from './edition'

describe('resolveEdition', () => {
  it('returns private only for the exact private value', () => {
    expect(resolveEdition('private')).toBe('private')
    expect(resolveEdition('public')).toBe('public')
    expect(resolveEdition(undefined)).toBe('public')
    expect(resolveEdition('PRIVATE')).toBe('public')
    expect(resolveEdition('')).toBe('public')
  })
})
