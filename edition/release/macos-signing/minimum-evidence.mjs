import assert from 'node:assert/strict'
import {readFile, readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {validateQualification} from './publication.mjs'

// A failed minimum-OS launch can upload a negative result before a successful
// re-run. Qualify the very same signed archive, never just the newest upload.
export async function readMinimumEvidence({github,run,arch,folder,receipt,plan,policy}) {
  assert(['arm64','x64'].includes(arch))
  const name='signed-macos15-'+arch
  const listing=await github.request('/actions/runs/'+run.id+'/artifacts?per_page=100')
  assert.equal(listing.total_count,listing.artifacts.length,'Incomplete artifact listing')
  const rows=listing.artifacts.filter(a=>a.name===name)
  assert(rows.length && rows.length<=run.run_attempt && rows.length<=10,'Unexpected qualification artifact count')
  assert.equal(new Set(rows.map(a=>a.id)).size,rows.length)
  const evidence=[], failed=[]
  for (const row of rows) {
    assert.equal(row.expired,false)
    assert.equal(row.workflow_run.id,run.id)
    assert.equal(row.workflow_run.head_sha,run.head_sha)
    assert(Number.isSafeInteger(row.id) && row.id>0)
    assert(Number.isSafeInteger(row.size_in_bytes) && row.size_in_bytes>0 && row.size_in_bytes<=8*1024*1024)
    assert.match(row.digest,/^sha256:[a-f0-9]{64}$/)
    const artifact={id:String(row.id),name,bytes:row.size_in_bytes,sha256:row.digest.slice(7)}
    const dir=folder+'-'+artifact.id
    await github.download(artifact,dir+'.zip',dir)
    const read=async file=>JSON.parse(await readFile(join(dir,file),'utf8'))
    const minimum=await read('macos15-result.json')
    const created=Date.parse(row.created_at)
    assert(Number.isFinite(created))
    if (minimum.passed===false) {
      assert.equal(minimum.arch,arch)
      assert.match(minimum.os,/^15\./)
      assert.equal(minimum.coreCommit,plan.coreCommit)
      assert.deepEqual(minimum.asset,receipt.asset)
      assert(!(await readdir(dir)).includes('signature-result.json'),'Conflicting failure evidence')
      failed.push({artifact,created})
      continue
    }
    const signature=await read('signature-result.json')
    validateQualification(receipt,minimum,signature,plan,policy,run,arch)
    evidence.push({artifact,minimum,signature,created})
  }
  assert.equal(evidence.length,1,'Expected one successful minimum-OS qualification')
  const [qualified]=evidence
  for(const old of failed)assert(old.created<qualified.created,'Failure not superseded by qualification')
  return {...qualified,superseded:failed.map(x=>x.artifact)}
}
