import type * as T from 'three'

type CompileFn = T.Material['onBeforeCompile']

interface CompileEntry {
  rev: number
  compile: CompileFn
}

interface ScopeState {
  entries: Map<string, CompileEntry>
  materials: Set<WeakRef<T.Material>>
  shaderMaterials: Set<WeakRef<T.ShaderMaterial>>
}

const scopes = new Map<string, ScopeState>()

function getScope(scope: string): ScopeState {
  let state = scopes.get(scope)
  if (!state) {
    state = {
      entries: new Map(),
      materials: new Set(),
      shaderMaterials: new Set(),
    }
    scopes.set(scope, state)
  }
  return state
}

function sweepAndEach<U extends object>(set: Set<WeakRef<U>>, fn: (item: U) => void): void {
  for (const ref of set) {
    const obj = ref.deref()
    if (!obj) {
      set.delete(ref)
      continue
    }
    fn(obj)
  }
}

/**
 * Attaches a hot-reloadable `onBeforeCompile` wrapper and revisioned
 * `customProgramCacheKey` to a material. Safe to call BEFORE `nightlight.patch()`.
 */
export function attachHotCompile(
  scope: string,
  material: T.Material,
  baseKey: string,
  compileFn: CompileFn,
): void {
  const state = getScope(scope)
  let entry = state.entries.get(baseKey)
  if (!entry) {
    entry = { rev: 0, compile: compileFn }
    state.entries.set(baseKey, entry)
  } else {
    entry.compile = compileFn
  }

  const bound = entry
  material.customProgramCacheKey = () => `${baseKey}#r${bound.rev}`
  material.onBeforeCompile = (shader, renderer) => {
    bound.compile(shader, renderer)
  }
  state.materials.add(new WeakRef(material))
}

/**
 * Bumps the program cache key revision for all entries in `scope`, optionally
 * replacing their compile function, sweeps dead WeakRefs, and marks all live
 * materials `needsUpdate = true`.
 */
export function reloadShaderScope(scope: string, nextCompileFn?: CompileFn): void {
  const state = scopes.get(scope)
  if (!state) return
  for (const entry of state.entries.values()) {
    entry.rev += 1
    if (nextCompileFn) entry.compile = nextCompileFn
  }
  sweepAndEach(state.materials, (mat) => {
    mat.needsUpdate = true
  })
}

/**
 * Registers a `ShaderMaterial` under `scope` for live GLSL source reloads.
 */
export function registerShaderMaterial(scope: string, mat: T.ShaderMaterial): void {
  const state = getScope(scope)
  state.shaderMaterials.add(new WeakRef(mat))
}

/**
 * Replaces vertex and/or fragment shader source on all live `ShaderMaterial`s
 * in `scope`, sweeps dead WeakRefs, and marks them `needsUpdate = true`.
 */
export function reloadShaderSource(
  scope: string,
  src: { vertexShader?: string; fragmentShader?: string },
): void {
  const state = scopes.get(scope)
  if (!state) return
  sweepAndEach(state.shaderMaterials, (mat) => {
    if (src.vertexShader !== undefined) mat.vertexShader = src.vertexShader
    if (src.fragmentShader !== undefined) mat.fragmentShader = src.fragmentShader
    mat.needsUpdate = true
  })
}
