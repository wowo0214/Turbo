function canonicalJson(value) {
  return JSON.stringify(value, (_, item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      return Object.fromEntries(
        Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
      )
    }
    return item
  })
}

export function addPreset(presets, byValue, name, value) {
  const serialized = canonicalJson(value)
  const existing = byValue.get(serialized)
  if (existing) return existing
  let key = name
  for (let version = 2; Object.hasOwn(presets, key); version += 1) {
    key = `${name}-${version}`
  }
  presets[key] = value
  byValue.set(serialized, key)
  return key
}

function viewPresetName(view, type) {
  const { shape, width, height, attrs } = view
  const size = width === 1 && height === 1 ? 'unit' : `${width}x${height}`
  const name = `${shape}-${size}`
  const keys = Object.keys(attrs)
  if (keys.length === 0) return name
  if (keys.length === 1) {
    if (typeof attrs.image?.refWidth === 'string')
      return `${name}-image-${attrs.image.refWidth.replace('%', '')}`
    if (typeof attrs.label_middle?.text === 'string')
      return `${name}-label-${attrs.label_middle.text.toLowerCase()}`
  }
  return `${name}-${type}`
}

export function compactSeed({ blocks, ...seed }) {
  const groups = Map.groupBy(blocks, ({ view }) => canonicalJson(view))
  const views = {}
  const viewKeys = new Map()
  const level = blocks[0]?.metadata.level
  const commonLevel =
    typeof level === 'number' &&
    blocks.every(({ metadata }) => metadata.level === level)
  return {
    ...seed,
    ...(commonLevel ? { metadataDefaults: { level } } : {}),
    views,
    blocks: blocks.map((block) => {
      const { type, view } = block
      const definition = { ...block }
      if (commonLevel) {
        definition.metadata = { ...block.metadata }
        delete definition.metadata.level
      }
      if (groups.get(canonicalJson(view)).length > 1)
        definition.view = addPreset(
          views,
          viewKeys,
          viewPresetName(view, type),
          view,
        )
      return definition
    }),
  }
}
