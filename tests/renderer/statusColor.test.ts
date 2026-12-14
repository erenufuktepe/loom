import { describe, expect, it } from 'vitest'
import { STATUS_COLORS, statusColor } from '../../src/renderer/src/state/statusColor'

describe('statusColor', () => {
  it('gives a status name the same colour every time, ignoring case and spaces at the ends', () => {
    expect(statusColor('In Review')).toBe(statusColor(' in review '))
    expect(STATUS_COLORS).toContain(statusColor('In Review'))
  })

  it('keeps the common statuses apart', () => {
    const common = ['To Do', 'In Progress', 'In Review', 'Blocked', 'QA', 'Done']
    expect(new Set(common.map(statusColor)).size).toBe(common.length)
  })

  it('gives made-up status names a colour from the palette', () => {
    expect(STATUS_COLORS).toContain(statusColor('Waiting for Legal'))
  })

  it('has a colour for an empty status', () => {
    expect(STATUS_COLORS).toContain(statusColor(''))
  })
})
