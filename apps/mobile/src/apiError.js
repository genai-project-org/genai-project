// Helpers for turning an axios/FastAPI failure into something safe to render.
//
// FastAPI's `detail` is a plain string for HTTPException, an array of
// `{loc, msg, type}` objects for 422 validation errors, and occasionally an
// object. Passing the latter two straight into <Text> or Alert crashes or
// shows "[object Object]", so always go through `errorDetail`.

function flatten(detail) {
  if (detail == null) return '';
  if (typeof detail === 'string') return detail;
  if (typeof detail === 'number' || typeof detail === 'boolean') return String(detail);
  if (Array.isArray(detail)) {
    return detail.map(flatten).filter(Boolean).join('; ');
  }
  if (typeof detail === 'object') {
    if (typeof detail.msg === 'string') return detail.msg;
    if (typeof detail.message === 'string') return detail.message;
    if (detail.detail != null) return flatten(detail.detail);
    try { return JSON.stringify(detail); } catch { return ''; }
  }
  return '';
}

export function errorDetail(e, fallback = 'Something went wrong. Please try again.') {
  const data = e?.response?.data;
  const text = flatten(data?.detail) || flatten(data?.message);
  return text || fallback;
}

// 402 = out of credits. The response interceptor in api.js already shows the
// recharge prompt, so callers should stay quiet instead of stacking a second alert.
export function isOutOfCredits(e) {
  return e?.response?.status === 402;
}
