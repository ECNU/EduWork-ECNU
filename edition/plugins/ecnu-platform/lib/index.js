import { principalOf, Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { DiagnosticReports } from './diagnostics.js'
import { PlatformController } from './core.js'
export const name = 'ecnu-platform'
const initializers = []
export default class EcnuPlatform extends TypertRemoteService {
  static inject = ['oidcAccounts']
  constructor(ctx, config = {}) {
    super(ctx, 'ecnuPlatform')
    for (const initialize of initializers) initialize.call(this)
    this.controller = new PlatformController({ accounts: ctx.oidcAccounts, config,
      desktop: body => ctx.get('desktopServices')?.embedded?.(body) ?? Promise.resolve({ supported: false }) })
    this.reports = new DiagnosticReports(this.controller, async () => ctx.get('desktopServices')?.workbench?.('diagnostics'))
    ctx.on('oidc/accounts-changed', event => {
      if (event.profileID === config.profileID && (event.state !== 'connected' || event.authorizationChanged)) { this.reports.reset(); void this.controller.reset() }
    })
    ctx.on('credentials/reference-updated', () => {
      this.reports.invalidateActive()
      void this.controller.account().catch(() => {})
    })
    ctx.effect(() => () => { this.reports.dispose(); return this.controller.dispose() })
  }
  // These are owner UI actions, never Agent tools or remote companion actions.
  allowed() { return principalOf(this.ctx.invocation) === undefined }
  platformDiagnostics(input) {
    if (!this.allowed()) return Promise.resolve({ state: 'permission_denied' })
    if (!this.ctx.get('desktopServices')?.workbench) return Promise.resolve({ state: 'disabled' })
    return this.reports.run(input)
  }
  async platformState() {
    if (!this.allowed()) return { state: 'permission_denied' }
    const state = await this.controller.state()
    if (this.controller.config?.diagnosticReports && this.ctx.get('desktopServices')?.workbench) return { ...state, diagnosticReports: true }
    return state
  }
  platformStudios(input) { return this.allowed() ? this.controller.catalog(input) : Promise.resolve({ state: 'permission_denied' }) }
  platformAnnouncements(input) { return this.allowed() ? this.controller.announcements(input) : Promise.resolve({ state: 'permission_denied' }) }
  platformOpen(input) { return this.allowed() ? this.controller.open(input) : Promise.resolve({ state: 'permission_denied' }) }
  platformLayout(input) { return this.allowed() ? this.controller.layout(input) : Promise.resolve({ state: 'permission_denied' }) }
  platformClose(input) { return this.allowed() ? this.controller.close(input) : Promise.resolve({ state: 'permission_denied' }) }
}
for (const method of ['platformState', 'platformDiagnostics', 'platformStudios', 'platformAnnouncements', 'platformOpen', 'platformLayout', 'platformClose']) Remote(method)(EcnuPlatform.prototype[method], {
  kind: 'method', name: method, static: false, private: false, addInitializer(initialize) { initializers.push(initialize) },
})
