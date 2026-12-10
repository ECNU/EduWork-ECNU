import assert from 'node:assert/strict'
import {copyFile,mkdir,readFile,writeFile,stat} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {assembleWindows} from '../core/dsh-electron/scripts/assemble-windows.mjs'
import {packWindowsRelease} from '../core/scripts/pack-windows-release.mjs'
const ws=resolve(process.env.RUNNER_TEMP,'ew-candidate')
const read=async p=>JSON.parse(await readFile(p,'utf8'))
const parent=await read(join(ws,'publish/release-receipt.json'))
assert.equal(parent.coreCommit,'25bdd36908a7662e47181f3a232ef8e25b46bfae')
assert.equal(parent.editionCommit,'70dc524c62718732992cead911a683a28c0ba270')
assert.equal(parent.distribution,'eduwork-chatecnu')
assert.equal(parent.version,process.env.QA_VERSION)
assert.equal(parent.passed,true)
const inputs=await read(join(ws,'inputs/inputs.json'))
const candidate=resolve(process.env.RUNNER_TEMP,'qa-bridge-payload','electron-candidate')
const output=resolve(process.env.RUNNER_TEMP,'qa-bridge')
await mkdir(output)
await assembleWindows({product:join(ws,'product'),shellBuild:join(ws,'shell'),electronRuntime:join(ws,'electron/runtime'),node:inputs.node,output:candidate,version:parent.version,portableMigration:true})
const meta=await read(join(candidate,'resources/app/eduwork.desktop.json'))
assert.equal(meta.portableMigration,true)
const stock=join(ws,'desktop/electron-candidate')
const original=await read(join(stock,'resources/app/eduwork.desktop.json'))
assert.deepEqual(meta,{...original,portableMigration:true})
for(const exe of ['EduWork.exe','ChatECNU-Work.exe']) await copyFile(join(stock,exe),join(candidate,exe))
const bootstrapPath=join(candidate,'resources/product/resources/desktop/publisher-bootstrap.json')
const bootstrap=await read(bootstrapPath)
assert.match(bootstrap.updates.manifestURL,/\/chatecnu-work\/releases-bridge\//)
bootstrap.updates.manifestURL=process.env.QA_FEED+'/development/latest-windows-amd64.json'
await writeFile(bootstrapPath,JSON.stringify(bootstrap,null,2)+'\n')
const name=parent.asset.name, file=join(output,name)
const packed=await packWindowsRelease({candidate,output:file,development:true,forUpdate:true})
const receipt={kind:'qa-experimental-ecnu-portable-bridge',version:parent.version,editionCommit:parent.editionCommit,coreCommit:parent.coreCommit,stockSHA256:parent.asset.sha256,asset:{name,bytes:(await stat(file)).size,sha256:packed.sha256}}
await writeFile(join(output,'experimental-bridge.json'),JSON.stringify(receipt,null,2))
