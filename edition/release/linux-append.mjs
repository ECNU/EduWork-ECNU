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

const repo = 'ECNU/EduWork-ECNU', version = '0.5.1', tag = 'v' + version
const releaseId = 504162524, commit = '613780cb39f6c0144076029f481ad092831dd925'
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
  assert.equal(sha(release.body), 'ea4fe68dd7a1e870e92495433542fbcdaed4f785130e1c6578dab75588c9df2c')
  const old = release.assets.filter(a => !expected.has(a.name))
  const index = old.map(a => [a.id, a.name, a.size, a.digest]).sort((a, b) => a[0] - b[0])
  assert.equal(index.length, 28)
  assert.equal(sha(JSON.stringify(index)), 'fecf7eb35d4e84cf459d3588d7a5be447986ebc05a98543ce8668c24f814b9e5')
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
  assert.equal(id, '52755736315')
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
  assert.equal(proof.sourceIdentity.edition.receiptSHA256, 'd12da00a2fe134637a476df74725ac4819b5d01552f2531ebfcc9d6211356841')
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
  assert.equal(size, 352139768)
  assert.equal(digest, '26b88d4ca03abe209f448293c9fb4741c359b7b20c6970d56621112fe886d80f')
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
