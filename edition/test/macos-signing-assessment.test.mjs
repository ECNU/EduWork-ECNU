import test from 'node:test'
import assert from 'node:assert/strict'
import {assessArchive, findings} from '../release/macos-signing/assessment.mjs'

const file = 'Contents/Resources/Foo Bar/1.md'
const extracted = {entries:{[file]:{}}, bundles:['Contents/Frameworks/Helper.app']}

test('only known sealed paths and bounded error identifiers leave the runner', () => {
  const result = findings([
    'resource modified: /tmp/my-user/test.app/'+file+' errSecCSBadResource',
    'missing: Contents/private-data.txt',
    'resource: '+file+'.secret',
    'unrelated /private/path password=XYZ',
  ].join('\n'),extracted.entries)
  assert.deepEqual(result, {paths:[file],categories:['resource modified','errSecCSBadResource']})
  assert.deepEqual(findings('invalid: '+file+'.backup',extracted.entries).paths,[])
})

test('the final app still must pass spctl, no probes on success', async () => {
  let seen = 0
  await assessArchive({app:'app',extracted,command:async(_,bin,args)=>{
    seen++
    assert.equal(bin,'/usr/sbin/spctl')
    assert.deepEqual(args,['--assess','--type','execute','--verbose=4','app'])
  }, inspect:assert.fail, save:assert.fail})
  assert.equal(seen,1)
})

test('passing diagnostics and failed diagnostic writes both preserve a Gatekeeper error', async () => {
  const failure = new Error('Gatekeeper failed')
  let receipt
  const options = {app:'app',extracted,command:async()=>{throw failure},inspect:async()=>({status:0})}
  await assert.rejects(assessArchive({...options,save:r=>{receipt=r}}),e=>e===failure)
  assert.equal(receipt.distribution.status,0)
  assert.equal(receipt.bundleCount,2)
  assert.deepEqual(receipt.failedChecks,[])
  await assert.rejects(assessArchive({...options,save:()=>{throw new Error('disk')}}),e=>e===failure)
})
