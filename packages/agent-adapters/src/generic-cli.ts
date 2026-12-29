import { spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { stripVTControlCharacters } from 'node:util';
import { errorMessage } from '@tufy/shared';
import { GROUP, killGroup } from '@tufy/shared/process';
import { type AdapterFactory, type AgentOutcome, type AgentTask, AgentError, BaseAdapter, agentEnv, capabilities, cliHealth, findExecutable } from '@tufy/agent-runtime';

/** Wraps any one-shot command. `{prompt}` in the arguments receives the task as one argument, otherwise it goes to stdin. */
export class GenericCliAdapter extends BaseAdapter {
  #child?: ChildProcess; #ready = false;
  getCapabilities() {
    return capabilities({ streaming: true, interrupt: 'Stops the process', codeExecution: 'Whatever the command does' }, {
      permissionPrompts: 'A plain command cannot ask. It runs with your user account and Tufy cannot see its actions', sessionContinuity: 'Each task starts a new process',
      modelSelection: 'Set it in the command arguments', hostTools: 'Not available for plain commands', usageReporting: 'Not available for plain commands',
    });
  }
  getHealth() { return cliHealth(this.config.command ?? '', this.#ready); }
  protected async doConnect() { if (!this.config.command || !findExecutable(this.config.command)) throw new AgentError(`${this.config.command || 'The command'} was not found on PATH`); this.#ready = true; }
  protected async doDisconnect() { this.#ready = false; this.#kill('SIGKILL'); }
  protected async doInterrupt() { this.#kill('SIGINT'); const c = this.#child; setTimeout(() => { if (this.#child === c) this.#kill('SIGKILL'); }, 2000).unref(); }
  #kill(sig: NodeJS.Signals) { if (this.#child?.pid) { try { killGroup(this.#child.pid, sig); } catch { /* already gone */ } } }

  protected async runTask(task: AgentTask) {
    const template = this.config.args ?? []; const inArgs = template.some((a) => a.includes('{prompt}'));
    const env = await agentEnv(this.config, this.host);
    return new Promise<AgentOutcome['status']>((resolve, reject) => {
      const child = spawn(this.config.command!, template.map((a) => a.split('{prompt}').join(task.prompt)), { cwd: task.cwd, env, ...GROUP, stdio: ['pipe', 'pipe', 'pipe'] });
      this.#child = child; const out = new StringDecoder('utf8'); let err = '';
      child.stdout!.on('data', (d: Buffer) => this.emit({ type: 'text', text: stripVTControlCharacters(out.write(d)) }));
      child.stderr!.setEncoding('utf8').on('data', (d: string) => { err = (err + d).slice(-4000); this.emit({ type: 'notice', level: 'info', text: stripVTControlCharacters(d) }); });
      child.stdin!.on('error', () => {}); child.stdin!.end(inArgs ? '' : task.prompt);
      child.on('error', (e) => { this.#child = undefined; reject(new AgentError(errorMessage(e))); });
      child.on('close', (code, signal) => {
        this.#child = undefined;
        if (task.signal.aborted) resolve('interrupted'); else if (code === 0) resolve('completed');
        else reject(new AgentError(`The command ended with ${signal ?? `code ${code}`}${err ? `: ${stripVTControlCharacters(err).trim().slice(-400)}` : ''}`, !!signal));
      });
    });
  }
}
export const genericCliFactory: AdapterFactory = {
  kind: 'cli', preset: 'cli', label: 'Generic CLI agent', description: 'Any command that takes a prompt and prints an answer.',
  defaults: { args: ['{prompt}'] }, note: 'Runs with your full user permissions.', detect: async () => ({ installed: true }), create: (c, h) => new GenericCliAdapter(c, h),
};
