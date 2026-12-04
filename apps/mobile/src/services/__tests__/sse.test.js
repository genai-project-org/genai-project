import { createSSEParser, errorMessageFromBody, postSSE } from '../sse';

const evt = (obj) => `data: ${JSON.stringify(obj)}\n\n`;

describe('createSSEParser', () => {
  it('emits each completed event once as the response text grows', () => {
    const seen = [];
    const parser = createSSEParser((e) => seen.push(e));
    const full = evt({ type: 'meta', model: 'm' }) + evt({ type: 'delta', content: 'Hel' }) + evt({ type: 'delta', content: 'lo' });

    parser.push(full.slice(0, 10)); // mid-event
    expect(seen).toEqual([]);
    parser.push(full.slice(0, full.length - 5));
    expect(seen.map((e) => e.type)).toEqual(['meta', 'delta']);
    parser.push(full);
    parser.push(full); // no new bytes, nothing re-emitted
    expect(seen).toHaveLength(3);
    expect(seen[2]).toEqual({ type: 'delta', content: 'lo' });
  });

  it('skips [DONE], comments and malformed JSON without throwing', () => {
    const seen = [];
    const parser = createSSEParser((e) => seen.push(e));
    parser.push(': keep-alive\n\ndata: {not json\n\ndata: 42\n\ndata: [DONE]\n\n' + evt({ type: 'done' }));
    expect(seen).toEqual([{ type: 'done' }]);
  });

  it('handles CRLF separators and flushes a final event with no trailing blank line', () => {
    const seen = [];
    const parser = createSSEParser((e) => seen.push(e));
    parser.push('data: {"type":"a"}\r\n\r\ndata: {"type":"b"}');
    expect(seen).toEqual([{ type: 'a' }]);
    parser.end();
    expect(seen).toEqual([{ type: 'a' }, { type: 'b' }]);
  });
});

describe('errorMessageFromBody', () => {
  it('reads string and object FastAPI details, else the fallback', () => {
    expect(errorMessageFromBody('{"detail":"Nope"}', 'fb')).toBe('Nope');
    expect(errorMessageFromBody('{"detail":{"message":"Limit hit"}}', 'fb')).toBe('Limit hit');
    expect(errorMessageFromBody('<html>502</html>', 'fb')).toBe('fb');
    expect(errorMessageFromBody('', 'fb')).toBe('fb');
  });
});

describe('postSSE', () => {
  let xhr;
  const RealXHR = global.XMLHttpRequest;

  beforeEach(() => {
    global.XMLHttpRequest = jest.fn(() => {
      xhr = {
        open: jest.fn(), setRequestHeader: jest.fn(), send: jest.fn(), status: 0, responseText: '',
        abort: jest.fn(() => xhr.onabort && xhr.onabort()),
      };
      return xhr;
    });
  });

  afterEach(() => {
    global.XMLHttpRequest = RealXHR;
  });

  it('sends the JSON body with the bearer token and streams events as they arrive', async () => {
    const seen = [];
    const done = postSSE({ url: 'https://x/api/chat/stream', token: 'tok', body: { content: 'hi' }, onEvent: (e) => seen.push(e) });

    expect(xhr.open).toHaveBeenCalledWith('POST', 'https://x/api/chat/stream');
    expect(xhr.setRequestHeader).toHaveBeenCalledWith('Authorization', 'Bearer tok');
    expect(xhr.send).toHaveBeenCalledWith('{"content":"hi"}');

    xhr.status = 200;
    xhr.responseText = evt({ type: 'delta', content: 'a' });
    xhr.onprogress();
    expect(seen).toEqual([{ type: 'delta', content: 'a' }]);

    xhr.responseText += evt({ type: 'delta', content: 'b' });
    xhr.onload();
    await done;
    expect(seen).toHaveLength(2);
  });

  it('still delivers everything when the body only shows up at the end', async () => {
    const seen = [];
    const done = postSSE({ url: 'u', body: {}, onEvent: (e) => seen.push(e) });
    xhr.status = 200;
    xhr.responseText = evt({ type: 'delta', content: 'a' }) + 'data: [DONE]\n\n';
    xhr.onload();
    await done;
    expect(seen).toEqual([{ type: 'delta', content: 'a' }]);
  });

  it('rejects with the HTTP status and the API detail', async () => {
    const done = postSSE({ url: 'u', body: {}, onEvent: jest.fn() });
    xhr.status = 402;
    xhr.responseText = '{"detail":"Insufficient credits. Please recharge your wallet."}';
    xhr.onload();
    await expect(done).rejects.toMatchObject({ status: 402, message: 'Insufficient credits. Please recharge your wallet.' });
  });

  it('rejects on network failure', async () => {
    const done = postSSE({ url: 'u', body: {}, onEvent: jest.fn() });
    xhr.onerror();
    await expect(done).rejects.toMatchObject({ status: 0 });
  });

  it('aborts the request when the signal fires', async () => {
    const controller = new AbortController();
    const done = postSSE({ url: 'u', body: {}, signal: controller.signal, onEvent: jest.fn() });
    controller.abort();
    await expect(done).rejects.toMatchObject({ aborted: true });
    expect(xhr.abort).toHaveBeenCalled();
  });
});
