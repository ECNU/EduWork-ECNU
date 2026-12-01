import { createHash } from 'node:crypto'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

const id = z.string().min(1).max(256)
const input = z.object({ lease: z.string().uuid(), projectKey: id, workspaceID: id, sessionID: id }).strict()
export const projectSessionsDomain = defineDomain({ name: 'ecnu_cloud_project_sessions', version: 1, tables: {
  origins: domainTable(z.object({ scope: z.string().length(64), projectKey: id, workspaceID: id, sessionID: id }).strict()),
} })
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const fail = code => { throw Object.assign(new Error(code), { code }) }

/** Explicit local provenance; this record grants no knowledge access by itself. */
export function createProjectSessions(service) {
  let domain, closed = false
  const scope = c => hash([c.scope, service.config.workerBaseURL])
  const ready = service.ctx.storageDomain.open(projectSessionsDomain).then(value => { domain = value })
  void ready.catch(() => service.ctx.logger.warn('Local project session origins unavailable'))
  service.ctx.effect(() => async () => { closed = true; await ready.catch(() => {}); await service.tail; await domain?.close() })
  async function current(c) { if (closed) fail('closed'); await service.browser.current(c) }
  return {
    ready,
    async list(c) {
      await ready; await current(c)
      return [...domain.table('origins').entries()].map(([, row]) => row).filter(row => row.scope === scope(c))
        .slice(0, 2000).map(({ projectKey, workspaceID, sessionID }) => ({ projectKey, workspaceID, sessionID }))
    },
    register: (value, signal) => service.browser.run(async () => {
      const p = input.parse(value), c = { ...await service.browser.context(p.lease), signal }
      return service.operation(async account => {
        await ready; await current(c)
        if (account.scope !== c.scope || account.epoch !== c.epoch) fail('account_changed')
        // The existing validator checks current grant, membership and actual cwd.
        // All grant mutations share this queue, so unlink/rebind cannot overtake us.
        const grant = await service.knowledge.state(p, signal)
        if (grant.state !== 'available') fail(grant.state)
        if (grant.bindingState !== 'available' || grant.workspaceID !== p.workspaceID) fail('project_workspace_mismatch')
        await current(c)
        for (const [, row] of service.domain.table('conversations').entries()) {
          if (row.sessionID === p.sessionID) fail('session_already_bound')
        }
        const table = domain.table('origins'), owner = scope(c), recordKey = hash([owner, p.sessionID])
        const existing = table.get(recordKey)
        for (const [, row] of table.entries()) {
          if (row.sessionID === p.sessionID && (row.scope !== owner || row.projectKey !== p.projectKey || row.workspaceID !== p.workspaceID)) fail('session_already_bound')
        }
        if (!existing) await table.put(recordKey, { scope: owner, projectKey: p.projectKey, workspaceID: p.workspaceID, sessionID: p.sessionID })
        await current(c)
        return { workspaceID: p.workspaceID, sessionID: p.sessionID, reused: !!existing }
      })
    }),
  }
}
