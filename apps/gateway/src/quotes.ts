import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

// Public invalidations only. Account data and prices stay in the HTTP API.
export function attachQuotes(server: Server, allowed: (req: IncomingMessage) => boolean) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/api/quotes' || !allowed(req)) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, client => {
      client.on('error', () => client.terminate());
      client.on('message', () => client.close(1008));
      let alive = true;
      client.on('pong', () => { alive = true; });
      const heartbeat = setInterval(() => {
        if (!alive) return client.terminate();
        alive = false;
        client.ping();
        client.send('heartbeat');
      }, 15_000);
      client.on('close', () => clearInterval(heartbeat));
    });
  });
  server.on('close', () => sockets.close());

  return (message: string) => {
    for (const client of sockets.clients) {
      if (client.bufferedAmount > 65536) client.terminate();
      else if (client.readyState === WebSocket.OPEN) client.send(message);
    }
  };
}
