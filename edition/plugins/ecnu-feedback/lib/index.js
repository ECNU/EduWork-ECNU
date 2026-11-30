import { principalOf, Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { createFeedbackService } from './service.js'
export const name = 'ecnu-feedback'
const initializers = []
export class EcnuFeedback extends TypertRemoteService {
  static inject = ['oidcAccounts', 'sessions', 'sessionPersistence']
  constructor(ctx, config) {
    super(ctx, 'ecnuFeedback')
    for (const initialize of initializers) initialize.call(this)
    this.feedback = createFeedbackService(ctx, config)
  }
  configuration() { return Promise.resolve(this.feedback.configuration()) }
  allowed() { return principalOf(this.ctx.invocation) === undefined }
  preview(sessionId, messageId) { return this.allowed() ? this.feedback.preview(sessionId, messageId) : Promise.resolve({ state: 'permission_denied' }) }
  read(sessionId, messageId) { return this.allowed() ? this.feedback.read(sessionId, messageId) : Promise.resolve({ state: 'permission_denied' }) }
  submit(sessionId, messageId, action) { return this.allowed() ? this.feedback.submit(sessionId, messageId, action) : Promise.resolve({ state: 'permission_denied' }) }
}
for (const method of ['configuration', 'preview', 'read', 'submit']) Remote(method)(EcnuFeedback.prototype[method], { kind: 'method', name: method, static: false, private: false, addInitializer(initialize) { initializers.push(initialize) } })
export default EcnuFeedback
