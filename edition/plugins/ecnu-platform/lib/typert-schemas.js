import { z } from 'zod'
const pkg = '@chatecnu-work/dsh-ecnu-platform'
const codec = (name, schema) => ({ mode: 'strict', typeSymbol: `${pkg}#${name}`, schema, create: () => schema })
const lease = z.string().uuid(), handle = z.string().uuid()
const target = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u)
const inputs = {
  platformStudios: z.object({ lease, refresh: z.boolean().optional() }).strict(),
  platformAnnouncements: z.object({ lease, refresh: z.boolean().optional() }).strict(),
  platformOpen: z.object({ lease, target }).strict(),
  platformClose: z.object({ lease, handle }).strict(),
  platformLayout: z.object({ lease, handle, revision: z.number().int().nonnegative(), visible: z.boolean(), bounds: z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().finite(), height: z.number().finite() }).strict() }).strict(),
}
const result = codec('Result', z.object({ state: z.string().max(64), supported: z.boolean().optional(), lease: lease.optional(), handle: handle.optional(), scope: z.string().length(64).optional(), desktop: z.boolean().optional(),
  applications: z.array(z.object({ target, title: z.string().min(1).max(200), description: z.string().max(2000) }).strict()).max(100).optional(),
  rows: z.array(z.object({ id: z.number().int().positive(), content: z.string().max(20000), updatedAt: z.string().max(64), remainingMs: z.number().nonnegative() }).strict()).max(1000).optional(),
}).strict())
export const descriptors = ['platformState', ...Object.keys(inputs)].map(method => ({
  id: `${pkg}#ecnuPlatform/${method}`, service: 'ecnuPlatform', namespace: 'ecnuPlatform', method, invocation: { kind: 'direct' },
  parameters: method === 'platformState' ? [] : [{ name: 'input', wire: 'input', source: 'json', codec: codec(method + 'Input', inputs[method]) }], result,
  sourceLocation: { file: 'lib/index.js', line: 1, column: 1 },
}))
