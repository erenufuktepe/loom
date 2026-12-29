import { describe, expect, it } from 'vitest'
import {
  fuzzyMatch,
  groupResults,
  highlight,
  moveSelection,
  searchPalette,
  type PaletteItem,
} from '../../src/renderer/src/state/palette'

const item = (label: string, fields: Partial<PaletteItem> = {}): PaletteItem => ({
  id: label,
  group: 'Jobs',
  label,
  run: () => {},
  ...fields,
})
const found = (items: PaletteItem[], query: string) => searchPalette(items, query).map((result) => result.item.label)

it('groups results under the best one, keeping the ranking in each group', () => {
  const items = [item('Report'), item('Repos', { group: 'Pages' }), item('Export report'), item('Theme: Realm', { group: 'Actions' })]
  const ranked = searchPalette(items, 're')
  const grouped = groupResults(ranked).map((result) => result.item)
  expect(grouped[0]).toBe(ranked[0]!.item)
  expect(new Set(grouped.map((row) => row.group)).size).toBe(3)
  expect(grouped.filter((row, index) => row.group !== grouped[index - 1]?.group)).toHaveLength(3)
  expect(grouped.filter((row) => row.group === 'Jobs').map((row) => row.label)).toEqual(['Report', 'Export report'])
})

describe('fuzzyMatch', () => {
  it('needs every letter, in order', () => {
    expect(fuzzyMatch('board', 'Board')?.hits).toEqual([0, 1, 2, 3, 4])
    expect(fuzzyMatch('draob', 'Board')).toBeNull()
    expect(fuzzyMatch('boards', 'Board')).toBeNull()
    expect(fuzzyMatch('', 'Board')).toBeNull()
  })

  it('takes word starts over earlier letters inside words', () => {
    expect(fuzzyMatch('nj', 'Join new jobs')?.hits).toEqual([5, 9])
    expect(fuzzyMatch('jt', 'openJobTab')?.hits).toEqual([4, 7])
  })

  it('takes letters next to each other over scattered ones', () => {
    expect(fuzzyMatch('parser', 'Pass the raw parser')?.hits).toEqual([13, 14, 15, 16, 17, 18])
  })

  it('finds abbreviations, but not letters merely scattered through words', () => {
    expect(fuzzyMatch('sbtrct', 'Add a subtract helper')).not.toBeNull()
    expect(fuzzyMatch('ear', 'The blue car')).toBeNull()
  })

  it('ignores case and accents, and keeps the indexes of the text', () => {
    expect(fuzzyMatch('istanbul', 'Fix İstanbul')?.hits).toEqual([4, 5, 6, 7, 8, 9, 10, 11])
    expect(fuzzyMatch('CAFE', 'the café')?.hits).toEqual([4, 5, 6, 7])
  })
})

describe('searchPalette', () => {
  it('keeps the order given with nothing typed, without the rows only a search shows', () => {
    const items = [item('b'), item('hidden', { searchOnly: true }), item('a')]
    expect(found(items, '  ')).toEqual(['b', 'a'])
    expect(found(items, 'hidden')).toEqual(['hidden'])
  })

  it('puts the start of the label first, then other word starts, then the inside of words', () => {
    expect(found([item('Unwatched'), item('Fix the watch page'), item('Watch')], 'wat')).toEqual([
      'Watch',
      'Fix the watch page',
      'Unwatched',
    ])
  })

  it('keeps the given order between equal matches', () => {
    expect(found([item('Fix b'), item('Fix a')], 'fix')).toEqual(['Fix b', 'Fix a'])
  })

  it('keeps the given order when only the detail matched, whatever the length of the titles', () => {
    const items = [item('A long title', { detail: 'demo' }), item('Short', { detail: 'demo' })]
    expect(found(items, 'demo')).toEqual(['A long title', 'Short'])
  })

  it('matches each word anywhere: label, detail or keywords, in any order', () => {
    const job = item('Fix the parser', { detail: 'demo-app · done', keywords: 'ABC-12' })
    expect(found([job, item('Fix the tests')], 'demo parser')).toEqual(['Fix the parser'])
    expect(found([job], 'abc-12')).toEqual(['Fix the parser'])
    expect(found([job], 'parser nothere')).toEqual([])
  })

  it('ranks a label above a detail, and says which letters matched where', () => {
    const results = searchPalette([item('Some job', { detail: 'demo' }), item('demo')], 'demo')
    expect(results.map((result) => result.item.label)).toEqual(['demo', 'Some job'])
    expect(results[1]).toMatchObject({ labelHits: [], detailHits: [0, 1, 2, 3] })
  })

  it('stays quick with many long titles', () => {
    const items = Array.from({ length: 2000 }, (_, i) => item(`${i} ${'a long title about parsers '.repeat(6)}`))
    const start = performance.now()
    expect(searchPalette(items, 'long parsers')).toHaveLength(50)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

describe('highlight', () => {
  it('splits a text into matched and other runs', () => {
    expect(highlight('New job', [0, 4, 5])).toEqual([
      { text: 'N', hit: true },
      { text: 'ew ', hit: false },
      { text: 'jo', hit: true },
      { text: 'b', hit: false },
    ])
  })
})

describe('moveSelection', () => {
  it('moves with the arrows, wrapping, and to the ends', () => {
    expect(moveSelection('ArrowDown', 0, 3)).toBe(1)
    expect(moveSelection('ArrowDown', 2, 3)).toBe(0)
    expect(moveSelection('ArrowUp', 0, 3)).toBe(2)
    expect(moveSelection('End', 0, 3)).toBe(2)
    expect(moveSelection('Home', 2, 3)).toBe(0)
  })

  it('leaves other keys and an empty list alone', () => {
    expect(moveSelection('a', 0, 3)).toBeNull()
    expect(moveSelection('ArrowDown', 0, 0)).toBeNull()
  })
})
