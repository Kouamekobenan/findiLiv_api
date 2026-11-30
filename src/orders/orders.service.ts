import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, PayerSide, UserRole } from '@prisma/client';
import { CatalogService } from '../catalog/catalog.service.js';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import {
  generateFourDigitCode,
  generateTrackingNumber,
} from '../common/utils/crypto.util.js';
import { normalizePhoneNumber } from '../common/utils/geo.util.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import {
  CancelOrderDto,
  CreateOrderDto,
  CreateOrderReviewDto,
  CreateSavedAddressDto,
} from './dto/order.dto.js';
import { assertValidOrderTransition } from './order-state-machine.js';
import { ORDER_RELATIONS_INCLUDE, serializeOrder } from './order.serializer.js';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogService: CatalogService,
    private readonly paymentsService: PaymentsService,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
  ) {}

  async createOrder(dto: CreateOrderDto, currentUser?: AuthenticatedUser) {
    const quote = await this.catalogService.estimatePrice({
      categorySlug: dto.category,
      pickupZone: dto.pickup.commune,
      dropoffZone: dto.dropoff.commune,
      pickupLat: dto.pickup.lat,
      pickupLng: dto.pickup.lng,
      dropoffLat: dto.dropoff.lat,
      dropoffLng: dto.dropoff.lng,
      isUrgent: dto.packageDetails.urgent,
      isFragile: dto.packageDetails.isFragile,
    });

    const customerName =
      currentUser?.name ||
      dto.customerName?.trim() ||
      dto.pickup.contactName.trim() ||
      'Client FindLiv';

    const rawCustomerPhone =
      currentUser?.phone || dto.customerPhone || dto.pickup.contactPhone;
    const customerPhone = normalizePhoneNumber(rawCustomerPhone);

    const trackingNumber = generateTrackingNumber('SIKA');
    const deliveryCode = generateFourDigitCode();

    const createdOrderId = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          trackingNumber,
          categoryId: quote.categoryId,
          categorySlug: quote.categorySlug,
          status: OrderStatus.PENDING,
          customerId: currentUser?.sub ?? null,
          customerName,
          customerPhone,
          pickupCommune: dto.pickup.commune,
          pickupQuartier: dto.pickup.quartier,
          pickupAddress: dto.pickup.address,
          pickupLandmark: dto.pickup.landmark,
          pickupContactName: dto.pickup.contactName,
          pickupContactPhone: normalizePhoneNumber(dto.pickup.contactPhone),
          pickupInstructions: dto.pickup.instructions,
          pickupLat: dto.pickup.lat,
          pickupLng: dto.pickup.lng,
          busCompany: dto.busCompany,
          waybillCode: dto.waybillCode,
          dropoffCommune: dto.dropoff.commune,
          dropoffQuartier: dto.dropoff.quartier,
          dropoffAddress: dto.dropoff.address,
          dropoffLandmark: dto.dropoff.landmark,
          dropoffContactName: dto.dropoff.contactName,
          dropoffContactPhone: normalizePhoneNumber(dto.dropoff.contactPhone),
          dropoffInstructions: dto.dropoff.instructions,
          dropoffLat: dto.dropoff.lat,
          dropoffLng: dto.dropoff.lng,
          packageTitle: dto.packageDetails.title,
          packageDescription: dto.packageDetails.description,
          isFragile: Boolean(dto.packageDetails.isFragile),
          isUrgent: Boolean(dto.packageDetails.urgent),
          prescriptionUrl: dto.packageDetails.prescriptionUrl,
          estimatedItemCostXOF: dto.packageDetails.estimatedItemCostXOF,
          distanceKm: quote.distanceKm,
          estimatedMinutes: quote.estimatedMinutes,
          priceXOF: quote.priceXOF,
          platformCommissionXOF: quote.platformCommissionXOF,
          riderEarningsXOF: quote.riderEarningsXOF,
          deliveryCode,
          statusHistory: {
            create: {
              status: OrderStatus.PENDING,
              changedById: currentUser?.sub ?? null,
              actorRole: currentUser?.role ?? UserRole.CLIENT,
              note: 'Commande enregistrée — diffusion aux livreurs disponibles',
            },
          },
        },
      });

      await this.paymentsService.createPaymentForOrder({
        tx,
        orderId: order.id,
        trackingNumber: order.trackingNumber,
        amountXOF: order.priceXOF,
        deliveryFeeXOF: order.priceXOF,
        method: dto.paymentMethod,
        payerSide: dto.payerSide ?? PayerSide.DROPOFF,
        jekoChannel: dto.jekoChannel,
      });

      return order.id;
    });

    const fullOrder = await this.prisma.order.findUniqueOrThrow({
      where: { id: createdOrderId },
      include: ORDER_RELATIONS_INCLUDE,
    });

    // Diffusion temps réel aux coursiers EN LIGNE (sans exposer le deliveryCode !)
    const publicMissionPayload = serializeOrder(fullOrder, { includeDeliveryCode: false });
    this.realtime.broadcastNewMission(publicMissionPayload);

    return serializeOrder(fullOrder, { includeDeliveryCode: true });
  }

  async listMyOrders(
    user: AuthenticatedUser,
    query: { filter?: 'ALL' | 'ACTIVE' | 'DONE'; category?: string; page?: number; limit?: number },
  ) {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(50, Math.max(1, Number(query.limit ?? 20)));
    const skip = (page - 1) * limit;

    const statusFilter =
      query.filter === 'ACTIVE'
        ? {
            notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
          }
        : query.filter === 'DONE'
          ? { equals: OrderStatus.DELIVERED }
          : undefined;

    const where = {
      OR: [{ customerId: user.sub }, { customerPhone: user.phone }],
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(query.category ? { categorySlug: query.category } : {}),
    };

    const [total, orders] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        include: ORDER_RELATIONS_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
      items: orders.map((o) => serializeOrder(o, { includeDeliveryCode: true })),
    };
  }

  async trackOrder(trackingOrId: string, currentUser?: AuthenticatedUser) {
    const order = await this.prisma.order.findFirst({
      where: {
        OR: [
          { trackingNumber: { equals: trackingOrId.trim(), mode: 'insensitive' } },
          { id: trackingOrId.trim() },
        ],
      },
      include: ORDER_RELATIONS_INCLUDE,
    });

    if (!order) {
      throw new NotFoundException(`Aucune commande trouvée pour la référence "${trackingOrId}".`);
    }

    const isOwnerOrAdmin =
      Boolean(currentUser) &&
      (currentUser?.role === UserRole.ADMIN ||
        (order.customerId !== null && currentUser?.sub === order.customerId) ||
        currentUser?.phone === order.customerPhone);

    return serializeOrder(order, { includeDeliveryCode: isOwnerOrAdmin });
  }

  async getOrderById(orderId: string, user: AuthenticatedUser) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: ORDER_RELATIONS_INCLUDE,
    });
    if (!order) {
      throw new NotFoundException('Commande introuvable.');
    }

    const isOwner =
      order.customerId === user.sub || order.customerPhone === user.phone;
    const isAssignedRider =
      user.role === UserRole.RIDER && Boolean(user.riderId) && order.riderId === user.riderId;
    const isAdmin = user.role === UserRole.ADMIN;

    if (!isOwner && !isAssignedRider && !isAdmin) {
      throw new ForbiddenException('Vous n’avez pas accès à cette commande.');
    }

    return serializeOrder(order, { includeDeliveryCode: isOwner || isAdmin });
  }

  async cancelOrder(orderId: string, user: AuthenticatedUser, dto: CancelOrderDto) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { rider: true },
    });
    if (!order) {
      throw new NotFoundException('Commande introuvable.');
    }

    const isOwner =
      order.customerId === user.sub || order.customerPhone === user.phone;
    if (!isOwner && user.role !== UserRole.ADMIN) {
      throw new ForbiddenException('Seul le client ou un administrateur peut annuler cette course.');
    }

    if (
      order.status === OrderStatus.PICKED_UP ||
      order.status === OrderStatus.DELIVERY_IN_PROGRESS
    ) {
      throw new BadRequestException(
        'Le colis a déjà été récupéré par le livreur. Ouvrez un litige ou contactez le support pour annuler.',
      );
    }

    assertValidOrderTransition(order.status, OrderStatus.CANCELLED);

    const updated = await this.prisma.order.update({
      where: { id: order.id },
      data: {
        status: OrderStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelReason: dto.reason?.trim() || 'Annulée par le client',
        statusHistory: {
          create: {
            status: OrderStatus.CANCELLED,
            changedById: user.sub,
            actorRole: user.role,
            note: dto.reason?.trim() || 'Annulée par le client',
          },
        },
      },
      include: ORDER_RELATIONS_INCLUDE,
    });

    if (order.rider?.userId) {
      await this.notifications.createAndPush({
        userId: order.rider.userId,
        title: 'Course annulée',
        body: `La mission ${order.trackingNumber} a été annulée.`,
        type: 'ORDER_STATUS',
        metadata: { orderId: order.id, trackingNumber: order.trackingNumber },
      });
    }

    const serialized = serializeOrder(updated, { includeDeliveryCode: false });
    this.realtime.broadcastOrderStatusUpdate({
      orderId: updated.id,
      trackingNumber: updated.trackingNumber,
      customerId: updated.customerId,
      status: updated.status,
      order: serialized,
    });

    return serializeOrder(updated, { includeDeliveryCode: true });
  }

  async reviewOrder(orderId: string, user: AuthenticatedUser, dto: CreateOrderReviewDto) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { review: true, rider: true },
    });
    if (!order) {
      throw new NotFoundException('Commande introuvable.');
    }
    if (order.customerId !== user.sub && order.customerPhone !== user.phone) {
      throw new ForbiddenException('Seul le client de cette course peut évaluer le livreur.');
    }
    if (order.status !== OrderStatus.DELIVERED || !order.riderId) {
      throw new BadRequestException('Vous ne pouvez noter une course qu’une fois celle-ci livrée.');
    }
    if (order.review) {
      throw new BadRequestException('Vous avez déjà évalué cette livraison.');
    }

    const review = await this.prisma.$transaction(async (tx) => {
      const createdReview = await tx.orderReview.create({
        data: {
          orderId: order.id,
          customerId: user.sub,
          riderId: order.riderId!,
          rating: dto.rating,
          comment: dto.comment?.trim(),
        },
      });

      const aggregate = await tx.orderReview.aggregate({
        where: { riderId: order.riderId! },
        _avg: { rating: true },
        _count: { rating: true },
      });

      await tx.riderProfile.update({
        where: { id: order.riderId! },
        data: {
          rating: aggregate._avg.rating ?? 5.0,
          ratingCount: aggregate._count.rating,
        },
      });

      return createdReview;
    });

    if (order.rider?.userId) {
      await this.notifications.createAndPush({
        userId: order.rider.userId,
        title: `Nouvel avis client (${dto.rating}/5 ⭐)`,
        body: dto.comment || `Vous avez reçu ${dto.rating} étoiles sur la course ${order.trackingNumber}.`,
        type: 'REVIEW',
        metadata: { orderId: order.id, rating: dto.rating },
      });
    }

    return review;
  }

  // ==========================================================================
  // SAVED ADDRESSES (Carnet d'adresses client)
  // ==========================================================================

  async listSavedAddresses(userId: string) {
    return this.prisma.savedAddress.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async createSavedAddress(userId: string, dto: CreateSavedAddressDto) {
    if (dto.isDefault) {
      await this.prisma.savedAddress.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return this.prisma.savedAddress.create({
      data: {
        userId,
        label: dto.label.trim(),
        commune: dto.commune.trim(),
        quartier: dto.quartier?.trim(),
        address: dto.address.trim(),
        landmark: dto.landmark?.trim(),
        contactName: dto.contactName.trim(),
        contactPhone: normalizePhoneNumber(dto.contactPhone),
        instructions: dto.instructions?.trim(),
        lat: dto.lat,
        lng: dto.lng,
        isDefault: Boolean(dto.isDefault),
      },
    });
  }

  async deleteSavedAddress(userId: string, addressId: string) {
    const deleted = await this.prisma.savedAddress.deleteMany({
      where: { id: addressId, userId },
    });
    if (deleted.count === 0) {
      throw new NotFoundException('Adresse favorite introuvable.');
    }
    return { deleted: true };
  }
}
