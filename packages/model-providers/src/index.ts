import { type ProviderConfig, type ProviderKind, TufyError } from '@tufy/shared';

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface GenerateRequest { model: string; messages: ChatMessage[]; maxTokens?: number; signal?: AbortSignal }
export interface GenerateResult { text: string; usage?: { inputTokens?: number; outputTokens?: number } }

/** A model turns messages into text. It has no tools, no state and no side effects; agents add those. */
export interface ModelProvider {
  readonly config: ProviderConfig;
  listModels(signal?: AbortSignal): Promise<string[]>;
  generate(req: GenerateRequest, onText?: (delta: string) => void): Promise<GenerateResult>;
}

export const PROVIDER_DEFAULTS: Record<ProviderKind, { label: string; baseUrl: string; envVar?: string; needsKey: boolean }> = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', envVar: 'OPENAI_API_KEY', needsKey: true },
  anthropic: { label: 'Anthropic', baseUrl: 'https://api.anthropic.com', envVar: 'ANTHROPIC_API_KEY', needsKey: true },
  google: { label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', envVar: 'GEMINI_API_KEY', needsKey: true },
  'openai-compatible': { label: 'OpenAI-compatible', baseUrl: 'http://127.0.0.1:1234/v1', needsKey: false },
  ollama: { label: 'Ollama', baseUrl: 'http://127.0.0.1:11434', needsKey: false },
  'custom-http': { label: 'Custom HTTP', baseUrl: '', needsKey: false },
};

export class ProviderError extends TufyError {
  readonly status?: number;
  constructor(message: string, status?: number) { super('provider_error', message); this.status = status; }
}

type J = Record<string, any>;
async function request(url: string, init: RequestInit, name: string): Promise<Response> {
  let res: Response;
  // A redirect could carry the key to another host, so it is refused.
  try { res = await fetch(url, { ...init, redirect: 'error' }); } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new ProviderError(`Could not reach ${name}: ${((e as Error).cause as Error)?.message ?? (e as Error).message}`);
  }
  if (!res.ok) {
    const body = (await res.text()).slice(0, 2000); let msg = body;
    try { const j = JSON.parse(body); msg = j.error?.message ?? j.message ?? (typeof j.error === 'string' ? j.error : body); } catch { /* plain text */ }
    throw new ProviderError(`${name} answered ${res.status}: ${String(msg).slice(0, 400)}`, res.status);
  }
  return res;
}
async function* lines(res: Response): AsyncGenerator<string> {
  let buf = ''; const dec = new TextDecoder();
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.indexOf('\n')) >= 0) { yield buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); }
  }
  if (buf) yield buf;
}
async function* sse(res: Response): AsyncGenerator<J> {
  for await (const l of lines(res)) if (l.startsWith('data:')) { const d = l.slice(5).trim(); if (d && d !== '[DONE]') yield JSON.parse(d); }
}
const split = (m: ChatMessage[]) => ({ system: m.filter((x) => x.role === 'system').map((x) => x.content).join('\n\n'), rest: m.filter((x) => x.role !== 'system') });

abstract class HttpProvider implements ModelProvider {
  readonly config: ProviderConfig; protected key?: string; protected base: string; protected name: string;
  constructor(config: ProviderConfig, key?: string) {
    const d = PROVIDER_DEFAULTS[config.kind]; this.config = config; this.key = key; this.name = config.name; this.base = (config.baseUrl || d.baseUrl).replace(/\/+$/, '');
    if (d.needsKey && !key) throw new ProviderError(`${config.name} needs an API key. Add one in Settings, Model providers${d.envVar ? `, or set ${config.envVar ?? d.envVar}` : ''}`);
    const u = new URL(this.base);
    if (key && u.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new ProviderError(`Refusing to send an API key over plain HTTP to ${u.hostname}`);
  }
  protected post(path: string, body: J, headers: Record<string, string>, signal?: AbortSignal) { return request(this.base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal }, this.name); }
  protected async get(path: string, headers: Record<string, string>, signal?: AbortSignal): Promise<J> { return (await request(this.base + path, { headers, signal }, this.name)).json() as Promise<J>; }
  abstract listModels(signal?: AbortSignal): Promise<string[]>;
  abstract generate(req: GenerateRequest, onText?: (d: string) => void): Promise<GenerateResult>;
}

