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

test('both validated vendor apps keep their identity while unrelated names stay in both signing queues', async () => {
  const { schoolSigningInputs, captureRoots } = await import('../release/macos-signing/capture.mjs')
  const rows = ['darwin-x64','darwin-arm64'].map((platform,i) => {
    const bundle = String(i).repeat(64)
    const path = 'node_modules/@deepseek-ai/dsh-cua-macos/native/bin/'+platform+'/'+bundle+'/DSH Computer Use.app'
    return { platform, bundle, path, helper:'a'.repeat(64), owner:'b'.repeat(64), teamId:'AB12345678' }
  })
  const roots = captureRoots(rows), alias = 'Contents/Other/DSH Computer Use.app'
  const other = [alias+'/Contents/MacOS/test',roots[0]+'.other/test','Contents/Resources/app/lib/native/darwin-x64/frame-forwarding.node']
  const inventory = { bundles:[...roots,alias], binaries:[...other,...roots.flatMap(root => [
    root+'/Contents/MacOS/dsh-cua-native',root+'/Contents/Helpers/dsh-app-cast-helper'])] }
  assert.deepEqual(schoolSigningInputs(inventory,rows),{binaries:other,bundles:[alias]})
  assert.deepEqual(schoolSigningInputs(inventory,[]),inventory)
  assert.throws(()=>captureRoots(rows.slice(1)))
  assert.throws(()=>captureRoots([rows[0],rows[0]]))
  assert.throws(()=>captureRoots([{...rows[0],path:'../other'},rows[1]]))
  assert.throws(()=>schoolSigningInputs({...inventory,binaries:inventory.binaries.slice(0,-1)},rows))
})
