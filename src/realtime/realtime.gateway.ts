import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { OrderStatus, UserRole } from '@prisma/client';
import { Server, Socket } from 'socket.io';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';

@WebSocketGateway({
  namespace: '/realtime',
  cors: {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (process.env.NODE_ENV !== 'production') {
        return callback(null, true);
      }
      const allowed = (process.env.CORS_ORIGINS || '')
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean);
      if (allowed.length === 0 || allowed.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Origine WebSocket non autorisée'), false);
    },
    credentials: true,
  },
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server?: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket) {
    const rawToken =
      (client.handshake.auth?.token as string | undefined) ||
      (client.handshake.headers.authorization?.replace(/^Bearer\s+/i, '') ?? undefined);

    if (rawToken) {
      try {
        const user = await this.jwtService.verifyAsync<AuthenticatedUser>(rawToken, {
          secret: this.configService.get<string>('JWT_ACCESS_SECRET'),
        });
        client.data.user = user;
        await client.join(`user:${user.sub}`);

        if (user.role === UserRole.RIDER) {
          await client.join('riders:online');
        } else if (user.role === UserRole.ADMIN) {
          await client.join('admins:supervision');
        }
      } catch {
        this.logger.debug(`Socket ${client.id} connected as guest (unverified token)`);
      }
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.debug(`Socket disconnected: ${client.id}`);
  }

  @SubscribeMessage('order:subscribe')
  async handleOrderSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { trackingNumber?: string; orderId?: string },
  ) {
    if (payload?.trackingNumber) {
      await client.join(`order:${payload.trackingNumber.toUpperCase()}`);
    }
    if (payload?.orderId) {
      await client.join(`order-id:${payload.orderId}`);
    }
    return { subscribed: true };
  }

  @SubscribeMessage('rider:location')
  async handleRiderLocation(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    payload: { lat: number; lng: number; heading?: number; activeTrackingNumber?: string },
  ) {
    const user = client.data.user as AuthenticatedUser | undefined;
    if (!user || user.role !== UserRole.RIDER || !user.riderId) {
      return { ok: false, reason: 'UNAUTHORIZED_RIDER' };
    }

    if (typeof payload?.lat !== 'number' || typeof payload?.lng !== 'number') {
      return { ok: false, reason: 'INVALID_COORDS' };
    }

    await this.prisma.riderProfile.update({
      where: { id: user.riderId },
      data: {
        currentLat: payload.lat,
        currentLng: payload.lng,
        lastLocationAt: new Date(),
      },
    });

    // Diffuse la position en direct aux clients qui suivent les courses actives de ce livreur
    const activeOrders = await this.prisma.order.findMany({
      where: {
        riderId: user.riderId,
        status: {
          in: [
            OrderStatus.ASSIGNED,
            OrderStatus.PICKUP_IN_PROGRESS,
            OrderStatus.PICKED_UP,
            OrderStatus.DELIVERY_IN_PROGRESS,
          ],
        },
      },
      select: { id: true, trackingNumber: true },
    });

    const locationEvent = {
      riderId: user.riderId,
      lat: payload.lat,
      lng: payload.lng,
      heading: payload.heading ?? null,
      updatedAt: new Date().toISOString(),
    };

    for (const ord of activeOrders) {
      this.server?.to(`order:${ord.trackingNumber}`).emit('order:rider-location', {
        ...locationEvent,
        orderId: ord.id,
        trackingNumber: ord.trackingNumber,
      });
    }

    this.server?.to('admins:supervision').emit('admin:rider-location', locationEvent);
    return { ok: true };
  }

  emitToUser(userId: string, event: string, data: unknown) {
    this.server?.to(`user:${userId}`).emit(event, data);
  }

  broadcastNewMission(missionSummary: unknown) {
    this.server?.to('riders:online').emit('mission:new', missionSummary);
    this.server?.to('admins:supervision').emit('admin:order-created', missionSummary);
  }

  broadcastMissionTaken(orderId: string, trackingNumber: string, riderId: string) {
    this.server?.to('riders:online').emit('mission:taken', { orderId, trackingNumber, riderId });
  }

  broadcastOrderStatusUpdate(params: {
    orderId: string;
    trackingNumber: string;
    customerId?: string | null;
    status: OrderStatus;
    order: unknown;
  }) {
    this.server
      ?.to(`order:${params.trackingNumber.toUpperCase()}`)
      .emit('order:status-updated', params.order);
    this.server
      ?.to(`order-id:${params.orderId}`)
      .emit('order:status-updated', params.order);
    if (params.customerId) {
      this.emitToUser(params.customerId, 'order:status-updated', params.order);
    }
    this.server?.to('admins:supervision').emit('admin:order-updated', params.order);
  }

  emitOtpRequestedToAdmins(otpPayload: {
    id: string;
    phone: string;
    code: string;
    requesterName: string | null;
    requesterRole: UserRole | null;
    expiresAt: string;
    createdAt: string;
  }) {
    this.server?.to('admins:supervision').emit('admin:otp-requested', otpPayload);
  }

  emitOtpConsumedToAdmins(otpId: string, phone: string) {
    this.server?.to('admins:supervision').emit('admin:otp-consumed', { otpId, phone });
  }
}

@Global()
@Module({
  providers: [RealtimeGateway],
  exports: [RealtimeGateway],
})
export class RealtimeModule {}
