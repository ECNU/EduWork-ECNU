// electron-builder custom sign hook. The candidate job exports the real
// uninstaller for the same reviewed inner signing round as the app binaries.
// The packaging job consumes those verified bytes. The containing installer
// is signed separately after NSIS has finished writing it.
const assert = require('node:assert/strict')
const { basename, dirname, resolve, join } = require('node:path')
const { copyFile, writeFile, readFile } = require('node:fs/promises')
const { COPYFILE_EXCL } = require('node:fs').constants

// electron-userland/electron-builder-binaries 7zip@1.0.0, 7zip-win-x64.tar.gz
// SHA256 be071f15bd6da2f78fe81c6ddef2009b0c4d8a51f36b780cb806c7e6df95e1b3
// Only this embedded helper is accepted, never the shared builder cache.
const toolSHA256='223b873c50380fe9a39f1a22b6abf8d46db506e1c08d08312902f6f3cd1f7ac3'
const digest=async file=>require('node:crypto').createHash('sha256').update(await readFile(file)).digest('hex')
module.exports = async function sign({path, hash}) {
  const { EW_NSIS_EXE: installer, EW_NSIS_UNINSTALLER: input, EW_NSIS_STAGE: stage }=process.env
  assert.equal(hash,'sha256')
  assert(['capture','embed'].includes(stage))
  const tool=join(dirname(dirname(resolve(installer))),'installer-project','.nsis-directory-installer','7za.exe')
  // The UI DLL is compiled from pinned DSH sources. Like the uninstaller,
  // carry the exact accepted candidate through the inner round. A later
  // compiler invocation can produce a different linker timestamp.
  const frame=join(dirname(tool),'window-frame.dll')
  if(resolve(path)===frame) {
    const approved=join(dirname(input),'window-frame.dll')
    if(stage==='capture') {
      const compiled=join(dirname(dirname(tool)),'installer-ui','window-frame.dll')
      assert.equal(await digest(frame),await digest(compiled),'Unexpected installer UI helper')
      await copyFile(frame,approved,COPYFILE_EXCL)
    } else {
      const expected=process.env.EW_NSIS_FRAME_SHA256
      assert.match(expected,/^[a-f0-9]{64}$/)
      assert.equal(await digest(approved),expected)
      await copyFile(approved,frame)
      assert.equal(await digest(frame),expected)
    }
    await writeFile(approved+'.'+stage,'ok',{flag:'wx'})
    return
  }
  if(resolve(path)===tool) {
    assert.equal(await digest(tool),toolSHA256,'Unexpected 7za input')
    const approved=join(dirname(input),'7za.exe')
    if(stage==='capture') {
      await copyFile(tool,approved,COPYFILE_EXCL)
      assert.equal(await digest(approved),toolSHA256)
    } else {
      const expected=process.env.EW_NSIS_TOOL_SHA256
      assert.match(expected,/^[a-f0-9]{64}$/)
      assert.notEqual(expected,toolSHA256)
      assert.equal(await digest(approved),expected)
      await copyFile(approved,tool)
      assert.equal(await digest(tool),expected)
    }
    await writeFile(approved+'.'+stage,'ok',{flag:'wx'})
    return
  }
  assert.equal(dirname(resolve(path)),dirname(resolve(installer)))
  if (resolve(path) === resolve(installer)) return
  assert.equal(basename(path),basename(installer,'exe')+'__uninstaller.exe')
  if(stage==='capture') await copyFile(path,input,COPYFILE_EXCL)
  else await copyFile(input,path)
  await writeFile(input+'.'+stage,'ok',{flag:'wx'})
}
module.exports.toolSHA256=toolSHA256
