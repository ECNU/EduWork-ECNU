import { z } from 'zod'
const pkg = '@chatecnu-work/dsh-ecnu-platform'
const codec = (name, schema) => ({ mode: 'strict', typeSymbol: `${pkg}#${name}`, schema, create: () => schema })
const lease = z.string().uuid(), handle = z.string().uuid()
const target = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u)
const description = z.string().trim().min(1).max(4000)
const inputs = {
  platformDiagnostics: z.discriminatedUnion('action', [
    z.object({ action: z.literal('inspect') }).strict(),
    z.object({ action: z.literal('send'), lease, handle, description, consent: z.literal(true) }).strict(),
    z.object({ action: z.literal('retry'), lease, handle, consent: z.literal(true) }).strict(),
    z.object({ action: z.literal('discard'), lease, handle }).strict(),
  ]),
  platformStudios: z.object({ lease, refresh: z.boolean().optional() }).strict(),
  platformAnnouncements: z.object({ lease, refresh: z.boolean().optional() }).strict(),
  platformOpen: z.object({ lease, target }).strict(),
  platformClose: z.object({ lease, handle }).strict(),
  platformLayout: z.object({ lease, handle, revision: z.number().int().nonnegative(), visible: z.boolean(), bounds: z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().finite(), height: z.number().finite() }).strict() }).strict(),
}
const diagnosticResult = codec('DiagnosticResult', z.object({
  state: z.string().max(64), lease: lease.optional(), handle: handle.optional(), pending: z.boolean().optional(),
  reportID: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(), description: description.optional(),
}).strict())
const result = codec('Result', z.object({ state: z.string().max(64), supported: z.boolean().optional(), diagnosticReports: z.boolean().optional(), lease: lease.optional(), handle: handle.optional(), scope: z.string().length(64).optional(), desktop: z.boolean().optional(),
  applications: z.array(z.object({ target, title: z.string().min(1).max(200), description: z.string().max(2000) }).strict()).max(100).optional(),
  rows: z.array(z.object({ id: z.number().int().positive(), content: z.string().max(20000), updatedAt: z.string().max(64), remainingMs: z.number().nonnegative() }).strict()).max(1000).optional(),
}).strict())
export const descriptors = ['platformState', ...Object.keys(inputs)].map(method => ({
  id: `${pkg}#ecnuPlatform/${method}`, service: 'ecnuPlatform', namespace: 'ecnuPlatform', method, invocation: { kind: 'direct' },
  parameters: method === 'platformState' ? [] : [{ name: 'input', wire: 'input', source: 'json', codec: codec(method + 'Input', inputs[method]) }], result: method === 'platformDiagnostics' ? diagnosticResult : result,
  sourceLocation: { file: 'lib/index.js', line: 1, column: 1 },
}))
