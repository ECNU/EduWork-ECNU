import test from 'node:test'
import assert from 'node:assert/strict'
import { entitlementsFor, verifyArchiveCopy } from '../release/macos-signing/files.mjs'

const jit = 'com.apple.security.cs.allow-jit'
test('only the public LibreOffice helper policy grants the JIT key to the helper', () => {
  const helper = { role: 'libreoffice-kit-helper', requiredKeys: [jit] }
  for (const arch of ['arm64', 'x64']) {
    const bin = 'Contents/Resources/product/d/node_modules/@deepseek-ai/libreoffice-kit-darwin-' + arch + '/bin/'
    for (const path of [bin + 'dsoffice', bin + 'renamed']) {
      assert.deepEqual(entitlementsFor(path, true, helper), [jit])
      assert.deepEqual(entitlementsFor(path, true), [])
      assert.deepEqual(entitlementsFor(path, false, helper), [])
      assert.throws(() => entitlementsFor(path, true, { ...helper, requiredKeys: [jit, 'unexpected'] }))
    }
  }
  assert.deepEqual(entitlementsFor('Contents/Resources/other/bin/dsoffice', true), [])
  const node = 'Contents/Resources/runtime/node'
  assert.deepEqual(entitlementsFor(node, true, {role:'node'}), entitlementsFor(node, true))
})

test('no exceptions for code, metadata, links or signature files after final ZIP extraction', () => {
  const sealed = {entries:{
    'Contents/MacOS/Electron': {type:'file', macho:true, sha256:'abcd'},
    'Contents/CodeResources': {type:'file', macho:false, sha256:'ticket'},
    'Contents/_CodeSignature/CodeResources': {type:'file', macho:false, sha256:'resources'},
    'Contents/Resources/release.json': {type:'file', macho:false, sha256:'release'},
    'Contents/Resources/笔记.md': {type:'file', macho:false, sha256:'notes'},
    'Contents/Frameworks/Current': {type:'link', target:'A'}
  }}
  verifyArchiveCopy(sealed, structuredClone(sealed))
  for (const path of Object.keys(sealed.entries)) {
    const broken = structuredClone(sealed)
    if (broken.entries[path].type === 'link') broken.entries[path].target = 'B'
    else broken.entries[path].sha256 = 'other'
    assert.throws(() => verifyArchiveCopy(sealed, broken), /Changed in signed ZIP/)
    delete broken.entries[path]
    assert.throws(() => verifyArchiveCopy(sealed, broken), /Missing from signed ZIP/)
    assert.throws(() => verifyArchiveCopy(broken, sealed), /Added in signed ZIP/)
  }
})
