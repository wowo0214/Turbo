import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const manifest = JSON.parse(read('./manifest.json'))
for (const [name, expected] of Object.entries(manifest.inputs)) {
  assert.equal(hash(read(`./${name}`)), expected, `Binding/build input changed: ${name}; rebuild WASM`)
}
for (const [name, expected] of Object.entries(manifest.sha256)) {
  assert.equal(hash(read(`./dist/${name}`)), expected, `Artifact mismatch: ${name}`)
}
console.log('libavoid binding inputs and checked-in artifacts match')
