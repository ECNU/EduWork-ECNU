// Additive delivery for the already public school release. Never edit its tag,
// body or existing binaries. A partial retry can only finish the same two files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, readdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = 'ECNU/EduWork-ECNU', version = '0.5.2', tag = 'v' + version
const releaseId = 507241902, commit = '3092dfd996cded36f596c9c7e005874e88c9399a'
const name = 'EduWork-ECNU-' + version + '-linux-x86_64.AppImage'
const sha = data => createHash('sha256').update(data).digest('hex')
const json = async path => JSON.parse(await readFile(path, 'utf8'))
const gh = args => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })
const api = path => JSON.parse(gh(['api', 'repos/' + repo + '/' + path]))
export function validateRun(run, id, head) {
  assert.equal(String(run.id), id)
  assert.equal(run.repository.full_name, repo)
  assert.equal(run.path, '.github/workflows/linux-appimage.yml')
  assert.equal(run.head_branch, 'main')
  assert.equal(run.head_sha, head)
  assert.equal(run.event, 'workflow_dispatch')
  assert.equal(run.status, 'completed')
  assert.equal(run.conclusion, 'success')
}
export function validateRelease(release, expected, final = false) {
  assert.equal(release.id, releaseId)
  assert.equal(release.tag_name, tag)
  assert.equal(release.target_commitish, commit)
  assert.equal(release.draft, false)
  assert.equal(release.prerelease, false)
  assert(release.published_at)
  assert.equal(sha(release.body), 'e8d4250f3b5e071fe67314ac02ec51f326d6f6a30d548e66ded7bfa087735e3d')
  const old = release.assets.filter(a => !expected.has(a.name))
  const index = old.map(a => [a.id, a.name, a.size, a.digest]).sort((a, b) => a[0] - b[0])
  assert.equal(index.length, 28)
  assert.equal(sha(JSON.stringify(index)), 'c92bb1ab88092c9c0846836ee5263f2433ecd45f46f31d83b65720a21835f8b9')
  for (const [file, metadata] of expected) {
    const matches = release.assets.filter(a => a.name === file)
    if (!final && !matches.length) continue
    assert.equal(matches.length, 1)
    assert.equal(matches[0].state, 'uploaded')
    assert.equal(matches[0].size, metadata.size)
    assert.equal(matches[0].digest, 'sha256:' + metadata.digest)
  }
}

async function main() {
  const { GITHUB_REPOSITORY, GITHUB_REF, GITHUB_SHA: head, CANDIDATE: id } = process.env
  assert.equal(GITHUB_REPOSITORY, repo)
  assert.equal(GITHUB_REF, 'refs/heads/main')
  assert.equal(process.env.SCHOOL_VERSION, version)
  assert.equal(id, '53163784385')
  const run = api('actions/runs/' + id)
  // The product was built on main at the tag. The append workflow runs later.
  validateRun(run, id, commit)
  assert.equal(run.run_attempt, 1)
  const dir = await mkdtemp(join(tmpdir(), 'linux-delivery-'))
  gh(['run', 'download', id, '--repo', repo, '--name', 'school-linux-x64', '--dir', dir])
  assert.deepEqual((await readdir(dir)).sort(), [name, name + '.sha256', 'release-receipt.json', 'school.json'].sort())
  const proof = await json(join(dir, 'release-receipt.json')), school = await json(join(dir, 'school.json'))
  const lock = await json('core.lock.json')
  assert.equal(proof.editionCommit, commit)
  assert.equal(proof.sourceIdentity.edition.commit, commit)
  assert.equal(proof.sourceIdentity.edition.receiptSHA256, '1c6beefce2b715467854d537efe036eaf1f195ee452b4fc7ffe0af4b63f8450e')
  assert.equal(proof.coreCommit, lock.commit)
  assert.equal(proof.sourceIdentity.core.fileSetSHA256, lock.sourceFileSetSHA256)
  assert.equal(proof.version, version)
  assert.equal(proof.version.split('-')[0], lock.version)
  assert.equal(proof.platform, 'linux-x86_64')
  assert.equal(proof.passed, true)
  assert.equal(proof.automaticUpdates, false)
  assert.equal(proof.acceptance.passed, true)
  assert.deepEqual(proof.acceptance.sourceIdentity, proof.sourceIdentity)
  for (const key of ['startupAndHost', 'firstConfiguration', 'rendererSandbox', 'restrictedUserNamespaces'])
    assert.equal(proof.acceptance.checks[key].passed, true)
  assert.equal(school.firstRun, true)
  assert.deepEqual(school.sourceIdentity, proof.sourceIdentity)
  assert.deepEqual(school.results.map(r => r.component + '/' + r.channel).sort(),
    ['configuration/development', 'configuration/stable', 'skills/development', 'skills/stable'])
  const hasher = createHash('sha256')
  for await (const chunk of createReadStream(join(dir, name))) hasher.update(chunk)
  const digest = hasher.digest('hex'), size = (await stat(join(dir, name))).size
  assert.equal(size, 352147960)
  assert.equal(digest, 'a3cff5e3d7007df810f7db1a3732d85c2a4ef8bc4afb760b0749ff1c4ec0afb9')
  assert.deepEqual(proof.asset, { name, bytes: size, sha256: digest })
  assert.deepEqual(proof.acceptance.asset, { name, sha256: digest })
  const checksum = await readFile(join(dir, name + '.sha256'))
  assert.equal(checksum.toString(), digest + '  ' + name + '\n')
  const expected = new Map([[name + '.sha256', { digest: sha(checksum), size: checksum.length }], [name, { digest, size }]])
  for (const file of [...expected.keys(), null]) {
    assert.equal(api('commits/' + tag).sha, commit)
    assert.equal(api('commits/main').sha, head)
    const release = api('releases/tags/' + tag)
    validateRelease(release, expected, !file)
    if (file && !release.assets.some(a => a.name === file))
      gh(['release', 'upload', tag, join(dir, file), '--repo', repo])
  }
  console.log(JSON.stringify({ releaseId, head, candidate: id, name, digest, size, originalAssets: 28 }))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
