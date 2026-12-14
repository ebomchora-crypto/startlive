import { WebSocket } from 'ws';
import type { Role, ServerMessage } from '@startlive/shared';

export interface Client {
  ws: WebSocket;
  role: Role;
}

/** Lista de conexões WebSocket e envio por papel. */
export class Hub {
  private clients = new Set<Client>();

  add(client: Client): void {
    this.clients.add(client);
  }

  remove(client: Client): void {
    this.clients.delete(client);
  }

  count(role?: Role): number {
    if (!role) return this.clients.size;
    let n = 0;
    for (const c of this.clients) if (c.role === role) n++;
    return n;
  }

  send(client: Client, msg: ServerMessage): void {
    if (client.ws.readyState === WebSocket.OPEN) client.ws.send(JSON.stringify(msg));
  }

  broadcast(msg: ServerMessage, roles?: Role[]): void {
    const data = JSON.stringify(msg);
    for (const c of this.clients) {
      if (roles && !roles.includes(c.role)) continue;
      if (c.ws.readyState === WebSocket.OPEN) c.ws.send(data);
    }
  }
}
