// Authentication flows notify listeners before and after each request.
// The event contains no identity or session data.
export type AuthenticationPhase = 'start' | 'end';
export const authChangedEvent = 'roflomarket:auth-changed';
const channelName = 'roflomarket-auth';
const senderId = crypto.randomUUID();
let sender: BroadcastChannel | null = null;

export function notifyAuthenticationChanged(phase: AuthenticationPhase) {
  window.dispatchEvent(new CustomEvent(authChangedEvent, { detail: phase }));
  if ('BroadcastChannel' in window) {
    sender ??= new BroadcastChannel(channelName);
    sender.postMessage({ phase, senderId });
  }
}

export function subscribeToAuthenticationChanges(listener: (phase: AuthenticationPhase, source: 'local' | 'remote') => void) {
  const onEvent = (event: Event) => listener((event as CustomEvent<AuthenticationPhase>).detail, 'local');
  window.addEventListener(authChangedEvent, onEvent);
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel(channelName) : null;
  if (channel) channel.onmessage = event => {
    const message = event.data as unknown;
    if (message === 'start' || message === 'end') listener(message, 'remote');
    else if (typeof message === 'object' && message !== null && 'senderId' in message &&
      message.senderId !== senderId && 'phase' in message &&
      (message.phase === 'start' || message.phase === 'end')) listener(message.phase, 'remote');
  };
  return () => { window.removeEventListener(authChangedEvent, onEvent); channel?.close(); };
}
