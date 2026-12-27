import { createRequire } from 'node:module'
import { delimiter, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFile, readdir } from 'node:fs/promises'

const deps = process.env.EDUWORK_UI_TEST_DEPS?.split(delimiter).filter(Boolean) ?? []
const require = createRequire(deps.length ? join(deps[0], '../package.json') : import.meta.url)
export const { chromium } = require('playwright-core')
export const output = process.env.EDUWORK_TEST_OUTPUT ? pathToFileURL(process.env.EDUWORK_TEST_OUTPUT + '/') : new URL('../browser-evidence/', import.meta.url)

// Exercise the pinned SDK's actual components and modal focus behavior.
export async function primitivesAssets() {
  const runtime = process.env.EDUWORK_TEST_RUNTIME
  if (!runtime) throw Error('Select the pinned runtime with EDUWORK_TEST_RUNTIME')
  const { build } = createRequire(new URL('../../../adapters/ui/package.json', import.meta.url))('esbuild')
  // React 19 ships modules. Use one React instance for the host, UI primitives and both client plugins.
  const react = await build({
    stdin: { contents: `import * as React from 'react'
      import * as DOM from 'react-dom'
      import { createRoot } from 'react-dom/client'
      import * as jsx from 'react/jsx-runtime'
      window.React = React
      window.ReactDOM = { ...DOM, createRoot }
      window.require = name => ({ react: React, 'react-dom': DOM, 'react/jsx-runtime': jsx })[name]`,
      resolveDir: deps.length ? join(deps[0], '..') : import.meta.dirname },
    nodePaths: deps, bundle: true, write: false, platform: 'browser',
  })
  const entry = [
    "export {Menu, MenuItemButton} from '@deepseek-ai/dsh-client-ui-primitives/src/client/Menu.tsx'",
    ...['Button', 'Modal', 'Tooltip'].map(name => `export {${name}} from '@deepseek-ai/dsh-client-ui-primitives/src/client/${name}.tsx'`),
    "export {ICON_SYMBOLS,IconSparkleRegular,IconRefreshOutlineRegular,IconCopyOutlineRegular} from '@deepseek-ai/dsh-client-ui-primitives/src/client/icons/index.tsx'",
  ].join('\n')
  const primitives = await build({ stdin: { contents: entry, resolveDir: runtime, loader: 'js' }, outfile: 'primitives.js', bundle: true, write: false, format: 'iife', globalName: 'DSHPrimitives', platform: 'browser', jsx: 'automatic', external: ['react', 'react/*', 'react-dom', 'react-dom/*'], nodePaths: deps })
  const themeRoot = join(runtime, 'node_modules/@deepseek-ai/dsh-web-frontend/dist/assets')
  const styles = join(runtime, 'node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles')
  const theme = (await Promise.all([
    ...(await readdir(themeRoot)).filter(name => name.endsWith('.css')).map(name => join(themeRoot, name)),
    ...['base.css', 'corner-shape.css', 'design-platform.css', 'focus.css', 'scrollbar.css'].map(name => join(styles, name)),
  ].map(path => readFile(path, 'utf8')))).join('\n')
  return [
    ['/react.js', react.outputFiles[0].contents],
    ['/primitives.js', primitives.outputFiles.find(file => file.path.endsWith('.js')).contents],
    ['/primitives.css', primitives.outputFiles.find(file => file.path.endsWith('.css')).contents],
    ['/theme.css', theme],
  ]
}
export const primitivesHead = '<link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/primitives.css">'
export const primitivesScript = '<script src="/react.js"></script><script src="/primitives.js"></script>'
