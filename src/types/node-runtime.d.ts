/** 当前项目用到的 Node 24 内建接口；不向安装包引入 Node 类型依赖。 */
interface ImportMeta { readonly dirname: string }
declare const __dirname: string;

declare module 'node:fs' {
  export interface FileBytes extends Uint8Array<ArrayBuffer> {
    toString(encoding?: 'base64' | 'utf8'): string;
  }
  export function readFileSync(path: string): FileBytes;
}

declare module 'node:fs/promises' {
  import type { FileBytes } from 'node:fs';
  export function readFile(path: string): Promise<FileBytes>;
  export function readFile(path: string, encoding: 'utf8'): Promise<string>;
  export function writeFile(path: string, data: string | Uint8Array, options?: { mode?: number }): Promise<void>;
  export function mkdir(path: string, options: { recursive: true; mode?: number }): Promise<string | undefined>;
  export function mkdtemp(prefix: string): Promise<string>;
  export function readdir(path: string): Promise<string[]>;
  export function lstat(path: string): Promise<{ isDirectory(): boolean; isFile(): boolean }>;
  export function rename(source: string, destination: string): Promise<void>;
  export function rm(path: string, options: { recursive?: boolean; force?: boolean }): Promise<void>;
}

declare module 'node:path' {
  export function dirname(path: string): string;
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export const posix: { dirname: typeof dirname; join: typeof join };
}

declare module 'node:zlib' {
  export function crc32(bytes: Uint8Array): number;
}

declare module 'node:process' {
  export const pid: number;
  export const execPath: string;
}

declare module 'node:child_process' {
  export function execFileSync(file: string, args: readonly string[], options: { cwd: string; stdio: 'inherit' }): void;
}
