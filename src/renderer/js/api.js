// HISAB — IPC bridge wrapper. Unwraps { ok, data } / { ok:false, error }.

export async function api(method, payload = {}) {
  const bridge = typeof window !== 'undefined' ? window.hisab : null;
  if (!bridge || typeof bridge.invoke !== 'function') {
    throw new Error('HISAB could not reach the local data service. Please restart the app.');
  }
  let res;
  try {
    res = await bridge.invoke(method, payload ?? {});
  } catch (err) {
    const msg = err && err.message ? String(err.message) : '';
    throw new Error(msg && msg.length < 240 ? msg : 'Something went wrong. Please try again.');
  }
  if (!res || res.ok !== true) {
    const msg = res && res.error ? String(res.error) : 'Something went wrong. Please try again.';
    throw new Error(msg);
  }
  return res.data;
}
