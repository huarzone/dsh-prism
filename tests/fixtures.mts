/** 测试共用的宿主协议、最小 React 替身与树查询，不依赖真实 DSH 或 React。 */
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { Component, ReactNode, StateSetter } from 'react';

import type { ConnectionContext } from '../src/types/host-connection.js';

export type TestHooks = Pick<TestContext, 'after'>;
export type RegisteredRoute = Parameters<ConnectionContext['connection']['fetch']['register']>[0];

export type ElementProps = Record<string, unknown>;
export type ElementType = string | ((props: ElementProps) => TestNode);
export type TestNode = TestElement | string | number | boolean | null | undefined | TestNode[];

export interface TestElement {
  type: ElementType;
  props: ElementProps;
  children: TestNode[];
}

export function isElement(node: unknown): node is TestElement {
  return !!node && typeof node === 'object' && 'type' in node && (typeof node.type === 'string' || typeof node.type === 'function')
    && 'props' in node && !!node.props && typeof node.props === 'object' && 'children' in node && Array.isArray(node.children);
}

export function element(node: unknown): TestElement {
  assert.ok(isElement(node), 'expected a test React element');
  return node;
}

type ClassComponent = new (props: never) => { render(): ReactNode };

export function createElement(type: string | Component<never> | ClassComponent, props?: object | null, ...children: ReactNode[]): TestElement {
  // 宿主 React 的返回类型仅为 object；在替身边界校验子元素后才能遍历。
  const flat = children.flat(Infinity).map(child => child && typeof child === 'object' ? element(child) : child);
  return { type: type as ElementType, props: { ...props }, children: flat };
}

type TestReact = typeof import('react') & { reset(): void };
let rendering: ElementType = 'root';

/** 按组件类型隔离 Hook 槽位，同类按出现顺序匹配。initial 注入第一个有状态的组件。 */
export function fakeReact(initial: readonly unknown[] = []): TestReact {
  const hooks = new Map<ElementType, unknown[]>();
  const cursors = new Map<ElementType, number>();
  let id = 0;
  function useState<T>(value?: unknown): [T, StateSetter<T>] {
    if (!hooks.has(rendering)) hooks.set(rendering, hooks.size ? [] : [...initial]);
    const states = hooks.get(rendering)!;
    const index = cursors.get(rendering) ?? 0;
    cursors.set(rendering, index + 1);
    if (!(index in states)) states[index] = typeof value === 'function' ? value() : value;
    return [states[index] as T, (next: unknown) => {
      states[index] = typeof next === 'function' ? next(states[index]) : next;
    }];
  }
  return {
    reset() { cursors.clear(); },
    Component: class<P, S> {
      props: P;
      state!: S;
      constructor(props: P) { this.props = props; }
      setState(state: S) { this.state = state; }
    },
    Fragment: ({ children }) => children,
    createElement,
    useState,
    useEffect() {},
    useMemo: factory => factory(),
    useRef: <T,>(value: T) => useState<{ current: T }>({ current: value })[0],
    useId: () => `test-${++id}`,
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  };
}

export function render(node: ReactNode): TestNode {
  if (Array.isArray(node)) return node.map(render);
  if (!node || typeof node !== 'object') return node;
  const item = element(node);
  if (typeof item.type === 'function') {
    const props = { ...item.props, children: item.children };
    const parent = rendering;
    rendering = item.type;
    try {
      if (item.type.prototype?.render) return render(Reflect.construct(item.type, [props]).render());
      return render(item.type(props));
    } finally { rendering = parent; }
  }
  return { ...item, children: item.children.map(render) };
}

export function find(node: ReactNode, predicate: (item: TestElement) => unknown): TestElement[] {
  if (Array.isArray(node)) return node.flatMap(child => find(child, predicate));
  if (!node || typeof node !== 'object') return [];
  const item = element(node);
  return [...(predicate(item) ? [item] : []), ...item.children.flatMap(child => find(child, predicate))];
}

export function fire(node: TestElement, name: `on${string}` | 'ref', ...args: unknown[]) {
  const handler = node.props[name];
  assert.ok(typeof handler === 'function', `expected ${name} handler`);
  handler(...args);
}

export function click(node: TestElement) {
  fire(node, 'onClick');
}

export type BrowserContext = Parameters<typeof import('../src/client.cjs').apply>[0];
export type SlotOptions = Parameters<BrowserContext['slots']['register']>[0];

export interface SlotRegistration {
  options: SlotOptions;
  component(props?: ElementProps): TestNode;
}

export interface BrowserModule {
  id: string;
  factory(require: (name: string) => unknown): Pick<typeof import('../src/client.cjs'), 'apply'>;
}

type Dispose = () => void;

function isSlot(value: unknown): value is SlotRegistration {
  return !!value && typeof value === 'object' && 'component' in value && typeof value.component === 'function'
    && 'options' in value && !!value.options && typeof value.options === 'object' && 'name' in value.options;
}

/** 只提供 layout；账号依赖仅记录请求，不连接真实宿主。 */
export function browserHost(overrideTokens: BrowserContext['theme']['overrideTokens'] = () => () => {}) {
  const effects: Dispose[] = [];
  const slots: SlotRegistration[] = [];
  const active = new Set<SlotRegistration>();
  const pages: { deps: string[]; dispose: Dispose }[] = [];
  const ctx: BrowserContext = {
    theme: { overrideTokens },
    slots: {
      register: (options, component) => ({ options, component }),
      inject(name, register) {
        const slot = register();
        assert.ok(isSlot(slot));
        assert.equal(slot.options.name, name);
        slots.push(slot);
        active.add(slot);
        return () => { assert.ok(active.delete(slot), `duplicate disposal of ${name}`); };
      },
    },
    effect(activate) { effects.push(activate()); },
    inject(deps, activate) {
      // DSH 按首个依赖名选取 inject 重载，只有 layout 回调接收槽位服务。
      const dispose = deps[0] === 'layout' ? (activate as (page: Pick<BrowserContext, 'slots'>) => Dispose)({ slots: ctx.slots }) : () => {};
      pages.push({ deps, dispose });
    },
  };
  return { ctx, effects, slots, active, pages };
}
