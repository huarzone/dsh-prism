/** 仅补充测试用到的 Node 24 接口；运行时声明见 src/types/node-runtime.d.ts。 */
declare const process: { env: { TZ?: string } };
declare function setImmediate(callback: () => void): unknown;

declare module 'node:assert/strict' {
  interface Assert {
    ok(value: unknown, message?: string): asserts value;
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    notEqual(actual: unknown, expected: unknown, message?: string): void;
    deepEqual(actual: unknown, expected: unknown, message?: string): void;
    match(value: string, pattern: RegExp, message?: string): void;
    doesNotMatch(value: string, pattern: RegExp, message?: string): void;
    rejects(promise: Promise<unknown>, pattern: RegExp): Promise<void>;
  }
  const assert: Assert;
  export default assert;
}

declare module 'node:test' {
  interface TestContext {
    after(cleanup: () => void | Promise<void>): void;
    mock: {
      method<T extends object, K extends keyof T>(target: T, key: K, replacement: T[K]): T[K] & { mock: { restore(): void } };
    };
  }
  export default function test(name: string, run: (t: TestContext) => void | Promise<void>): Promise<void>;
}

declare module 'node:fs' {
  export interface FileBytes {
    subarray(start?: number, end?: number): FileBytes;
    toString(encoding?: 'latin1' | 'hex' | 'ascii' | 'base64' | 'utf8'): string;
    readUInt32BE(offset: number): number;
  }
  export function existsSync(path: string): boolean;
}

declare module 'node:fs/promises' {
  export function readFile(path: URL, encoding: 'utf8'): Promise<string>;
  export function readdir(path: string, options: { recursive: true }): Promise<string[]>;
}

declare module 'node:module' {
  // 仅已知的 CommonJS 产物有对应源码类型；动态路径必须在调用处缩小类型。
  interface Modules {
    '../dist/client.cjs': typeof import('../src/client.cjs');
    '../dist/settings/client.cjs': typeof import('../src/settings/client.cjs');
    '../dist/settings/model.cjs': typeof import('../src/settings/model.cjs');
    '../dist/settings/page.cjs': typeof import('../src/settings/page.cjs');
    '../dist/usage/charts.cjs': typeof import('../src/usage/charts.cjs');
    '../dist/usage/data.cjs': typeof import('../src/usage/data.cjs');
    '../dist/usage/runtime.cjs': typeof import('../src/usage/runtime.cjs');
    '../dist/usage/view.cjs': typeof import('../src/usage/view.cjs');
    'node:fs/promises': typeof import('node:fs/promises');
  }
  interface Require {
    <K extends keyof Modules>(id: K): Modules[K];
    (id: string): unknown;
  }
  export function createRequire(filename: string | URL): Require;
  export function syncBuiltinESMExports(): void;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:url' {
  export function pathToFileURL(path: string): URL;
}

declare module 'node:vm' {
  export function runInNewContext(code: string, context: object): unknown;
}
