import type { Socket } from 'socket.io';

export function wsExtractToken(client: Socket): string | null {
  const authHeader = client.handshake.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }
  return (client.handshake.auth?.token as string) ?? null;
}
