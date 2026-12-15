import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {createRequire} from 'node:module'
import {dirname,join,resolve} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'

const core=process.env.EDUWORK_CORE_ROOT
const runtime=process.env.EDUWORK_TEST_RUNTIME
const ids=['ecnu-aiconsole','ecnu-feedback','ecnu-cloud','ecnu-platform']
const json=async path=>JSON.parse(await readFile(path,'utf8'))
const edition=await json(new URL('../distribution.json',import.meta.url))

test('campus defaults include points without silently changing account authorization', {skip:!core}, async()=>{
  const {pluginConfigurationDefaults}=await import(pathToFileURL(join(core,'dsh-host/configuration-documentation.mjs')))
  const metadata=await json(new URL('../desktop/configuration-options.json',import.meta.url))
  const defaults=pluginConfigurationDefaults([{insert:edition.plugins.map(({id,config})=>({id,config}))}],metadata)
  assert.deepEqual(defaults['ecnu-account-resources'].points, {
    profileID:'ecnu',modelBaseURL:'https://chat.ecnu.edu.cn/open/api/v1',workerBaseURL:'https://chat.ecnu.edu.cn/api/worker/v1',
  })
  assert.ok(!JSON.stringify(defaults).includes('additionalScopes'))
  const {effectiveDisabledSkills,skillToggleSettings}=await import(pathToFileURL(join(core,'dsh-plugins/skill-settings-native/lib/policy.js')))
  const {loadUserConfig}=await import(pathToFileURL(join(core,'dsh-host/user-config.mjs')))
  const seed=loadUserConfig(fileURLToPath(new URL('../desktop/eduwork.jsonc',import.meta.url)))
  assert.deepEqual({...seed.pluginConfig['ecnu-account-resources'].points},defaults['ecnu-account-resources'].points)
  const settings=seed.pluginConfig['eduwork-skill-settings']
  assert.ok(effectiveDisabledSkills(settings).has('ecnu-aiconsole'))
  assert.ok(!effectiveDisabledSkills({...settings,...skillToggleSettings(settings,'ecnu-aiconsole',true)}).has('ecnu-aiconsole'))
  const {mergeConfigurationDefaults}=await import(pathToFileURL(join(core,'dsh-host/configuration-documentation.mjs')))
  const upgraded=mergeConfigurationDefaults({plugins:defaults},{plugins:{'ecnu-account-resources':{profileIDs:['ecnu']}}})
  assert.deepEqual(upgraded.plugins['ecnu-account-resources'].points,defaults['ecnu-account-resources'].points)
  // The old JSONC empty array is indistinguishable from an explicit preference.
  // Preserve it; do not claim that upgrading silently changes Skill settings.
  const old=mergeConfigurationDefaults({plugins:{'eduwork-skill-settings':settings}},{plugins:{'eduwork-skill-settings':{defaultDisabled:[]}}})
  assert.deepEqual(old.plugins['eduwork-skill-settings'].defaultDisabled,[])
})

