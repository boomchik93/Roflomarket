// Authentication flows call this before and after login, registration and logout.
// The event contains no identity or session data.
export const authChangedEvent = 'roflomarket:auth-changed';
const channelName = 'roflomarket-auth';

export function notifyAuthenticationChanged() {
  window.dispatchEvent(new Event(authChangedEvent));
  if ('BroadcastChannel' in window) {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage('changed');
    channel.close();
  }
}

export function subscribeToAuthenticationChanges(listener: () => void) {
  window.addEventListener(authChangedEvent, listener);
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel(channelName) : null;
  if (channel) channel.onmessage = listener;
  return () => { window.removeEventListener(authChangedEvent, listener); channel?.close(); };
}
