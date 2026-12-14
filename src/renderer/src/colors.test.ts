import { describe, expect, it } from 'vitest'
import { PALETTE, colorOf, defaultColor, inPalette } from './colors'

describe('the colour of a task', () => {
  it('has a default from the palette, always the same for the same id', () => {
    const first = defaultColor('DEMO-101')
    expect(PALETTE.map((entry) => entry.hex)).toContain(first)
    expect(defaultColor('DEMO-101')).toBe(first)
    // Different ids spread over the palette instead of all taking one colour.
    const ids = Array.from({ length: 40 }, (_, i) => `TASK-${i}`)
    expect(new Set(ids.map(defaultColor)).size).toBeGreaterThan(5)
  })

  it('is the one I chose when there is one', () => {
    expect(colorOf('DEMO-101', { 'DEMO-101': '#123456' })).toBe('#123456')
    expect(colorOf('DEMO-102', { 'DEMO-101': '#123456' })).toBe(defaultColor('DEMO-102'))
  })

  it('never offers amber, which means "needs you", and tells a palette colour apart', () => {
    for (const { hex } of PALETTE) {
      const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
      // Amber: much red, a good share of green, little blue.
      expect(r > 200 && g > 130 && g < 200 && b < 80).toBe(false)
    }
    expect(inPalette(PALETTE[0].hex.toUpperCase())).toBe(true)
    expect(inPalette('#123456')).toBe(false)
  })
})
