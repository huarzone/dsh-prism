/** DSH Connection 的最小注册契约；鉴权策略由宿主默认提供。 */
export interface ConnectionContext {
  connection: { fetch: { register(route: {
    path: string;
    methods: readonly ('GET' | 'POST')[];
    requestBody: 'buffered';
    fetch(request: Request): Promise<Response>;
  }): void } };
}