class OpenAiProvider extends HttpProvider {
  #auth(): Record<string, string> { return this.key ? { authorization: `Bearer ${this.key}` } : {}; }
  async listModels(signal?: AbortSignal) { return ((await this.get('/models', this.#auth(), signal)).data ?? []).map((m: J) => String(m.id)).sort(); }
  async generate(r: GenerateRequest, onText?: (d: string) => void) {
    const limit = r.maxTokens ? (this.config.kind === 'openai' ? { max_completion_tokens: r.maxTokens } : { max_tokens: r.maxTokens }) : {};
    const res = await this.post('/chat/completions', { model: r.model, messages: r.messages, stream: true, stream_options: { include_usage: true }, ...limit }, this.#auth(), r.signal);
    let text = ''; let usage: GenerateResult['usage'];
    for await (const e of sse(res)) {
      if (e.error) throw new ProviderError(`${this.name}: ${e.error.message ?? 'stream error'}`);
      const d = e.choices?.[0]?.delta?.content; if (d) { text += d; onText?.(d); }
      if (e.usage) usage = { inputTokens: e.usage.prompt_tokens, outputTokens: e.usage.completion_tokens };
    }
    return { text, usage };
  }
}
class AnthropicProvider extends HttpProvider {
  #h() { return { 'x-api-key': this.key!, 'anthropic-version': '2023-06-01' }; }
  async listModels(signal?: AbortSignal) { return ((await this.get('/v1/models?limit=1000', this.#h(), signal)).data ?? []).map((m: J) => String(m.id)); }
  async generate(r: GenerateRequest, onText?: (d: string) => void) {
    const { system, rest } = split(r.messages);
    const res = await this.post('/v1/messages', { model: r.model, max_tokens: r.maxTokens ?? 8192, messages: rest, stream: true, ...(system ? { system } : {}) }, this.#h(), r.signal);
    let text = ''; const usage: NonNullable<GenerateResult['usage']> = {};
    for await (const e of sse(res)) {
      if (e.type === 'error') throw new ProviderError(`${this.name}: ${e.error?.message ?? 'stream error'}`);
      if (e.type === 'message_start') usage.inputTokens = e.message?.usage?.input_tokens;
      if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') { text += e.delta.text; onText?.(e.delta.text); }
      if (e.type === 'message_delta' && e.usage) usage.outputTokens = e.usage.output_tokens;
    }
    return { text, usage };
  }
}
class GoogleProvider extends HttpProvider {
  #h() { return { 'x-goog-api-key': this.key! }; }
  async listModels(signal?: AbortSignal) {
    return ((await this.get('/models?pageSize=1000', this.#h(), signal)).models ?? []).filter((m: J) => m.supportedGenerationMethods?.includes('generateContent')).map((m: J) => String(m.name).replace(/^models\//, ''));
  }
  async generate(r: GenerateRequest, onText?: (d: string) => void) {
    const { system, rest } = split(r.messages);
    const res = await this.post(`/models/${encodeURIComponent(r.model)}:streamGenerateContent?alt=sse`, {
      contents: rest.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })), ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), ...(r.maxTokens ? { generationConfig: { maxOutputTokens: r.maxTokens } } : {}),
    }, this.#h(), r.signal);
    let text = ''; let usage: GenerateResult['usage'];
    for await (const e of sse(res)) {
      for (const p of e.candidates?.[0]?.content?.parts ?? []) if (p.text && !p.thought) { text += p.text; onText?.(p.text); }
      if (e.promptFeedback?.blockReason) throw new ProviderError(`${this.name} blocked the prompt: ${e.promptFeedback.blockReason}`);
      if (e.usageMetadata) usage = { inputTokens: e.usageMetadata.promptTokenCount, outputTokens: e.usageMetadata.candidatesTokenCount };
    }
    return { text, usage };
  }
}
class OllamaProvider extends HttpProvider {
  async listModels(signal?: AbortSignal) { return ((await this.get('/api/tags', {}, signal)).models ?? []).map((m: J) => String(m.name)); }
  async generate(r: GenerateRequest, onText?: (d: string) => void) {
    const res = await this.post('/api/chat', { model: r.model, messages: r.messages, stream: true, options: { ...(this.config.options?.ollama as J), ...(r.maxTokens ? { num_predict: r.maxTokens } : {}) } }, {}, r.signal);
    let text = ''; let usage: GenerateResult['usage'];
    for await (const l of lines(res)) {
      if (!l.trim()) continue; const e: J = JSON.parse(l); if (e.error) throw new ProviderError(`${this.name}: ${e.error}`);
      if (e.message?.content) { text += e.message.content; onText?.(e.message.content); }
      if (e.done) usage = { inputTokens: e.prompt_eval_count, outputTokens: e.eval_count };
    }
    return { text, usage };
  }
}
/** POSTs `{model, prompt, messages}` to one URL and reads the answer from a dotted path (default `text`). */
class CustomHttpProvider extends HttpProvider {
  async listModels() { return this.config.defaultModel ? [this.config.defaultModel] : []; }
  async generate(r: GenerateRequest, onText?: (d: string) => void) {
    const o = this.config.options ?? {}; const header = typeof o.authHeader === 'string' ? o.authHeader : 'authorization';
    const auth: Record<string, string> = this.key ? { [header]: header.toLowerCase() === 'authorization' ? `Bearer ${this.key}` : this.key } : {};
    const res = await this.post('', { model: r.model, messages: r.messages, prompt: r.messages.at(-1)?.content }, auth, r.signal);
    const path = typeof o.responsePath === 'string' ? o.responsePath : 'text';
    const text = path.split('.').reduce<unknown>((v, k) => (v as J | undefined)?.[k], await res.json());
    if (typeof text !== 'string') throw new ProviderError(`${this.name}: no text at "${path}" in the response`);
    onText?.(text); return { text };
  }
}

const CLASSES: Record<ProviderKind, new (c: ProviderConfig, key?: string) => ModelProvider> = {
  openai: OpenAiProvider, 'openai-compatible': OpenAiProvider, anthropic: AnthropicProvider, google: GoogleProvider, ollama: OllamaProvider, 'custom-http': CustomHttpProvider,
};
export function createProvider(config: ProviderConfig, key?: string): ModelProvider {
  if (config.kind === 'custom-http' && !config.baseUrl) throw new ProviderError('Set the endpoint URL first');
  return new CLASSES[config.kind](config, key);
}
