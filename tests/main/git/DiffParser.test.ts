import { describe, expect, it } from 'vitest'
import { DiffParser, MAX_PATCH_CHARS } from '../../../src/main/git/DiffParser'

const parser = new DiffParser()

const diff = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,3 +1,3 @@
 const a = 1
-const b = 2
+const b = 3
+const c = 4
diff --git a/new.txt b/new.txt
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/new.txt
@@ -0,0 +1 @@
+hi
diff --git a/old.txt b/old.txt
deleted file mode 100644
index 4444444..0000000
--- a/old.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/before.ts b/after.ts
similarity index 90%
rename from before.ts
rename to after.ts
index 5555555..6666666 100644
--- a/before.ts
+++ b/after.ts
@@ -1 +1 @@
-x
+y
diff --git a/logo.png b/logo.png
index 7777777..8888888 100644
Binary files a/logo.png and b/logo.png differ
diff --git a/same.ts b/moved/same.ts
similarity index 100%
rename from same.ts
rename to moved/same.ts
`

describe('DiffParser', () => {
  const files = parser.parse(diff)
  const byPath = Object.fromEntries(files.map((file) => [file.path, file]))

  it('finds every file with its status', () => {
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ['src/app.ts', 'modified'],
      ['new.txt', 'added'],
      ['old.txt', 'deleted'],
      ['after.ts', 'renamed'],
      ['logo.png', 'modified'],
      ['moved/same.ts', 'renamed'],
    ])
  })

  it('counts added and removed lines and keeps the hunks', () => {
    expect(byPath['src/app.ts']).toMatchObject({ additions: 2, deletions: 1, binary: false })
    expect(byPath['src/app.ts']!.patch.startsWith('@@ -1,3 +1,3 @@')).toBe(true)
    expect(byPath['old.txt']).toMatchObject({ additions: 0, deletions: 1 })
  })

  it('records where a renamed file came from, even a pure rename', () => {
    expect(byPath['after.ts']!.oldPath).toBe('before.ts')
    expect(byPath['moved/same.ts']).toMatchObject({ oldPath: 'same.ts', patch: '', additions: 0 })
  })

  it('marks binary files', () => {
    expect(byPath['logo.png']).toMatchObject({ binary: true, patch: '' })
  })

  it('reads paths git quoted', () => {
    const quoted = `diff --git "a/caf\\303\\251 menu.txt" "b/caf\\303\\251 menu.txt"\n--- "a/caf\\303\\251 menu.txt"\n+++ "b/caf\\303\\251 menu.txt"\n@@ -1 +1 @@\n-a\n+b\n`
    expect(parser.parse(quoted)[0]!.path).toBe('café menu.txt')
  })

  it('returns nothing for an empty diff', () => {
    expect(parser.parse('')).toEqual([])
  })

  it('shows a new untracked file as fully added', () => {
    expect(parser.untracked('notes.md', Buffer.from('one\ntwo\n'))).toMatchObject({
      status: 'added',
      additions: 2,
      patch: '--- /dev/null\n+++ b/notes.md\n@@ -0,0 +1,2 @@\n+one\n+two',
    })
    expect(parser.untracked('img.bin', Buffer.from([1, 0, 2])).binary).toBe(true)
    expect(parser.untracked('huge.log', null).binary).toBe(true)
  })

  it('cuts very large patches at a line', () => {
    const big = parser.untracked('big.txt', Buffer.from(`${'x'.repeat(99)}\n`.repeat(3000)))
    expect(big.truncated).toBe(true)
    expect(big.patch.length).toBeLessThanOrEqual(MAX_PATCH_CHARS)
    expect(big.patch.endsWith('x')).toBe(true)
  })

  it('reads quoted names of a rename and of a file without --- and +++ lines', () => {
    const rename = 'diff --git "a/a\\"b.txt" "b/c\\td.txt"\nsimilarity index 100%\nrename from "a\\"b.txt"\nrename to "c\\td.txt"\n'
    expect(parser.parse(rename)[0]).toMatchObject({ path: 'c\td.txt', oldPath: 'a"b.txt', status: 'renamed' })
    const binary = 'diff --git "a/x\\"y.png" "b/x\\"y.png"\nindex 1..2 100644\nBinary files "a/x\\"y.png" and "b/x\\"y.png" differ\n'
    expect(parser.parse(binary)[0]!.path).toBe('x"y.png')
  })

  it('reads the name of an empty new file even when it looks like two', () => {
    const empty = 'diff --git a/x b/y.txt b/x b/y.txt\nnew file mode 100644\nindex 0000000..e69de29\n'
    expect(parser.parse(empty)[0]).toMatchObject({ path: 'x b/y.txt', status: 'added' })
  })
})
