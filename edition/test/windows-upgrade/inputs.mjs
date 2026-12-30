import assert from 'node:assert/strict'
import {readFile, readdir, unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readReviewedRelease, releaseAPI} from '../../release/macos-signing/github.mjs'
import {coreRoot, editionRoot, verifyCheckout} from '../../release/windows-signing/core.mjs'
import {validateSignedFiles} from '../../release/windows-signing/files.mjs'
import {hasWindowsInstaller, setupFile} from '../../release/windows-signing/installed-id.mjs'
import {localSigningPolicy, signingGitHub} from '../../release/windows-signing/io.mjs'
import {run} from '../../release/windows-signing/util.mjs'

const repository = 'ECNU/EduWork-ECNU'
const read = async file => JSON.parse(await readFile(file, 'utf8'))

export function checkedAsset(plan, name) {
  const matches = plan.assets.filter(asset => asset.name === name)
  assert.equal(matches.length, 1, 'Expected one reviewed asset: ' + name)
  const [asset] = matches
  assert(Number.isSafeInteger(asset.id) && asset.id > 0)
  assert(Number.isSafeInteger(asset.size) && asset.size > 0)
  assert.match(asset.digest, /^sha256:[0-9a-f]{64}$/)
  return asset
}

export function checkFiles(plan, files, receipt, finalRun) {
  assert.equal(receipt.coreCommit, plan.coreCommit)
  assert.equal(receipt.editionCommit, plan.editionCommit)
  assert.equal(receipt.signing.sourceRun, plan.sourceRun)
  assert.equal(receipt.signing.finalRun, finalRun)
  assert.equal(receipt.version, plan.version)
  for (const file of files) {
    const name = file.name === 'release-receipt.json' ? 'windows-release-receipt.json' : file.name
    const asset = checkedAsset(plan, name)
    assert.equal(asset.size, file.bytes, name)
    assert.equal(asset.digest, 'sha256:' + file.sha256, name)
  }
}

async function verifySetup(file, policy) {
  const script = [
    "$ErrorActionPreference='Stop'",
    '$s=Get-AuthenticodeSignature -LiteralPath $env:QA_SETUP',
    'if ($s.Status -ne "Valid" -or !$s.TimeStamperCertificate -or $s.SignerCertificate.Thumbprint -cne $env:QA_CERT) {throw "Installer signature mismatch"}'
  ]
  await run('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script.join(';')], {
    env: {...process.env, QA_SETUP: file, QA_CERT: policy.thumbprint}
  })
}

// Only the Windows files are used. Their immutable IDs and digests are already
// reviewed with the Mac signing inputs, including after Mac assets are replaced.
export async function prepare({root, scenario, from, record}) {
  const token = process.env.GITHUB_TOKEN
  delete process.env.GITHUB_TOKEN
  const github = signingGitHub(repository, token)
  const release = releaseAPI(token)
  const policy = await localSigningPolicy(editionRoot)
  const lock = await read(join(editionRoot, 'core.lock.json'))
  await verifyCheckout(coreRoot(), lock.commit)
  // A stable release sorts after its own dev builds, even though its name is shorter.
  const {compareVersions} = await import(pathToFileURL(join(coreRoot(), 'dsh-host/content-update-protocol.mjs')))
  const version = process.env.TARGET_VERSION || (await readdir(join(editionRoot, 'edition/release/macos-signing/inputs')))
    .map(name => name.replace(/\.json$/, '')).filter(hasWindowsInstaller)
    .sort(compareVersions).at(-1)
  assert.equal(version, '0.5.1', 'Only a signed candidate for this exact stable version is eligible')
  assert(hasWindowsInstaller(version))
  if (scenario === 'migrate') assert.equal(from, version)
  else assert(compareVersions(version, from) > 0)
  const plan = await readReviewedRelease(version)
  assert.equal(plan.repository, repository)
  assert.equal(plan.coreCommit, lock.commit)
  let finalRun = process.env.FINAL_RUN
  if (!finalRun) {
    const recent = await github.request('/actions/artifacts?name=windows-release&per_page=100')
    const found = recent.artifacts.filter(a => !a.expired && a.name === 'windows-release' && a.workflow_run.head_sha === plan.editionCommit)
    assert.equal(found.length, 1, 'Specify the signing run explicitly for this candidate')
    finalRun = String(found[0].workflow_run.id)
  }
  assert.match(finalRun, /^[1-9]\d+$/)
  await github.signingRun(finalRun, plan.editionCommit)
  const artifact = await github.artifact(finalRun, 'windows-release')
  record('candidate', {version, from, finalRun, source: plan.editionCommit, core: plan.coreCommit, artifact})
  const archive = join(root, 'signed.zip'), directory = join(root, 'signed')
  await github.download(artifact, archive, directory)
  const {receipt, files} = await validateSignedFiles(directory, {repository, version, commit: plan.editionCommit, policy})
  checkFiles(plan, files, receipt, finalRun)
  await unlink(archive)
  const setup = join(directory, setupFile(version))
  await verifySetup(setup, policy)
  if (scenario === 'migrate') {
    // The full signed archive and Setup were checked against the same
    // reviewed release and signing run above. Never use a previous ZIP here.
    const oldZip = join(directory, receipt.asset.name)
    record('verified-same-version', {zip: receipt.asset.name, version, candidateFiles: files.length})
    return {core: coreRoot(), version, from, setup, oldZip}
  }
  const installed = scenario === 'installed' || scenario === 'chain'
  async function baseline(from) {
    const old = await readReviewedRelease(from)
    const published = await github.request('/releases/' + old.releaseId)
    assert.equal(published.draft, false)
    assert.equal(published.tag_name, 'v' + from)
    const name = installed ? setupFile(from) : 'EduWork-ECNU-' + from + '-windows-x64-electron.zip'
    const asset = checkedAsset(old, name)
    const live = checkedAsset(published, name)
    assert.equal(live.id, asset.id)
    assert.equal(live.digest, asset.digest)
    const original = join(root, name)
    await release.download(asset, original)
    if (installed) await verifySetup(original, policy)
    record('verified', {name, digest: asset.digest, candidateFiles: files.length})
    return original
  }
  const original = await baseline(from)
  let intermediate
  if (scenario === 'chain') {
    assert.equal(from, '0.4.16')
    intermediate = await baseline('0.5.0')
  }
  return {core: coreRoot(), version, from, setup, intermediate, [installed ? 'oldSetup' : 'oldZip']: original,
    portableSetup: join(directory, receipt.setupExecutable.name), zip: join(directory, receipt.asset.name)}
}
