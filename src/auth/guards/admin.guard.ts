import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { User } from '@prisma/client';

/**
 * Guards a route so only users with `isAdmin = true` can access it.
 *
 * Usage: @UseGuards(AdminGuard)
 *
 * The global JwtAuthGuard still runs first — the request is always
 * authenticated before this guard checks the role.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ user: User }>();
    if (!request.user?.isAdmin) {
      throw new ForbiddenException('Admin access required');
    }
    return true;
  }
}
