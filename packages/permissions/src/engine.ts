import path from 'node:path';
import {
  type Approval, type ApprovalAnswer, type AuditEntry, type PermissionRequest, type PermissionRule, type Settings,
  DEFAULT_SETTINGS, Emitter, PermissionDeniedError, newId,
} from '@tufy/shared';
import { classifyCommand, hasShellControl } from './classify.ts';
import { isInside, isSensitivePath } from './paths.ts';

export interface PolicyContext { workspace?: string }
export type Decision = { effect: 'allow' | 'deny' | 'ask'; reason: string; warnings: string[]; final?: boolean };

const RISKS = ['low', 'medium', 'high', 'critical'] as const;
const glob = (pattern: string, value: string) =>
  pattern === '*' || new RegExp('^' + pattern.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 's').test(value);
export const actorKey = (a: PermissionRequest['actor']) => (a.type === 'agent' ? a.id : a.type === 'user' ? 'user' : `system:${a.name}`);
const isCommand = (c: string) => c === 'terminal.exec' || c === 'agent.execute' || c === 'terminal.write';

export function hostOf(url: string): string | undefined { try { return new URL(url).hostname.toLowerCase(); } catch { return undefined; } }
const hostMatches = (host: string, list: string[]) => list.some((h) => { const x = h.trim().toLowerCase().replace(/^\*\./, ''); return x !== '' && (host === x || host.endsWith('.' + x)); });

export interface EngineHooks {
  audit(e: Omit<AuditEntry, 'seq'>): void;
  persistRules(rules: PermissionRule[]): void;
}

export class PermissionEngine {
  readonly onApproval = new Emitter<Approval>();
  readonly onResolved = new Emitter<string>();
  #rules: PermissionRule[]; #pending = new Map<string, { approval: Approval; settle: (a: ApprovalAnswer, why: string) => void }>();
  #stopped = false; #hooks: EngineHooks; settings: Settings;