test('school desktop offers manual reporting on install and upgrade, preserving explicit opt-out', {skip:!core}, async t=>{
  const {pluginConfigurationDefaults}=await import(pathToFileURL(join(core,'dsh-host/configuration-documentation.mjs')))
  const {ConfigurationFile}=await import(pathToFileURL(join(core,'dsh-host/configuration-file.mjs')))
  const {loadUserConfig}=await import(pathToFileURL(join(core,'dsh-host/user-config.mjs')))
  const {configuration}=await import('../plugins/ecnu-platform/lib/core.js')
  const fields=await json(new URL('../desktop/configuration-options.json',import.meta.url))
  const id='ecnu-platform'
  const plugin=edition.plugins.find(row=>row.id===id)
  const plugins=pluginConfigurationDefaults([{insert:[plugin]}],fields)
  assert.equal(plugins[id].diagnosticReports,true)
  assert.equal(fields['plugins.ecnu-platform.diagnosticReports'][1],true)
  const root=await mkdtemp(join(tmpdir(),'ecnu-report-defaults-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  for(const [label,previous,expected] of [['fresh',null,true],['upgrade',{announcements:false},true],['opt-out',{diagnosticReports:false},false]]){
    const path=join(root,label+'.jsonc')
    const file=new ConfigurationFile(path,join(root,label),{fields,defaults:{plugins}})
    await file.open()
    if(previous===null)await file.initialize({schemaVersion:1})
    else await writeFile(path,JSON.stringify({schemaVersion:1,plugins:{[id]:previous}}))
    await file.document()
    const settings=loadUserConfig(path).pluginConfig[id]
    assert.equal(configuration(settings).diagnosticReports,expected,label)
    if(label==='upgrade')assert.equal(settings.announcements,false)
    const saved=await readFile(path,'utf8')
    await file.document()
    assert.equal(await readFile(path,'utf8'),saved,label+' remains stable after documenting again')
  }
})

test('assembled campus services are active by default and respect native disable preferences', {skip:!core||!runtime},async()=>{
  const require=createRequire(join(resolve(runtime),'package.json'))
  const boot=await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-app-boot')))
  const {loadDistributionBundleLayers}=await import(pathToFileURL(join(core,'scripts/distribution-config-patches.mjs')))
  const product=dirname(resolve(runtime)),identity=await json(join(product,'assembly.json'))
  const layers=await loadDistributionBundleLayers(runtime,identity.bundles,boot)
  const composition=await json(join(product,'composition.json'))
  const policy=await json(join(runtime,'node_modules/@deepseek-ai/dsh-desktop-host/lib/distribution-policy.patch.json'))
  const flatten=rows=>rows.flatMap(row=>row.group?flatten(row.config):[row])
  const rows=flatten(boot.composeEntries([...layers,composition,policy]))
  for(const id of ids){
    const entries=rows.filter(row=>row.id===id)
    assert.equal(entries.length,1,id+' installed exactly once')
    assert.notEqual(entries[0].disabled,true,id+' must be active without a fixture enable patch')
    assert.ok(!edition.retiredPluginIds.includes(id),id+' must remain enableable')
    const name='@chatecnu-work/dsh-'+id
    const module=await import(pathToFileURL(require.resolve(name)))
    assert.ok(module.default||module.apply,name+' actual Host module is importable')
  }
  const disabled=flatten(boot.composeEntries([...layers,composition,ids.map(id=>({id,disabled:true})),policy]))
  for(const id of ids) assert.equal(disabled.find(row=>row.id===id).disabled,true,id+' explicit opt-out must remain effective')
  assert.notEqual(rows.find(row=>row.id==='ecnu-account-resources').disabled,true)
  assert.notEqual(rows.find(row=>row.id==='chatecnu-campus-search').disabled,true)
  assert.match(await readFile(join(product,'skills/ecnu-aiconsole/SKILL.md'),'utf8'),/name: ecnu-aiconsole/)
  const settings=rows.find(row=>row.id==='eduwork-skill-settings').config
  const {effectiveDisabledSkills}=await import(pathToFileURL(require.resolve('@chatecnu-work/dsh-skill-settings-native/policy')))
  assert.ok(effectiveDisabledSkills(settings).has('ecnu-aiconsole'))
})

test('upgrading disabled deployment defaults enables campus entries without rewriting user preferences', {skip:!core||!runtime},async t=>{
  const require=createRequire(join(resolve(runtime),'package.json'))
  const boot=await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-app-boot')))
  const {writeNativeProfile}=await import(pathToFileURL(join(core,'dsh-host/native-profile.mjs')))
  const {mergeDistributionConfigPatches}=await import(pathToFileURL(join(core,'scripts/distribution-config-patches.mjs')))
  const patches=mergeDistributionConfigPatches([{insert:edition.plugins.map(({id,name,config})=>({id,name,config}))}],edition.patches,boot.composeEntries)
  const old=[...patches,...ids.map(id=>({id,disabled:true}))]
  const root=await mkdtemp(join(tmpdir(),'ecnu-campus-upgrade-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  for(const [label,preferences] of [['fresh',null],['old-defaults',[]],['explicit-off',[{id:'ecnu-cloud',disabled:true}]],['explicit-on',[{id:'ecnu-cloud',disabled:false}]]]){
    const profile=join(root,label),options={profile,bundles:[]}
    if(preferences!==null){
      await writeNativeProfile({...options,patches:old})
      await writeFile(join(profile,'cordis.patch.yml'),JSON.stringify(preferences))
    }
    await writeNativeProfile({...options,patches})
    const generated=await json(join(profile,'node_modules/@eduwork/generated-profile/cordis.patch.yml'))
    const saved=await readFile(join(profile,'cordis.patch.yml'),'utf8').catch(error=>{if(error.code==='ENOENT')return '[]';throw error})
    assert.deepEqual(JSON.parse(saved),preferences??[],label+' must preserve explicit preferences')
    const rows=boot.composeEntries([generated,JSON.parse(saved)])
    for(const id of ids)assert.equal(rows.find(row=>row.id===id).disabled===true,label==='explicit-off'&&id==='ecnu-cloud',label+': '+id)
  }
})
