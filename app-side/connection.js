import { TodoistError } from './todoist-client.js';

// Settings Storage keys shared by the Side Service and the Settings App.
export const CONNECTION_KEY = 'pulso.connection';
export const CHECK_KEY = 'pulso.checkRequest';
export const CONNECTION_STATES = ['missing', 'checking', 'connected', 'invalid', 'offline', 'error'];

/** Only a state and a timestamp are stored: never the token, the account id or any response text. */
export function writeConnection(settings, state, now = Date.now()) {
  if (!CONNECTION_STATES.includes(state)) state = 'error';
  settings.setItem(CONNECTION_KEY, JSON.stringify({ state, checkedAt: new Date(now).toISOString() }));
  return state;
}

export function readConnection(settings) {
  try {
    const value = JSON.parse(settings.getItem(CONNECTION_KEY) || 'null');
    if (value && CONNECTION_STATES.includes(value.state)) return { state: value.state, checkedAt: typeof value.checkedAt === 'string' ? value.checkedAt : null };
  } catch { /* Unknown state is shown as not verified. */ }
  return null;
}

export function connectionStateFor(error) {
  const code = error && (error.code || error.message);
  if (code === 'TOKEN_MISSING') return 'missing';
  if (code === 'AUTH') return 'invalid';
  if (code === 'NETWORK' || code === 'TEMPORARY' || code === 'RATE_LIMIT') return 'offline';
  return 'error';
}

/** Explicit check from the Settings App: one GET /user with a fresh credential gate. */
export async function checkConnection({ client, settings, now = () => Date.now() }) {
  const token = settings.getItem('pulso.token');
  if (typeof token !== 'string' || !token.trim()) return writeConnection(settings, 'missing', now());
  try {
    // A replaced token must not inherit an AUTH block from the previous credential.
    await client.createSession({ fresh: true }).getUser();
    return writeConnection(settings, 'connected', now());
  } catch (error) {
    if (!(error instanceof TodoistError) && !(error && error.code)) return writeConnection(settings, 'error', now());
    return writeConnection(settings, connectionStateFor(error), now());
  }
}
