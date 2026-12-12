import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {readConfiguration,renderConfiguration} from '../core/dsh-host/configuration-file.mjs'
const root=process.argv[2],stage=process.argv[3]
const file=join(root,'config','eduwork.jsonc')
const before=await readConfiguration(file)
assert.equal(typeof before.text,'string')
const next=structuredClone(before.value)
next.desktop={...next.desktop,closeAction:'exit'}
if(stage==='seed'){
  assert.ok(next.organizations.some(org=>org.id==='ecnu'),'Expected active signed school configuration')
  const state=JSON.parse(await readFile(join(root,'data/configuration/state.json'),'utf8'))
  assert.ok(state.initialized && state.defaults?.key && !state.trial,'School configuration not committed')
  next.features={...next.features,maxConcurrentRequests:2}
} else assert.equal(stage,'prepare-close')
await writeFile(file,renderConfiguration(before.text,next),'utf8')
