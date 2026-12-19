import { Server, type IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

export class MarketServer extends Server {
  readonly quotes = new WebSocketServer({ noServer: true, maxPayload: 1024 });

  override close(callback?: (error?: Error) => void): this {
    // HTTP 'close' fires only after upgraded connections have disconnected.
    super.close(callback);
    this.quotes.close();
    for (const client of this.quotes.clients) {
      client.close(1001, 'Server shutting down');
      const deadline = setTimeout(() => client.terminate(), 1000);
      client.once('close', () => clearTimeout(deadline));
    }
    return this;
  }
}

// Public invalidations only. Account data and prices stay in the HTTP API.
export function attachQuotes(server: MarketServer, allowed: (req: IncomingMessage) => boolean) {
  const sockets = server.quotes;
  server.on('upgrade', (req, socket, head) => {
    if (!server.listening || req.url !== '/api/quotes' || !allowed(req)) return socket.destroy();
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

  return (message: string) => {
    for (const client of sockets.clients) {
      if (client.bufferedAmount > 65536) client.terminate();
      else if (client.readyState === WebSocket.OPEN) client.send(message);
    }
  };
}
