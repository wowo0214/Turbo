import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import libraries from './libraries-seed.json' with { type: 'json' }
import { addPreset, compactSeed } from './seed-presets.mjs'

const libraryIds = new Set(libraries.map(({ id }) => id))
const skippedTypes = new Set([
  'XYGraphBlock',
  'ComplexToMagnitudeAngleBlock',
  'StringContains',
  'StringFind',
  'StringReplace',
])
const dynamicInputTypes = new Set(['Sum', 'Add', 'Product'])
const parameterTextTypes = new Set(['Constant', 'Gain'])

const sqlEscapes = {
  0: '\0',
  b: '\b',
  n: '\n',
  r: '\r',
  t: '\t',
  Z: '\x1a',
  '%': '\\%',
  _: '\\_',
}

function parseScalar(token) {
  if (token === 'NULL') return null
  if (!token.startsWith("'")) return Number(token)
  return token.slice(1, -1).replace(/''|\\([\s\S])/g, (escape, char) => {
    if (escape === "''") return "'"
    return sqlEscapes[char] ?? char
  })
}

function* readRows(sql) {
  const inserts = /^INSERT INTO `mdl_block` \(([^)]+)\) VALUES\s*/gm
  const scalar = /'(?:[^'\\]|\\[\s\S]|'')*'|-?\d+|NULL/y
  const whitespace = /\s*/y

  for (const insert of sql.matchAll(inserts)) {
    const columns = [...insert[1].matchAll(/`([^`]+)`/g)].map(
      (match) => match[1],
    )
    let offset = insert.index + insert[0].length
    const skipWhitespace = () => {
      whitespace.lastIndex = offset
      whitespace.exec(sql)
      offset = whitespace.lastIndex
    }
    const consume = (character) => {
      skipWhitespace()
      if (sql[offset] !== character) {
        throw new Error(`Expected '${character}' at SQL offset ${offset}`)
      }
      offset += 1
    }

    do {
      consume('(')
      const row = {}
      for (const [index, column] of columns.entries()) {
        if (index > 0) consume(',')
        skipWhitespace()
        scalar.lastIndex = offset
        const token = scalar.exec(sql)?.[0]
        if (!token) throw new Error(`Invalid ${column} at SQL offset ${offset}`)
        row[column] = parseScalar(token)
        offset = scalar.lastIndex
      }
      consume(')')
      yield row
      skipWhitespace()
      if (sql[offset] === ';') break
      consume(',')
    } while (offset < sql.length)
  }
}

const moduleLabelMarkup = {
  tagName: 'foreignObject',
  selector: 'foreignObject',
  children: [
    { tagName: 'div', ns: 'http://www.w3.org/1999/xhtml', selector: 'label' },
  ],
}

const moduleContentMarkup = [
  { tagName: 'image', selector: 'image' },
  { tagName: 'text', selector: 'label_middle' },
  moduleLabelMarkup,
]

const imageTemplate = {
  markup: [
    { tagName: 'image', selector: 'body' },
    moduleLabelMarkup,
    { tagName: 'text', selector: 'label_middle' },
  ],
  body: {
    refWidth: '100%',
    refHeight: '100%',
    preserveAspectRatio: 'xMidYMid meet',
  },
}

const triangleTemplate = {
  markup: [{ tagName: 'polygon', selector: 'body' }, ...moduleContentMarkup],
  body: {
    fill: '#FFFFFF',
    stroke: '#000000',
    strokeWidth: 2,
    refPoints: '0,0 100,50 0,100',
  },
}

function makeParameters(values, labels, options) {
  const keys = new Set([
    ...Object.keys(values ?? {}),
    ...Object.keys(labels ?? {}),
    ...Object.keys(options ?? {}),
  ])
  return Object.fromEntries(
    [...keys].map((key) => {
      const defaultValue = values?.[key]
      return [
        key,
        {
          default:
            defaultValue === undefined ? undefined : String(defaultValue),
          label: labels?.[key],
          options: options?.[key]?.map(String),
        },
      ]
    }),
  )
}

function normalizePortRules({ groups: sourceGroups, blocks: sourceBlocks }) {
  const parts = { markup: {}, attrs: {}, position: {}, label: {} }
  const partKeys = Object.fromEntries(
    Object.keys(parts).map((part) => [part, new Map()]),
  )
  const styles = {}
  const styleKeys = new Map()
  const groups = {}

  for (const [groupName, group] of Object.entries(sourceGroups)) {
    groups[groupName] = Object.fromEntries(
      Object.entries(group).map(([portName, definition]) => {
        const serialized = JSON.stringify(definition)
        const existing = styleKeys.get(serialized)
        if (existing) return [portName, existing]

        const style = `${groupName}.${portName}`
        styleKeys.set(serialized, style)
        styles[style] = Object.fromEntries(
          Object.entries(definition).map(([part, value]) => {
            const keys = partKeys[part]
            if (!keys) return [part, value]

            const serializedPart = JSON.stringify(value)
            const existingPart = keys.get(serializedPart)
            if (existingPart) return [part, existingPart]

            keys.set(serializedPart, style)
            parts[part][style] = value
            return [part, style]
          }),
        )
        return [portName, style]
      }),
    )
  }

  const blocks = new Map()
  const itemLists = {}
  const itemKeys = new Map()
  for (const [type, rule] of Object.entries(sourceBlocks)) {
    const serialized = JSON.stringify(rule)
    const existing = blocks.get(serialized)
    if (existing) {
      existing.types.push(type)
      continue
    }
    const serializedItems = JSON.stringify(rule.items)
    let items = itemKeys.get(serializedItems)
    if (!items) {
      items = type
      itemKeys.set(serializedItems, items)
      itemLists[items] = rule.items
    }
    blocks.set(serialized, { types: [type], groups: rule.groups, items })
  }

  return { groups, styles, ...parts, itemLists, blocks: [...blocks.values()] }
}

const dumpPath = process.argv[2]
if (!dumpPath) throw new Error('Pass the path to mdl_block.sql')

const iconsDir = fileURLToPath(
  new URL('../../public/stencil/icons/', import.meta.url),
)
const imagesByHash = new Map()
const usedImageNames = new Set()
const templateKeys = new Map()
const portGroupKeys = new Map()
const membershipsByLibrary = new Map()
const seed = { templates: {}, blocks: [] }
const portRules = { groups: {}, blocks: {} }
const skipped = []

await mkdir(iconsDir, { recursive: true })
const dump = await readFile(dumpPath, 'utf8')
for (const row of readRows(dump)) {
  const { type } = row
  if (!libraryIds.has(row.library_id) || skippedTypes.has(type)) {
    skipped.push(type)
    continue
  }
  if (Object.hasOwn(portRules.blocks, type))
    throw new Error(`Duplicate block type: ${type}`)

  const { markup, attrs, data, ports, ...view } = JSON.parse(row.antv_block)
  const { label, body = {}, ...attrsByPart } = attrs
  delete attrsByPart.image
  delete attrsByPart.foreignObject
  const bodyPart = markup.find((part) => part.selector === 'body')
  const isSubsystem = markup.some((part) => part.tagName === 'foreignObject')
  const canvasLabel = label.text
  const {
    title,
    blockType,
    srcBlock,
    paramValues,
    paramLables,
    paramOptions,
    ...metadata
  } = data
  const hasDynamicInputs = dynamicInputTypes.has(blockType)
  if (hasDynamicInputs) delete metadata.portTexts
  if (parameterTextTypes.has(blockType) && attrsByPart.label_middle) {
    delete attrsByPart.label_middle.text
  }
  const groups = addPreset(
    portRules.groups,
    portGroupKeys,
    'ports',
    ports.groups,
  )
  const items = hasDynamicInputs
    ? ports.items.filter((port) => !port.group.toLowerCase().startsWith('in'))
    : ports.items
  portRules.blocks[type] = { groups, items }

  let image
  let template
  if (type === 'GainBlock') {
    template = addPreset(
      seed.templates,
      templateKeys,
      'triangle',
      triangleTemplate,
    )
  } else if (row.icon?.trim()) {
    const png = Buffer.from(row.icon, 'base64')
    if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      throw new Error(`Invalid PNG icon for ${type}`)
    }
    const hash = createHash('sha256').update(png).digest('hex')
    let file = imagesByHash.get(hash)
    if (!file) {
      const name = type
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
      file = `${name}.png`
      if (usedImageNames.has(file)) file = `${name}-${row.id}.png`
      usedImageNames.add(file)
      imagesByHash.set(hash, file)
      await writeFile(
        new URL(`../../public/stencil/icons/${file}`, import.meta.url),
        png,
      )
    }
    image = `/stencil/icons/${file}`
    if (bodyPart?.tagName === 'image') {
      template = addPreset(
        seed.templates,
        templateKeys,
        'image-only',
        imageTemplate,
      )
    } else {
      attrsByPart.image = { ...attrs.image, pointerEvents: 'none' }
      delete attrsByPart.image.xlinkHref
    }
  }
  if (!template) {
    const visibleMarkup =
      bodyPart?.tagName === 'rect' && !isSubsystem
        ? [bodyPart, ...moduleContentMarkup]
        : markup
            .filter((part) => part.selector !== 'image')
            .map((part) =>
              part.selector === 'label' || part.selector === 'foreignObject'
                ? moduleLabelMarkup
                : part,
            )
    template = addPreset(
      seed.templates,
      templateKeys,
      isSubsystem ? 'subsystem' : (bodyPart?.tagName ?? 'rect'),
      { markup: visibleMarkup, body },
    )
  }
  seed.blocks.push({
    type,
    label: canvasLabel,
    template,
    solver: { blockType, srcBlock },
    parameters: makeParameters(paramValues, paramLables, paramOptions),
    metadata,
    view: { ...view, attrs: attrsByPart },
    image,
  })

  const library = membershipsByLibrary.get(row.library_id) ?? []
  library.push({
    order: row.order,
    entry: title === canvasLabel ? type : { type, label: title },
  })
  membershipsByLibrary.set(row.library_id, library)
}

if (!seed.blocks.length) throw new Error('No mdl_block rows in the SQL dump')
const memberships = [...membershipsByLibrary].map(([libraryId, blocks]) => ({
  libraryId,
  blocks: blocks.sort((a, b) => a.order - b.order).map(({ entry }) => entry),
}))

await writeFile(
  new URL('seed.json', import.meta.url),
  JSON.stringify(compactSeed(seed), null, 2) + '\n',
)
await writeFile(
  new URL('port-rules.json', import.meta.url),
  JSON.stringify(normalizePortRules(portRules), null, 2) + '\n',
)
await writeFile(
  new URL('memberships.json', import.meta.url),
  JSON.stringify(memberships, null, 2) + '\n',
)
console.log(
  `Extracted ${seed.blocks.length} blocks, ${templateKeys.size} templates and ${imagesByHash.size} images`,
)
console.log(`Skipped: ${skipped.join(', ')}`)
