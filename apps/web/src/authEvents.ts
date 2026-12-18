type AuthenticationPhase = 'start' | 'end';
type AuthenticationSource = 'local' | 'remote';
type AuthenticationMessage = { id: string; phase: AuthenticationPhase; senderId: string };
type AuthenticationChange = { phase: AuthenticationPhase; source: AuthenticationSource; pending: boolean };

export const authChangedEvent = 'roflomarket:auth-changed';
export const remoteAuthenticationTimeout = 15_000;
const channelName = 'roflomarket-auth';
const senderId = crypto.randomUUID();
let sender: BroadcastChannel | null = null;

function lockName(id: string) {
  return `${channelName}:${id}`;
}

function broadcast(message: AuthenticationMessage) {
  if ('BroadcastChannel' in window) {
    sender ??= new BroadcastChannel(channelName);
    sender.postMessage(message);
  }
}

export async function beginAuthenticationChange() {
  const id = crypto.randomUUID();
  const locks = navigator.locks;
  const releaseLock = locks && await new Promise<(() => void) | undefined>(resolve => {
    void locks.request(lockName(id), () => new Promise<void>(release => resolve(release)))
      .catch(() => resolve(undefined));
  });
  const start: AuthenticationMessage = { id, phase: 'start', senderId };

  function notify(message: AuthenticationMessage) {
    // The message contains no account or session data.
    window.dispatchEvent(new CustomEvent(authChangedEvent, { detail: message }));
    broadcast(message);
  }

  notify(start);
  const heartbeat = releaseLock ? undefined : window.setInterval(
    () => broadcast(start),
    remoteAuthenticationTimeout / 3,
  );

  return () => {
    window.clearInterval(heartbeat);
    try {
      notify({ ...start, phase: 'end' });
    } finally {
      releaseLock?.();
    }
  };
}

export function subscribeToAuthenticationChanges(listener: (change: AuthenticationChange) => void) {
  const active = new Map<string, number | undefined>();

  function scheduleRecovery(message: AuthenticationMessage) {
    window.clearTimeout(active.get(message.id));
    const timeout = window.setTimeout(async () => {
      // The browser holds the lock while the source tab is still changing its session.
      const snapshot = await navigator.locks?.query().catch(() => undefined);
      if (active.get(message.id) !== timeout) return;
      if (snapshot?.held?.some(lock => lock.name === lockName(message.id))) {
        scheduleRecovery(message);
      } else {
        update({ ...message, phase: 'end' }, 'remote');
      }
    }, remoteAuthenticationTimeout);
    active.set(message.id, timeout);
  }

  function update(message: AuthenticationMessage, source: AuthenticationSource) {
    const { id, phase } = message;
    if (phase === 'start') {
      const wasPending = active.has(id);
      if (source === 'remote') scheduleRecovery(message);
      else active.set(id, undefined);
      if (wasPending) return;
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
    active.clear();
  };
}
