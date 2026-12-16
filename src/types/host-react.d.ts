/** 项目使用的宿主 React 类型；运行时由 DSH 的 ModuleLoader 提供 React。 */
declare module 'react' {
  export type ReactElement = object;
  export type ReactNode = ReactElement | string | number | boolean | null | undefined;
  export type Component<P> = (props: P) => ReactNode;
  export const Component: new <P, S>(props: P) => {
    readonly props: P;
    state: S;
    setState(state: S): void;
  };
  export function createElement<P>(type: new (props: P) => { render(): ReactNode }, props: (P & { key?: string }) | null, ...children: ReactNode[]): ReactElement;
  export type StateSetter<T> = (value: T | ((previous: T) => T)) => void;
  export interface Ref<T> { current: T }
  export const Fragment: Component<{ children?: ReactNode }>;

  export function createElement<P>(type: Component<P>, props: (Partial<P> & { key?: string | number }) | null, ...children: ReactNode[]): ReactElement;
  export function createElement(type: string, props?: object | null, ...children: ReactNode[]): ReactElement;
  export function createElement<P>(type: Component<P>): ReactElement;
  export function useState<T>(initial: T | (() => T)): [T, StateSetter<T>];
  export function useState<T = undefined>(): [T | undefined, StateSetter<T | undefined>];
  export function useRef<T>(initial: T): Ref<T>;
  export function useEffect(effect: () => void | (() => void), values?: readonly unknown[]): void;
  export function useMemo<T>(factory: () => T, values: readonly unknown[]): T;
  export function useId(): string;
  export function useSyncExternalStore<T>(subscribe: (listener: () => void) => () => void, getSnapshot: () => T): T;
}
