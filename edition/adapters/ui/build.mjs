// School-owned derivatives. Never write into the selected npm Runtime.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { adapt, packages } from './patches.mjs'

const home = dirname(fileURLToPath(import.meta.url))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export async function buildAdapters({ runtime, output, check = false }) {
  const outputFromRuntime = relative(resolve(runtime), resolve(output))
  if (!isAbsolute(outputFromRuntime) && !/^\.\.(?:[\\/]|$)/.test(outputFromRuntime)) throw Error('UI adapter output must stay outside the npm Runtime')
  const require = createRequire(import.meta.url)
  const { build, version } = require('esbuild')
  if (version !== '0.28.1') throw Error('UI adapter compiler must be esbuild 0.28.1')
  const lock = JSON.parse(await readFile(join(home, 'upstream-lock.json'), 'utf8'))
  const reports = []
  const artifacts = []
  for (const [kind, owned] of Object.entries(packages)) {
    const upstream = '@deepseek-ai/dsh-client-ui-' + kind
    const root = join(resolve(runtime), 'node_modules', upstream)
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    if (manifest.version !== lock.version) throw Error('Unqualified UI Runtime: ' + upstream)
    const inputs = {}
    const result = await build({
      absWorkingDir: root, entryPoints: ['src/client/index.ts'], bundle: true, write: false,
      outdir: 'adapter-build', format: 'cjs', platform: 'browser', target: 'es2022', jsx: 'automatic',
      // Independently built local-css modules share one document. Keep their
      // filename-qualified names; identifier minification would reuse .a/.b.
      minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: false,
      legalComments: 'inline', charset: 'utf8', metafile: true,
      nodePaths: [join(home, 'node_modules'), join(resolve(runtime), 'node_modules')],
      define: { 'process.env.DSH_CLIENT_TITLE': '"EduWork@ECNU"', 'process.env.NODE_ENV': '"production"' },
      external: ['react', 'react/*', 'react-dom', 'react-dom/*', '@deepseek-ai/cordis', '@deepseek-ai/dsh-client-store', '@deepseek-ai/dsh-client-ui-primitives'],
      plugins: [{ name: 'school-ui-adapter', setup(builder) {
        builder.onLoad({ filter: /\.(tsx?|css)$/ }, async ({ path }) => {
          const source = await readFile(path, 'utf8')
          const key = relative(root, path).replaceAll('\\', '/')
          return { contents: adapt(kind, key, source), loader: path.endsWith('.css') ? 'local-css' : path.endsWith('.tsx') ? 'tsx' : 'ts' }
        })
      } }],
    })
    // Verify every consumed upstream/dependency file before writing artifacts.
    for (const path of ['package.json', ...Object.keys(result.metafile.inputs)]) {
      const absolute = resolve(root, path)
      const key = absolute.replaceAll('\\', '/').split('/node_modules/').at(-1)
      const digest = hash(await readFile(absolute))
      if (lock.inputs[key] !== digest) throw Error('UI upstream input changed: ' + key)
      inputs[key] = digest
    }
    const css = result.outputFiles.filter(f => f.path.endsWith('.css')).map(f => f.text).join('\n')
    const js = result.outputFiles.find(f => f.path.endsWith('.js')).text
    const license = await readFile(join(home, 'LICENSE-DSH'), 'utf8')
    const dependencyLicense = kind === 'workspace'
      ? (await Promise.all(['LICENSE-CLSX', '../../plugins/ecnu-ui-workspace/LICENSE-FUZZYSORT'].map(file => readFile(join(home, file), 'utf8')))).join('\n')
      : ''
    const wrapped = `/*! Derived from ${upstream}@${lock.version}.\n${license.trim()}\n${dependencyLicense.trim()}\n*/\nwindow.__ModuleLoader__.load({id:${JSON.stringify(owned)},factory:require=>{var module={exports:{}};var exports=module.exports;\n` +
      `if(typeof document!=="undefined"){const style=document.createElement("style");style.setAttribute("data-plugin",${JSON.stringify(owned)});style.textContent=${JSON.stringify(css)};document.head.append(style)}\n` + js + '\nreturn module.exports;}});\n'
    const target = join(resolve(output), 'ecnu-ui-' + kind, 'lib/client.js')
    artifacts.push({ target, wrapped, owned })
    reports.push({ name: owned, upstream, version: manifest.version, compiler: version, inputs, sha256: hash(wrapped) })
  }
  // The Host must not resolve JSZip through another plugin's private dependency tree.
  // Keep the browser-safe CommonJS build and its bundled pako license together.
  const packagesRoot = join(home, 'node_modules')
  const jszip = await readFile(join(packagesRoot, 'jszip/dist/jszip.min.js'), 'utf8')
  const license = (await readFile(join(packagesRoot, 'jszip/LICENSE.markdown'), 'utf8')).split('GPL version 3')[0].trim()
  const pako = await readFile(join(packagesRoot, 'pako/LICENSE'), 'utf8')
  for (const [file, text] of [['lib/jszip.cjs', jszip], ['LICENSE-JSZIP', license + '\n\npako\n' + pako]]) {
    artifacts.push({ target: join(resolve(output), 'ecnu-platform', file), wrapped: text.replaceAll('\r\n', '\n'), owned: file })
  }
  // Qualify the whole pair before touching either committed artifact.
  for (const { target, wrapped, owned } of artifacts) {
    if (check) {
      if ((await readFile(target, 'utf8')) !== wrapped) throw Error('School adapter output is stale: ' + owned)
    } else {
      await mkdir(dirname(target), { recursive: true }); await writeFile(target, wrapped)
    }
  }
  return reports
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { runtime: { type: 'string' }, output: { type: 'string' }, check: { type: 'boolean' } } })
  if (!values.runtime) throw Error('Use --runtime <pinned npm Runtime> [--check]')
  const reports = await buildAdapters({ ...values, output: values.output ?? join(home, '../../plugins') })
  console.log(JSON.stringify(reports, null, 2))
}
