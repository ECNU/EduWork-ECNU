// Additive delivery for the already public school preview. Never edit its tag,
// body or existing binaries. A partial retry can only finish the same two files.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, readdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = 'ECNU/EduWork-ECNU', version = '0.5.0-dev.20261225.1', tag = 'v' + version
const releaseId = 497064170, commit = 'e01eea4e2a10559cf23f6bc43da7042e7fbe3fe8'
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
  assert.equal(release.prerelease, true)
  assert(release.published_at)
  assert.equal(sha(release.body), 'b62d39dc664fe84495a60fc7ce5cbbc683a64f2f43c2df3ca18323bcecd0ab02')
  const old = release.assets.filter(a => !expected.has(a.name))
  const index = old.map(a => [a.id, a.name, a.size, a.digest]).sort((a, b) => a[0] - b[0])
  assert.equal(index.length, 26)
  assert.equal(sha(JSON.stringify(index)), '9cd943b8b38dd45baccfeb5bb9036917c5cfd414c873bf3639e4aee683656d08')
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
  assert.equal(id, '51719368752')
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
  assert.equal(proof.sourceIdentity.edition.receiptSHA256, '83d6e3338ae014aaa7661a33c00afc13ba0669bd083bd3ee6bddab20747fb4ab')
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
  assert.equal(size, 346991096)
  assert.equal(digest, '7d8630dd6ad0c15df7afc2c29a3b1aad6626426c9f8fc5f81387cbdd64be49da')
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
  console.log(JSON.stringify({ releaseId, head, candidate: id, name, digest, size, originalAssets: 26 }))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
