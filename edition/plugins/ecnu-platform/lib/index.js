import { principalOf, Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { PlatformController } from './core.js'
export const name = 'ecnu-platform'
const initializers = []
export default class EcnuPlatform extends TypertRemoteService {
  static inject = ['oidcAccounts']
  constructor(ctx, config = {}) {
    super(ctx, 'ecnuPlatform')
    for (const initialize of initializers) initialize.call(this)
    this.controller = new PlatformController({ accounts: ctx.oidcAccounts, config })
    ctx.on('oidc/accounts-changed', event => {
      if (event.profileID === config.profileID && (event.state !== 'connected' || event.authorizationChanged)) void this.controller.reset()
    })
    ctx.on('credentials/reference-updated', () => { void this.controller.account().catch(() => {}) })
    ctx.effect(() => () => this.controller.dispose())
  }
  // These are owner UI actions, never Agent tools or remote companion actions.
  allowed() { return principalOf(this.ctx.invocation) === undefined }
  platformState() { return this.allowed() ? this.controller.state() : Promise.resolve({ state: 'permission_denied' }) }
  platformAnnouncements(input) { return this.allowed() ? this.controller.announcements(input) : Promise.resolve({ state: 'permission_denied' }) }
}
for (const method of ['platformState', 'platformAnnouncements']) Remote(method)(EcnuPlatform.prototype[method], {
  kind: 'method', name: method, static: false, private: false, addInitializer(initialize) { initializers.push(initialize) },
})
