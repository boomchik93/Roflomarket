// Authentication flows notify listeners before and after each request.
// The event contains no identity or session data.
export type AuthenticationPhase = 'start' | 'end';
export const authChangedEvent = 'roflomarket:auth-changed';
const channelName = 'roflomarket-auth';
let sender: BroadcastChannel | null = null;

export function notifyAuthenticationChanged(phase: AuthenticationPhase) {
  window.dispatchEvent(new CustomEvent(authChangedEvent, { detail: phase }));
  if ('BroadcastChannel' in window) {
    sender ??= new BroadcastChannel(channelName);
    sender.postMessage(phase);
  }
}

export function subscribeToAuthenticationChanges(listener: (phase: AuthenticationPhase) => void) {
  const onEvent = (event: Event) => listener((event as CustomEvent<AuthenticationPhase>).detail);
  window.addEventListener(authChangedEvent, onEvent);
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel(channelName) : null;
  if (channel) channel.onmessage = event => {
    if (event.data === 'start' || event.data === 'end') listener(event.data);
  };
  return () => { window.removeEventListener(authChangedEvent, onEvent); channel?.close(); };
}
