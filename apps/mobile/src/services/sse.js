// Server-sent-events client for POST endpoints (the chat stream).
//
// Built on XMLHttpRequest rather than fetch: React Native's XHR delivers `responseText`
// incrementally through `onprogress` on both platforms without any stream/TextDecoder
// polyfill, and if a device only reports the body once at the end, the same parser still
// handles the whole thing in `onload`, so the reply is never lost, only less "live".

/**
 * Incremental parser for a `data: {...}\n\n` stream. Feed it the FULL response text received
 * so far; it calls `onEvent` once for every newly completed JSON event.
 */
export function createSSEParser(onEvent) {
  let consumed = 0;
  let buffer = '';
  const emit = (block) => {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')
      .trim();
    if (!data || data === '[DONE]') return;
    let obj;
    try { obj = JSON.parse(data); } catch { return; }
    if (obj && typeof obj === 'object') onEvent(obj);
  };
  return {
    push(fullText) {
      if (typeof fullText !== 'string' || fullText.length <= consumed) return;
      buffer += fullText.slice(consumed);
      consumed = fullText.length;
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || '';
      blocks.forEach(emit);
    },
    /** Call when the response has ended, to flush an event that lacked the trailing blank line. */
    end() {
      if (buffer.trim()) emit(buffer);
      buffer = '';
    },
  };
}

/** Readable message out of a FastAPI error body (`detail` may be a string or an object). */
export function errorMessageFromBody(text, fallback) {
  try {
    const detail = JSON.parse(text)?.detail;
    if (typeof detail === 'string') return detail;
    if (detail?.message) {
      return detail.resets_at
        ? `${detail.message}\n\nResets at: ${new Date(detail.resets_at).toLocaleString()}`
        : detail.message;
    }
  } catch {}
  return fallback;
}

/**
 * POST `body` as JSON and stream the SSE reply.
 * Resolves when the stream ends; rejects with an Error carrying `status` (HTTP status, 0 for
 * network failures) or `aborted: true` when `signal` fired.
 */
export function postSSE({ url, token, body, signal, onEvent }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const parser = createSSEParser(onEvent);
    let settled = false;
    const cleanup = () => signal?.removeEventListener?.('abort', onAbort);
    const fail = (message, extra) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(Object.assign(new Error(message), extra));
    };
    function onAbort() {
      try { xhr.abort(); } catch {}
      fail('Stopped', { aborted: true });
    }
    const pump = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { parser.push(xhr.responseText); } catch {}
      }
    };

    xhr.open('POST', url);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('Accept', 'text/event-stream');
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.onprogress = pump;
    xhr.onload = () => {
      if (settled) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        pump();
        parser.end();
        settled = true;
        cleanup();
        resolve();
      } else {
        fail(errorMessageFromBody(xhr.responseText, 'Chat failed. Please try again.'), { status: xhr.status });
      }
    };
    xhr.onerror = () => fail('Network error. Check your connection and try again.', { status: 0 });
    xhr.ontimeout = () => fail('The request timed out. Please try again.', { status: 0 });
    xhr.onabort = () => fail('Stopped', { aborted: true });

    if (signal?.aborted) return onAbort();
    signal?.addEventListener?.('abort', onAbort);
    xhr.send(JSON.stringify(body));
  });
}