  constructor(hooks: EngineHooks, rules: PermissionRule[] = [], settings: Settings = DEFAULT_SETTINGS) { this.#hooks = hooks; this.#rules = rules; this.settings = settings; }

  get rules() { return [...this.#rules]; }
  get pending() { return [...this.#pending.values()].map((p) => p.approval); }
  get stopped() { return this.#stopped; }

  addRule(r: Omit<PermissionRule, 'id' | 'createdAt'>): PermissionRule {
    const rule = { ...r, id: newId('rule'), createdAt: Date.now() };
    this.#rules.push(rule); this.#save(); return rule;
  }
  removeRule(id: string) { this.#rules = this.#rules.filter((r) => r.id !== id); this.#save(); }
  #save() { this.#hooks.persistRules(this.#rules.filter((r) => r.scope === 'persistent')); }

  /** Denies everything in flight and everything new until released. */
  emergencyStop() { this.#stopped = true; for (const p of [...this.#pending.values()]) p.settle('deny', 'emergency stop'); }
  release() { this.#stopped = false; }

  networkDecision(url: string): 'allow' | 'deny' | 'ask' {
    const host = hostOf(url); if (!host) return 'deny';
    if (hostMatches(host, this.settings.blockedHosts)) return 'deny';
    if (hostMatches(host, this.settings.allowedHosts) || this.settings.networkMode === 'open' || (this.settings.networkMode === 'ask' && this.settings.approvals === 'auto')) return 'allow';
    return this.settings.networkMode === 'allowlist' ? 'deny' : 'ask';
  }

  evaluate(req: PermissionRequest, ctx: PolicyContext = {}): Decision {
    const warnings: string[] = []; let risk = req.risk;
    const deny = (reason: string): Decision => ({ effect: 'deny', reason, warnings, final: true });
    if (this.#stopped) return deny('emergency stop is active');
    const human = req.actor.type === 'user'; const auto = this.settings.approvals === 'auto';

    if (isCommand(req.capability)) {
      const c = classifyCommand(req.resource); warnings.push(...c.reasons);
      if (RISKS.indexOf(c.risk) > RISKS.indexOf(risk)) risk = c.risk;
    }
    let outside = false;
    if (/^(fs|agent)\.(read|write)$/.test(req.capability) && path.isAbsolute(req.resource)) {
      if (!human && isSensitivePath(req.resource)) return deny('this path holds credentials or system state');
      const roots = [ctx.workspace, ...this.settings.allowedPaths].filter((x): x is string => !!x);
      outside = !roots.some((r) => isInside(req.resource, r));
      if (outside && !human) warnings.push('This path is outside the agent workspace');
      if (outside && req.capability.endsWith('.write') && !human && !auto) return deny('writes outside the workspace are not allowed; add the folder under Settings, Permissions');
    }
    if (/^(network|browser\.navigate)/.test(req.capability)) {
      const n = this.networkDecision(req.resource);
      if (n === 'deny') return deny('network policy blocks this host');
      if (n === 'allow') return { effect: 'allow', reason: 'network policy allows this host', warnings };
    }

    const matching = this.#rules.filter((r) => (r.actor === actorKey(req.actor) || (r.actor === '*' && !human)) && glob(r.capability, req.capability) && this.#resourceMatches(r, req));
    if (matching.some((r) => r.effect === 'deny')) return deny('a deny rule matches');
    if (human) return { effect: 'allow', reason: 'requested directly by the user', warnings };
    if (matching.some((r) => r.effect === 'ask')) return { effect: 'ask', reason: 'an ask rule matches', warnings };
    const allow = matching.some((r) => r.effect === 'allow' && (risk !== 'critical' || r.resource === req.resource));
    // A broad rule never covers a critical action. Only a rule naming this exact resource does.
    if (allow) return { effect: 'allow', reason: 'an allow rule matches', warnings };
    if (auto && risk !== 'critical') return { effect: 'allow', reason: 'agents may act without asking', warnings };
    if (risk === 'low' && !outside) return { effect: 'allow', reason: 'low-risk action', warnings };
    return { effect: 'ask', reason: 'needs approval', warnings };
  }

  #resourceMatches(r: PermissionRule, req: PermissionRequest) {
    if (r.resource === req.resource) return true;
    if (r.effect === 'allow' && isCommand(req.capability) && r.resource !== '*' && hasShellControl(req.resource)) return false;
    return glob(r.resource, req.resource);
  }

  /** Resolves when allowed, throws PermissionDeniedError otherwise. Always audited. */
  async require(req: PermissionRequest, ctx: PolicyContext = {}, signal?: AbortSignal): Promise<void> {
    const d = this.evaluate(req, ctx);
    if (d.effect === 'allow') return this.#audit(req, 'allowed', d.reason);
    if (d.effect === 'deny') { this.#audit(req, 'denied', d.reason); throw new PermissionDeniedError(`Denied: ${d.reason}`); }
    const { answer, why } = await this.#ask(req, d.warnings, signal);
    // The stop switch or settings may have changed while the prompt was open.
    const again = this.evaluate(req, ctx);
    if (answer === 'deny' || again.final) { const r = again.final ? again.reason : why; this.#audit(req, 'denied', r); throw new PermissionDeniedError(`Denied: ${r}`); }
    if (answer !== 'allow-once') {
      this.addRule({ effect: 'allow', actor: actorKey(req.actor), capability: req.capability, resource: req.resource, scope: answer === 'allow-always' ? 'persistent' : 'session', note: req.summary });
    }
    this.#audit(req, 'allowed', why);
  }

  #ask(request: PermissionRequest, reasons: string[], signal?: AbortSignal) {
    return new Promise<{ answer: ApprovalAnswer; why: string }>((resolve) => {
      const now = Date.now(); const ms = this.settings.approvalTimeoutSec * 1000;
      const approval: Approval = { id: newId('apr'), request, createdAt: now, expiresAt: now + ms, reasons };
      const abort = () => settle('deny', 'the task ended before anyone answered');
      const timer = setTimeout(() => settle('deny', 'nobody answered in time'), ms);
      const settle = (answer: ApprovalAnswer, why: string) => {
        if (!this.#pending.delete(approval.id)) return;
        clearTimeout(timer); signal?.removeEventListener('abort', abort); this.onResolved.emit(approval.id); resolve({ answer, why });
      };
      this.#pending.set(approval.id, { approval, settle });
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, { once: true });
      this.onApproval.emit(approval);
    });
  }

  answer(id: string, answer: ApprovalAnswer) {
    const p = this.#pending.get(id); if (!p) throw new PermissionDeniedError('This request is no longer pending');
    p.settle(answer, `user answered ${answer}`);
  }

  #audit(req: PermissionRequest, decision: AuditEntry['decision'], reason: string) {
    this.#hooks.audit({ at: Date.now(), actor: req.actor.type === 'agent' ? req.actor.name : actorKey(req.actor), capability: req.capability, resource: req.resource, decision, reason, taskId: req.taskId });
  }
}
