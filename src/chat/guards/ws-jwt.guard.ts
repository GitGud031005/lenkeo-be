import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { WsException } from '@nestjs/websockets';
import type { Socket } from 'socket.io';
import { authConfig } from '../../common/config';
import type { AuthConfig } from '../../common/config';
import type { JwtPayload } from '../../auth/interfaces';
import { UsersService } from '../../users/users.service';
import { wsExtractToken } from '../utils';

@Injectable()
export class WsJwtGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const client = context.switchToWs().getClient<Socket>();
    const token = wsExtractToken(client);

    if (!token) {
      throw new WsException('Missing authentication token');
    }

    try {
      const payload = this.jwtService.verify<JwtPayload>(token, {
        secret: this.config.jwtSecret,
      });

      const user = await this.usersService.findOne(payload.sub);
      if (!user) {
        throw new WsException('User no longer exists');
      }

      (client.data as Record<string, unknown>).userId = payload.sub;
      return true;
    } catch (error) {
      if (error instanceof WsException) throw error;
      throw new WsException('Invalid or expired authentication token');
    }
  }
}
