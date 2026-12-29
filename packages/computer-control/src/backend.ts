import type { AccessibleNode, CapabilityReport, ComputerFeature, WindowInfo } from '@tufy/shared';
import { TufyError, UnsupportedOperationError } from '@tufy/shared';

export interface Desktop { windows: WindowInfo[]; screen: { width: number; height: number } }
export type Input =
  | { kind: 'move'; fx: number; fy: number } | { kind: 'click'; fx: number; fy: number; button: 'left' | 'right' | 'middle'; count: number }
  | { kind: 'scroll'; fx: number; fy: number; dy: number; dx: number } | { kind: 'type'; text: string } | { kind: 'key'; combo: string };

export interface OwnWindow { pid: number; title: string; width: number; height: number }
/** One implementation per platform. Points are fractions of the whole desktop, so display scaling does not matter. */
export interface ComputerBackend {
  readonly platform: string; readonly name: string;
  features(): Promise<Record<ComputerFeature, CapabilityReport>>;
  screenshot(): Promise<Buffer>;
  desktop(): Promise<Desktop>;
  focus(windowId: string): Promise<void>;
  input(i: Input): Promise<void>;
  accessibilityTree(pid: number): Promise<AccessibleNode[]>;
  accessibilityAction(pid: number, ref: string, action: string, expectedName: string, text?: string): Promise<void>;
  startRecording(file: string): Promise<() => Promise<void>>;
  /** Finds an installed application by name. */
  findApp?(name: string): Promise<{ name: string; file: string; id: string } | undefined>;
  /** Starts an application, or opens a web address in it or in the default browser. */
  open?(app: { file: string; id: string } | undefined, url?: string): Promise<void>;
  /** The first process whose command line matches. Arguments are separated by NUL. */
  findProcess?(match: (cmdline: string) => boolean): Promise<number | undefined>;
  /** Keeps one of Tufy's own windows on top, in the corner, without taking focus. */
  pin?(w: OwnWindow): Promise<boolean>;
  dispose(): Promise<void>;
}

/** Used on platforms without an implementation. Every feature reports itself as missing. */
export class UnsupportedBackend implements ComputerBackend {
  readonly platform = process.platform; readonly name = 'none'; #why = `Computer control is not implemented on ${process.platform} yet`;
  async features() { const no = { supported: false, detail: this.#why }; return { screenshot: no, mouse: no, keyboard: no, windows: no, accessibility: no, recording: no }; }
  #no(): never { throw new UnsupportedOperationError('Computer control', this.#why); }
  async screenshot() { return this.#no(); } async desktop() { return this.#no(); } async focus() { this.#no(); } async input() { this.#no(); }
  async accessibilityTree() { return this.#no(); } async accessibilityAction() { this.#no(); } async startRecording() { return this.#no(); } async dispose() {}
}
export const notFound = (what: string) => new TufyError('not_found', `${what} not found`);
