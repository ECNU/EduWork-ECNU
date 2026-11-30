import { z } from 'zod'
const pkg = '@chatecnu-work/dsh-ecnu-platform'
const codec = (name, schema) => ({ mode: 'strict', typeSymbol: `${pkg}#${name}`, schema, create: () => schema })
const lease = z.string().uuid()
const inputs = {
  platformAnnouncements: z.object({ lease, refresh: z.boolean().optional() }).strict(),
}
const result = codec('Result', z.object({ state: z.string().max(64), supported: z.boolean().optional(), lease: lease.optional(), scope: z.string().length(64).optional(), desktop: z.boolean().optional(),
  rows: z.array(z.object({ id: z.number().int().positive(), content: z.string().max(20000), updatedAt: z.string().max(64), remainingMs: z.number().nonnegative() }).strict()).max(1000).optional(),
}).strict())
export const descriptors = ['platformState', ...Object.keys(inputs)].map(method => ({
  id: `${pkg}#ecnuPlatform/${method}`, service: 'ecnuPlatform', namespace: 'ecnuPlatform', method, invocation: { kind: 'direct' },
  parameters: method === 'platformState' ? [] : [{ name: 'input', wire: 'input', source: 'json', codec: codec(method + 'Input', inputs[method]) }], result,
  sourceLocation: { file: 'lib/index.js', line: 1, column: 1 },
}))
