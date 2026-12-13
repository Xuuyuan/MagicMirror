type Diagnostic = {
  at: string;
  endpoint: string;
  durationMs?: number;
  status?: number;
  outcome: string;
  code?: number;
  method?: string;
  credentials?: string;
  android?: string;
  chrome?: string;
  source?: 'provider' | 'webview';
  detail?: string;
  request?: { url: string; method: string; headers: Record<string, string>; body?: string };
  response?: { status?: number; headers: Record<string, string>; body?: string };
};
// 以 UTF-16 代码单元估算文本占用，不为统计容量再序列化一次完整响应。
const maxCharacters = 4 * 1024 * 1024;
const events: { event: Diagnostic; size: number }[] = [];
let characters = 0;
let dropped = 0;
export function droppedDiagnostics() {
  return dropped;
}
let generation = 0;
const listeners = new Set<() => void>();
export function diagnosticGeneration() {
  return generation;
}
export function subscribeDiagnosticReset(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
let debugMode = false;
export function setDiagnosticDebugMode(enabled: boolean): void {
  debugMode = enabled;
  if (!enabled) clearDiagnostics();
}
export function debugModeEnabled(): boolean {
  return debugMode;
}
export function diagnosticEndpoint(url: string): string {
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return 'net/other';
    if (target.hostname === 'hfs-be.yunxiao.com') {
      const routes: Record<string, string> = {
        '/v2/users/sessions': 'login',
        '/v2/users/shengya-token': 'shengya-token',
        '/v2/user-center/user-snapshot': 'profile',
        '/v2/config/school/hidden-config': 'hidden-config',
        '/v2/practices/weak-knowledges': 'weak-knowledges',
        '/v4/exam/archives': 'archives',
        '/v4/exam/home-page': 'home-page',
      };
      const route =
        routes[target.pathname] ??
        (/^\/v[34]\/exam\//.test(target.pathname) ? 'exam-detail' : 'other');
      return `hfs/${route}`;
    }
    if (target.hostname === 'www.bfzks.com' || target.hostname === 'bfzks.xueqingroom.cn') {
      const route =
        target.pathname === '/'
          ? 'login-page'
          : target.pathname === '/Login.aspx'
            ? 'login-redirect'
            : target.pathname === '/report/test/'
              ? 'report-list'
              : target.pathname.startsWith('/report/singleGroup')
                ? 'report-detail'
                : target.pathname.startsWith('/api/')
                  ? 'report-api'
                  : 'other';
      return `${target.protocol}//${target.hostname}/${route}`;
    }
    if (target.hostname === 'www.zhixue.com' || target.hostname === 'ali-bg.zhixue.com') {
      const path = target.pathname;
      if (path === '/zxbReport/report/getPaperAnalysis') return 'zhixue/paper-analysis';
      if (path.startsWith('/api-parentReport/fileCommon/')) return 'zhixue/archive';
      if (path.startsWith('/routingconfig/')) return 'zhixue/routing';
      if (/^\/(?:api-parentReport|zxbReport|zhixuebao)\/report\//.test(path))
        return 'zhixue/report';
      return 'zhixue/other';
    }
    // Dynamic paths can contain credentials, identifiers or a signed image URL.
    return target.hostname ? `net/${target.hostname}` : 'net/other';
  } catch {
    return 'net/other';
  }
}
function textSize(value: unknown): number {
  if (typeof value === 'string') return value.length;
  if (!value || typeof value !== 'object') return 0;
  return Object.entries(value).reduce(
    (total, [key, item]) => total + key.length + textSize(item),
    0,
  );
}

export function recordDiagnostic(event: Diagnostic): void {
  if (!debugModeEnabled()) return;
  const size = textSize(event);
  // 逐条淘汰，单条超限也保留最新完整记录。
  while (events.length && (events.length >= 1000 || characters + size > maxCharacters)) {
    characters -= events.shift()!.size;
    dropped++;
  }
  events.push({ event, size });
  characters += size;
}

export function diagnosticMethod(value: unknown): string {
  if (value == null) return 'GET';
  const method = typeof value === 'string' ? value.toUpperCase() : '';
  return /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(method) ? method : 'OTHER';
}

export function diagnosticBrowser(ua: string): Pick<Diagnostic, 'android' | 'chrome'> {
  return {
    android: /Android ([\d.]{1,24})/.exec(ua)?.[1],
    chrome: /Chrome\/([\d.]{1,24})/.exec(ua)?.[1],
  };
}

export function diagnosticVirtualState(value: unknown): string {
  if (value == null) return 'none';
  if (value === 2 || value === '2') return `2(${typeof value})`;
  return 'other';
}
export function diagnosticSnapshot(): Diagnostic[] {
  return events.map(({ event }) => ({ ...event }));
}
export function clearDiagnostics(): void {
  events.length = 0;
  characters = 0;
  dropped = 0;
  generation++;
  listeners.forEach((listener) => listener());
}

/**
 * 记录官方 H5 页面（WebView 内）上报的探针事件，返回一行可直接展示的摘要。
 * 只接收注入脚本约定的字段（桥接调用、请求路径与状态码、错误类型名），其余一律丢弃。
 */
export function recordWebViewMessage(raw: string): string | undefined {
  if (!debugModeEnabled() && raw.length > 2048) return undefined;
  let message: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
    message = parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const kind = message.kind;
  if (kind !== 'debug-net' && raw.length > 2048) return undefined;
  const at = new Date().toISOString();
  if (debugModeEnabled() && kind === 'debug-net' && typeof message.endpoint === 'string') {
    const request = diagnosticObject(message.request);
    const response = diagnosticObject(message.response);
    const url = typeof request.url === 'string' ? request.url : message.endpoint;
    const method = typeof request.method === 'string' ? request.method : 'GET';
    const status = typeof response.status === 'number' ? response.status : undefined;
    recordDiagnostic({
      at,
      source: 'webview',
      endpoint: message.endpoint,
      outcome: 'debug-response',
      status,
      request: {
        url,
        method,
        headers: diagnosticHeaders(request.headers),
        body: typeof request.body === 'string' ? request.body : undefined,
      },
      response: {
        status,
        headers: diagnosticHeaders(response.headers),
        body: typeof response.body === 'string' ? response.body : undefined,
      },
    });
    return `调试请求 ${method} ${url}`;
  }
  if (kind === 'bridge' && message.name === 'getUserInfo') {
    const linked = message.hasLinkedStudent === true ? 'yes' : 'no';
    const isVirtual = diagnosticVirtualState(message.isVirtual);
    const detail = `linked=${linked} isVirtual=${isVirtual}`;
    recordDiagnostic({
      at,
      source: 'webview',
      endpoint: `webview/${message.name}`,
      outcome: 'bridge',
      detail,
    });
    return `webview/${message.name} ${detail}`;
  }
  if (kind === 'env' && typeof message.ua === 'string') {
    const metadata = diagnosticBrowser(message.ua);
    recordDiagnostic({
      at,
      source: 'webview',
      endpoint: 'webview/env',
      outcome: 'env',
      ...metadata,
    });
    return `页面环境 Android=${metadata.android ?? '?'} Chrome=${metadata.chrome ?? '?'}`;
  }
  if (kind === 'net' && typeof message.endpoint === 'string') {
    const label = diagnosticEndpoint(message.endpoint);
    const status =
      typeof message.status === 'number' && Number.isInteger(message.status)
        ? message.status
        : undefined;
    const code =
      typeof message.code === 'number' && Number.isSafeInteger(message.code)
        ? message.code
        : undefined;
    const method = diagnosticMethod(message.method);
    const risk = message.risk === true;
    const summary = `${method} ${label} status=${status ?? '?'}${code !== undefined ? ` code=${code}` : ''}${risk ? ' 风控' : ''}`;
    recordDiagnostic({
      at,
      source: 'webview',
      endpoint: label,
      outcome: risk
        ? 'risk-rejected'
        : status !== undefined && status >= 200 && status < 300
          ? 'http-ok'
          : 'http-fail',
      status,
      code,
      method,
    });
    return summary;
  }
  if (kind === 'error' && typeof message.name === 'string') {
    const name = /^(?:TypeError|SyntaxError|ReferenceError|RangeError|UnhandledRejection)$/.test(
      message.name,
    )
      ? message.name
      : 'Error';
    recordDiagnostic({
      at,
      source: 'webview',
      endpoint: 'webview/page-error',
      outcome: 'page-error',
      detail: name,
    });
    return `页面错误 ${name}`;
  }
  return undefined;
}

function diagnosticObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function diagnosticHeaders(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(diagnosticObject(value)).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}
