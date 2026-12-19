import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { installerPolicy, feedURL, setupFile, uninstaller } from './installed-id.mjs'

export async function validateInstalledFeed(directory, receipt) {
  const {version,signedInstaller: result}=receipt
  const policy=installerPolicy(version)
  if(!policy) {
    assert.equal(result,undefined)
    return []
  }
  assert.equal(result.version,version)
  assert.equal(result.feedURL,feedURL)
  assert.equal(result.channel,policy.channel)
  const {installation}=result
  assert.equal(installation.installedLaunch,'passed')
  assert.equal(installation.uninstall,'passed')
  assert.equal(installation.uninstallerSHA256,receipt.signing.files.find(f=>f.path===uninstaller).sha256)
  assert(Number.isSafeInteger(installation.files) && installation.files>0)
  const file=setupFile(version)
  assert.deepEqual(result.files.map(d=>d.name),[file,file+'.blockmap',policy.metadata])
  const signed=receipt.signing.files.find(f=>f.path===file)
  assert.deepEqual(result.files[0],{name:file,bytes:signed.bytes,sha256:signed.sha256})
  const hash=createHash('sha512')
  for await(const chunk of createReadStream(join(directory,file)))hash.update(chunk)
  const sha512=hash.digest('base64')
  const meta=JSON.parse(await readFile(join(directory,policy.metadata),'utf8'))
  const releaseDate=new Date(meta.releaseDate).toISOString()
  assert.deepEqual(meta,{version,files:[{url:file,size:signed.bytes,sha512}],path:file,sha512,releaseDate})
  const map=JSON.parse(gunzipSync(await readFile(join(directory,file+'.blockmap')),{maxOutputLength:32*1024*1024}))
  assert.equal(map.version,'2')
  assert.equal(map.files.length,1)
  const [row]=map.files
  assert.equal(row.offset,0)
  assert.equal(row.checksums.length,row.sizes.length)
  assert(row.sizes.every(n=>Number.isSafeInteger(n)&&n>0))
  assert.equal(row.sizes.reduce((a,b)=>a+b,0),signed.bytes)
  return result.files
}
