import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

// INV-12 (ADR-0014): граф зависимостей между features/<f> ацикличен.
const FEATURES = resolve(__dirname, '../features')

type Graph = Map<string, Set<string>>

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) return files(p)
    return /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : []
  })

/** Спецификаторы из `from`, `import '...'`, `import()`, `require()`. */
const specifiers = (src: string) => [...src.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1])

/** Фича, на которую указывает импорт из файла `file` (`@/features/<f>/…` или относительный путь), либо null. */
function target(spec: string, file: string): string | null {
  const abs = spec.startsWith('@/features/') ? join(FEATURES, spec.slice('@/features/'.length)) : spec.startsWith('.') ? resolve(dirname(file), spec) : null
  if (!abs) return null
  const rel = relative(FEATURES, abs)
  return rel.startsWith('..') ? null : rel.split(sep)[0]
}

function buildGraph(root: string): Graph {
  const g: Graph = new Map()
  for (const f of readdirSync(root).filter((n) => statSync(join(root, n)).isDirectory())) {
    const deps = new Set<string>()
    for (const file of files(join(root, f))) {
      for (const s of specifiers(readFileSync(file, 'utf8'))) {
        const to = target(s, file)
        if (to && to !== f) deps.add(to)
      }
    }
    g.set(f, deps)
  }
  return g
}

/** Первый найденный цикл (фичи по кругу) или null. */
function findCycle(g: Graph): string[] | null {
  const state = new Map<string, 1 | 2>()
  const stack: string[] = []
  const dfs = (n: string): string[] | null => {
    state.set(n, 1)
    stack.push(n)
    for (const m of g.get(n) ?? []) {
      if (state.get(m) === 1) return [...stack.slice(stack.indexOf(m)), m]
      if (!state.has(m)) {
        const c = dfs(m)
        if (c) return c
      }
    }
    stack.pop()
    state.set(n, 2)
    return null
  }
  for (const n of g.keys()) {
    if (state.has(n)) continue
    const c = dfs(n)
    if (c) return c
  }
  return null
}

describe('feature graph (INV-12)', () => {
  it('граф фич построен (не пуст, видит межфичевые рёбра)', () => {
    const g = buildGraph(FEATURES)
    expect(g.size).toBeGreaterThan(10)
    expect(g.get('guard')?.has('xray')).toBe(true)
  })
  it('циклов между features/<f> нет', () => {
    expect(findCycle(buildGraph(FEATURES))).toBeNull()
  })
  it('самопроверка: синтетический цикл находится, ацикличный граф — нет', () => {
    const g = (e: Record<string, string[]>): Graph => new Map(Object.entries(e).map(([k, v]) => [k, new Set(v)]))
    expect(findCycle(g({ a: ['b'], b: ['c'], c: ['a'] }))).toEqual(['a', 'b', 'c', 'a'])
    expect(findCycle(g({ a: ['b', 'c'], b: ['c'], c: [] }))).toBeNull()
  })
  it('самопроверка: относительные и @/-импорты, import()', () => {
    const f = join(FEATURES, 'a/ui/x.tsx')
    expect(target('../../b/util/y', f)).toBe('b')
    expect(target('@/features/b/ui/z', f)).toBe('b')
    expect(target('../util/y', f)).toBe('a')
    expect(target('@/lib/format', f)).toBeNull()
    expect(specifiers(`import { A } from '@/features/b/x'\nconst L = lazy(() => import('@/features/c/y'))\nimport '@/features/d/z'\nconst r = require('@/features/e/w')`)).toEqual(['@/features/b/x', '@/features/c/y', '@/features/d/z', '@/features/e/w'])
  })
})
