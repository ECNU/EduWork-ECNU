// electron-builder custom sign hook. The candidate job exports the real
// uninstaller for the same reviewed inner signing round as the app binaries.
// The packaging job consumes those verified bytes. The containing installer
// is signed separately after NSIS has finished writing it.
const assert = require('node:assert/strict')
const { basename, dirname, resolve } = require('node:path')
const { copyFile, writeFile } = require('node:fs/promises')
const { COPYFILE_EXCL } = require('node:fs').constants

module.exports = async function sign({path, hash}) {
  const { EW_NSIS_EXE: installer, EW_NSIS_UNINSTALLER: input, EW_NSIS_STAGE: stage }=process.env
  assert.equal(hash,'sha256')
  assert.equal(dirname(resolve(path)),dirname(resolve(installer)))
  if (resolve(path) === resolve(installer)) return
  assert.equal(basename(path),basename(installer,'exe')+'__uninstaller.exe')
  assert(['capture','embed'].includes(stage))
  if(stage==='capture') await copyFile(path,input,COPYFILE_EXCL)
  else await copyFile(input,path)
  await writeFile(input+'.'+stage,'ok',{flag:'wx'})
}
