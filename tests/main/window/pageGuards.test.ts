import { expect, it } from 'vitest'
import { allowsPermission, isSamePage } from '../../../src/main/window/pageGuards'

it('allows reloads of the page and nothing else', () => {
  const page = 'file:///C:/loom/index.html'
  expect(isSamePage(`${page}#x`, page)).toBe(true)
  expect(isSamePage('file:///C:/loom/other.html', page)).toBe(false)
  expect(isSamePage('file://server/C:/loom/index.html', page)).toBe(false)
  expect(isSamePage('https://example.com/C:/loom/index.html', page)).toBe(false)
  expect(isSamePage('http://localhost:5173/a', 'http://localhost:5173/')).toBe(true)
  expect(isSamePage('http://localhost:9999/', 'http://localhost:5173/')).toBe(false)
  expect(isSamePage('not a url', page)).toBe(false)
  expect(isSamePage(page, '')).toBe(false)
})

it('grants only copying text', () => {
  expect(allowsPermission('clipboard-sanitized-write')).toBe(true)
  for (const permission of ['media', 'geolocation', 'notifications', 'clipboard-read', 'openExternal', 'unknown']) {
    expect(allowsPermission(permission)).toBe(false)
  }
})
