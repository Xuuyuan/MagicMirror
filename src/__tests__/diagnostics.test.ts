import {
  clearDiagnostics,
  droppedDiagnostics,
  diagnosticSnapshot,
  recordDiagnostic,
  recordWebViewMessage,
  setDiagnosticDebugMode,
} from '@/src/services/diagnostics';

describe('debug diagnostics', () => {
  beforeEach(() => {
    clearDiagnostics();
    setDiagnosticDebugMode(false);
  });
  afterAll(() => {
    clearDiagnostics();
    setDiagnosticDebugMode(false);
  });

  it('达到容量后淘汰整条旧记录，关闭调试时释放正文和计数', () => {
    setDiagnosticDebugMode(true);
    const event = { at: 'now', endpoint: 'test', outcome: 'ok', detail: 'x'.repeat(2200000) };
    recordDiagnostic(event);
    recordDiagnostic({ ...event, at: 'later' });
    expect(droppedDiagnostics()).toBe(1);
    expect(diagnosticSnapshot().map((e) => [e.at, e.detail?.length])).toEqual([['later', 2200000]]);
    setDiagnosticDebugMode(false);
    expect(diagnosticSnapshot()).toEqual([]);
    expect(droppedDiagnostics()).toBe(0);
  });

  it('does not retain events before debug mode is enabled', () => {
    recordDiagnostic({ at: 'now', endpoint: 'test', outcome: 'response', detail: 'secret' });
    expect(diagnosticSnapshot()).toEqual([]);
  });

  it('retains complete WebView requests and JSON responses in debug mode only', () => {
    const url = 'https://example.invalid/data?examId=fictional';
    const body = JSON.stringify({ example: 'x'.repeat(4096) });
    const request = { url, method: 'POST', headers: { Cookie: 'fictional' }, body: 'fictional=1' };
    const response = { status: 200, headers: { 'content-type': 'application/json' }, body };
    const raw = JSON.stringify({ kind: 'debug-net', endpoint: url, request, response });
    expect(recordWebViewMessage(raw)).toBeUndefined();
    expect(diagnosticSnapshot()).toEqual([]);
    setDiagnosticDebugMode(true);
    expect(recordWebViewMessage(raw)).toBe(`调试请求 POST ${url}`);
    expect(diagnosticSnapshot()).toEqual([expect.objectContaining({ request, response })]);
  });

  it('continues to summarize ordinary WebView network events', () => {
    setDiagnosticDebugMode(true);
    const secret = 'fictional-sensitive-value';
    expect(
      recordWebViewMessage(
        JSON.stringify({
          kind: 'net',
          endpoint: `https://hfs-be.yunxiao.com/v4/exam/${secret}?student=${secret}`,
          method: secret,
          status: 403,
          code: 12,
          risk: true,
          headers: secret,
        }),
      ),
    ).toBe('OTHER hfs/exam-detail status=403 code=12 风控');
    expect(diagnosticSnapshot()).toEqual([
      expect.objectContaining({ endpoint: 'hfs/exam-detail', outcome: 'risk-rejected', code: 12 }),
    ]);
    expect(JSON.stringify(diagnosticSnapshot())).not.toContain(secret);
  });
});
