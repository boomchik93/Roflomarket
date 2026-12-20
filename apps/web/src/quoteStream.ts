export function watchQuotes(refresh: (id?: string, statusChanged?: boolean) => void, offline: () => void) {
  const url = new URL(`${import.meta.env.BASE_URL}api/quotes`, window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let delay = 1000;

  function disconnect() {
    clearTimeout(timer);
    const old = socket;
    socket = undefined;
    old?.close();
  }

  function retry() {
    disconnect();
    offline();
    timer = setTimeout(connect, delay);
    delay = Math.min(delay * 2, 30000);
  }

  function connect() {
    try {
      const current = new WebSocket(url);
      socket = current;
      timer = setTimeout(retry, 10000);
      function received() {
        clearTimeout(timer);
        timer = setTimeout(retry, 35000);
      }
      current.onopen = () => {
        if (socket !== current) return;
        received();
        delay = 1000;
        refresh(); // Cover changes between the initial GET and subscription.
      };
      current.onmessage = ({ data }) => {
        if (socket !== current) return;
        received();
        if (typeof data !== 'string' || data === 'heartbeat') return;
        if (data.startsWith('status:')) refresh(data.slice(7), true);
        else refresh(data);
      };
      current.onerror = current.onclose = () => {
        if (socket === current) retry();
      };
    } catch {
      retry();
    }
  }
  connect();
  return disconnect;
}
