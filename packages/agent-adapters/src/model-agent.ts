import type { ChatMessage, ModelProvider } from '@tufy/model-providers';
import { type AdapterFactory, type AgentTask, AgentError, BaseAdapter, capabilities } from '@tufy/agent-runtime';

/** The smallest possible agent: a bare model plus conversation state. It has no tools, so it cannot touch files or run commands. */
export class ModelAgent extends BaseAdapter {
  #provider?: ModelProvider; #history: ChatMessage[] = []; #abort?: AbortController; #resolve: (id: string) => Promise<ModelProvider>;
  constructor(config: ConstructorParameters<typeof BaseAdapter>[0], host: ConstructorParameters<typeof BaseAdapter>[1], resolve: (id: string) => Promise<ModelProvider>) { super(config, host); this.#resolve = resolve; }
  getCapabilities() {
    const no = 'A bare model has no tools';
    return capabilities({ streaming: true, interrupt: true, sessionContinuity: true, modelSelection: true, usageReporting: true }, { permissionPrompts: `${no}, so nothing needs approval`, hostTools: no, codeExecution: no });
  }
  async getHealth() {
    if (!this.#provider) return { ok: false, checkedAt: Date.now(), detail: 'Not connected' };
    try { const m = await this.#provider.listModels(AbortSignal.timeout(10_000)); return { ok: true, checkedAt: Date.now(), detail: `${m.length} models available` }; } catch (e) { return { ok: false, checkedAt: Date.now(), detail: (e as Error).message }; }
  }
  protected async doConnect() {
    const id = this.config.options?.providerId; if (typeof id !== 'string' || !id) throw new AgentError('Choose a model provider for this agent');
    this.#provider = await this.#resolve(id); this.#history = [];
    if (!this.config.model) throw new AgentError('Choose a model for this agent');
  }
  protected async doDisconnect() { this.#abort?.abort(); this.#provider = undefined; }
  protected async doInterrupt() { this.#abort?.abort(); }
  protected async runTask(task: AgentTask) {
    this.#abort = new AbortController(); const messages: ChatMessage[] = [...this.#history, { role: 'user', content: task.prompt }]; let text = '';
    const r = await this.#provider!.generate({ model: this.config.model!, messages, signal: this.#abort.signal }, (t) => { text += t; this.emit({ type: 'text', text: t }); });
    if (r.usage) this.emit({ type: 'usage', ...r.usage });
    this.#history = [...messages, { role: 'assistant', content: text }];
    return 'completed' as const;
  }
}
export const modelAgentFactory = (resolve: (id: string) => Promise<ModelProvider>): AdapterFactory => ({
  kind: 'model', preset: 'model', label: 'Model only', description: 'Talks straight to a model provider. No tools, no file access.', defaults: {}, detect: async () => ({ installed: true }), create: (c, h) => new ModelAgent(c, h, resolve),
});
