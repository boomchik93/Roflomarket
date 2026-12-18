type AuthenticationPhase = 'start' | 'end';
type AuthenticationSource = 'local' | 'remote';
type AuthenticationMessage = { id: string; phase: AuthenticationPhase; senderId: string };
type AuthenticationChange = { phase: AuthenticationPhase; source: AuthenticationSource; pending: boolean };

export const authChangedEvent = 'roflomarket:auth-changed';
export const remoteAuthenticationTimeout = 15_000;
const channelName = 'roflomarket-auth';
const senderId = crypto.randomUUID();
let sender: BroadcastChannel | null = null;

export function beginAuthenticationChange() {
  const id = crypto.randomUUID();

  function notify(phase: AuthenticationPhase) {
    // The message contains no account or session data.
    const message = { id, phase, senderId };
    window.dispatchEvent(new CustomEvent(authChangedEvent, { detail: message }));
    if ('BroadcastChannel' in window) {
      sender ??= new BroadcastChannel(channelName);
      sender.postMessage(message);
    }
  }

  notify('start');
  return () => notify('end');
}

export function subscribeToAuthenticationChanges(listener: (change: AuthenticationChange) => void) {
  const active = new Map<string, number | undefined>();

  function update(message: AuthenticationMessage, source: AuthenticationSource) {
    const { id, phase } = message;
    if (phase === 'start') {
      if (active.has(id)) return;
      // A closed tab cannot broadcast the end of its request.
      const timeout = source === 'remote'
        ? window.setTimeout(() => update({ ...message, phase: 'end' }, source), remoteAuthenticationTimeout)
        : undefined;
      active.set(id, timeout);
    } else {
      window.clearTimeout(active.get(id));
      active.delete(id);
    }
    listener({ phase, source, pending: active.size > 0 });
  }

  const onEvent = (event: Event) => update((event as CustomEvent<AuthenticationMessage>).detail, 'local');
  window.addEventListener(authChangedEvent, onEvent);
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel(channelName) : null;
  if (channel) channel.onmessage = event => {
    const message = event.data as Partial<AuthenticationMessage> | null;
    if (typeof message?.id === 'string' && typeof message.senderId === 'string' &&
        message.senderId !== senderId && (message.phase === 'start' || message.phase === 'end')) {
      update({ id: message.id, phase: message.phase, senderId: message.senderId }, 'remote');
    }
  };

  return () => {
    window.removeEventListener(authChangedEvent, onEvent);
    channel?.close();
    for (const timeout of active.values()) window.clearTimeout(timeout);
  };
}
