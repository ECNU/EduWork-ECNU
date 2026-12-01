import assert from 'node:assert/strict'
import test from 'node:test'
import { conversationEntries } from '../src/conversation-entries.js'

function fixture() {
  return {
    cloudRows: [
      { conversationID: 'cloud', title: '云端', updatedAt: 10, projectID: null },
      { conversationID: 'continued', title: '云端旧标题', updatedAt: 20, projectID: null },
      { conversationID: 'project-cloud', title: '项目云端', updatedAt: 25, projectID: 'p' },
    ],
    bindings: [{ conversationID: 'continued', sessionID: 'imported', workspaceID: 'extra', projectID: null }],
    projectSessions: [{ projectKey: 'notebook', workspaceID: 'project', sessionID: 'project-local' }],
    workspaceBindings: [{ projectKey: 'notebook', workspaceID: 'project' }],
    workspaces: [
      { workspaceId: 'default', title: 'default-workspace', sessionIds: ['ordinary', 'blank', 'archived'] },
      { workspaceId: 'extra', title: '另一个工作区', sessionIds: ['imported', 'unrelated'] },
      { workspaceId: 'project', title: '项目工作区', sessionIds: ['project-local', 'ordinary-in-project'] },
    ],
    sessions: { 'ordinary-in-project': {title: '工作区无关本地会话', updatedAt: 100}, ordinary: { title: '普通本地', updatedAt: 30 }, blank: { blank: true }, archived: { title: '已归档', updatedAt: 100 }, imported: { title: '本地新标题', updatedAt: 50 }, unrelated: { title: '不相关', updatedAt: 80 }, 'project-local': { title: '项目本地', updatedAt: 40 } },
    archived: ['archived'],
  }
}
test('ordinary ChatECNU list includes cloud chats and their continuations, excluding ordinary local sessions', () => {
  const entries = conversationEntries(fixture())
  assert.deepEqual(entries.map(row => [row.title, row.kind]), [['本地新标题', 'continued'], ['云端', 'cloud']])
  assert.equal(entries[0].cloud.title, '云端旧标题')
})
test('project list contains only its cloud conversations and explicit local origins; imported duplicates collapse', () => {
  const input = fixture()
  input.bindings.push({ conversationID: 'project-cloud', sessionID: 'project-local', workspaceID: 'project', projectID: 'p' })
  const entries = conversationEntries({ ...input, project: { projectKey: 'notebook', projectID: 'p' } })
  assert.deepEqual(entries.map(row => [row.title, row.kind]), [['项目本地', 'continued']])
})
test('an unbound project does not borrow any local workspace and a legacy notebook can show explicitly created local project chats', () => {
  const input = fixture()
  assert.deepEqual(conversationEntries({ ...input, workspaceBindings: [], project: { projectKey: 'notebook', projectID: 'p' } }).map(row => row.kind), ['cloud'])
  assert.deepEqual(conversationEntries({ ...input, project: { projectKey: 'notebook', projectID: null } }).map(row => row.title), ['项目本地'])
})
test('missing or moved local continuations are not claimed as valid; archived continuations do not reappear as cloud duplicates', () => {
  const input = fixture()
  input.workspaces[1].sessionIds = ['unrelated']
  assert.equal(conversationEntries(input).find(row => row.cloud?.conversationID === 'continued').kind, 'cloud')
  input.archived.push('imported')
  assert(!conversationEntries(input).some(row => row.cloud?.conversationID === 'continued'))
})
test('a continuation outside the loaded cloud page remains visible once, while unrelated extra-workspace sessions stay out', () => {
  const input = fixture()
  input.cloudRows = []
  const entries = conversationEntries(input)
  assert.deepEqual(entries.map(row => row.title), ['本地新标题'])
})
test('a default workspace bound to a project is not mixed into ordinary local chats', () => {
  const input = fixture()
  input.workspaceBindings.push({ projectKey: 'other-project', workspaceID: 'default' })
  assert(!conversationEntries(input).some(row => row.sessionID === 'ordinary'))
})

test('local-only sessions never populate ChatECNU, even when the cloud list is empty', () => {
  const input = fixture()
  assert.deepEqual(conversationEntries({ ...input, cloudRows: [], bindings: [] }), [])
  // The projection must not remove or move the underlying local sessions.
  assert.deepEqual(input.workspaces[0].sessionIds, ['ordinary', 'blank', 'archived'])
  assert.equal(input.sessions.ordinary.title, '普通本地')
})

test('project detail includes explicit local origins while excluding unrelated sessions in the same workspace', () => {
  const input = fixture()
  const entries = conversationEntries({ ...input, project: { projectKey: 'notebook', projectID: 'p' } })
  assert.deepEqual(entries.map(row => [row.title, row.kind]), [['项目本地', 'local'], ['项目云端', 'cloud']])
})


test('old local sessions without provenance remain outside project lists, even in its bound workspace', () => {
  const input = fixture(), before = structuredClone(input)
  assert.deepEqual(conversationEntries({ ...input, projectSessions: [], project: { projectKey: 'notebook', projectID: 'p' } }).map(x => x.title), ['项目云端'])
  assert.deepEqual(input, before)
})
test('local origin cannot claim a different project, moved session, archived session or replacement workspace', () => {
  const input = fixture(), project = { projectKey: 'notebook', projectID: 'p' }
  for (const patch of [
    { projectSessions: [{ projectKey: 'other', workspaceID: 'project', sessionID: 'project-local' }] },
    { projectSessions: [{ projectKey: 'notebook', workspaceID: 'extra', sessionID: 'project-local' }] },
    { archived: ['project-local'] },
    { workspaceBindings: [{ projectKey: 'notebook', workspaceID: 'extra' }] },
  ]) assert.deepEqual(conversationEntries({ ...input, ...patch, project }).map(x => x.kind), ['cloud'])
})
