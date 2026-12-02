import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DocumentStatus,
  OrderStatus,
  PayerSide,
  PaymentMethod,
  PaymentStatus,
  RiderVerificationStatus,
  UserRole,
  WalletTxType,
} from '@prisma/client';
import { CatalogService } from '../catalog/catalog.service.js';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import { calculateDistanceKm, normalizePhoneNumber } from '../common/utils/geo.util.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { assertValidOrderTransition } from '../orders/order-state-machine.js';
import { ORDER_RELATIONS_INCLUDE, serializeOrder } from '../orders/order.serializer.js';
import { SettleRiderCashDto } from '../payments/dto/payment.dto.js';
import { PaymentsService } from '../payments/payments.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import {
  CompleteDeliveryDto,
  RequestPayoutDto,
  RiderOnboardingDto,
  SubmitRiderDocumentDto,
  UpdateAvailabilityDto,
  UpdateLocationDto,
  UpdateMissionStatusDto,
} from './dto/rider.dto.js';

@Injectable()
export class RidersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly catalogService: CatalogService,
    private readonly paymentsService: PaymentsService,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
  ) {}

  // ==========================================================================
  // ONBOARDING & KYC PRO
  // ==========================================================================

  async submitOnboarding(user: AuthenticatedUser, dto: RiderOnboardingDto) {
    const whatsapp = dto.whatsappPhone
      ? normalizePhoneNumber(dto.whatsappPhone)
      : user.phone;

    const updatedUser = await this.prisma.$transaction(async (tx) => {
      if (user.role === UserRole.CLIENT || dto.fullName) {
        await tx.user.update({
          where: { id: user.sub },
          data: {
            ...(user.role === UserRole.CLIENT ? { role: UserRole.RIDER } : {}),
            ...(dto.fullName?.trim() ? { name: dto.fullName.trim() } : {}),
          },
        });
      }

      const rider = await tx.riderProfile.upsert({
        where: { userId: user.sub },
        update: {
          vehicleType: dto.vehicleType,
          vehicleModel: dto.vehicleModel.trim(),
          plateNumber: dto.plateNumber.trim().toUpperCase(),
          primaryZone: dto.primaryZone.trim(),
          whatsappPhone: whatsapp,
        },
        create: {
          userId: user.sub,
          vehicleType: dto.vehicleType,
          vehicleModel: dto.vehicleModel.trim(),
          plateNumber: dto.plateNumber.trim().toUpperCase(),
          primaryZone: dto.primaryZone.trim(),
          whatsappPhone: whatsapp,
          verificationStatus: RiderVerificationStatus.PENDING_REVIEW,
        },
        include: {
          user: { select: { id: true, name: true, phone: true, role: true } },
          documents: true,
        },
      });

      return rider;
    });

    return {
      message: 'Candidature livreur Pro enregistrée avec succès.',
      rider: updatedUser,
    };
  }

  async listDocuments(userId: string) {
    const rider = await this.getRiderByUserIdOrThrow(userId);
    return this.prisma.riderDocument.findMany({
      where: { riderId: rider.id },
      orderBy: { createdAt: 'desc' },
    });
  }

  async submitDocument(userId: string, dto: SubmitRiderDocumentDto) {
    const rider = await this.getRiderByUserIdOrThrow(userId);

    return this.prisma.riderDocument.upsert({
      where: {
        riderId_type: {
          riderId: rider.id,
          type: dto.type,
        },
      },
      update: {
        fileUrl: dto.fileUrl,
        documentNumber: dto.documentNumber,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        status: DocumentStatus.PENDING,
        rejectionReason: null,
      },
      create: {
        riderId: rider.id,
        type: dto.type,
        fileUrl: dto.fileUrl,
        documentNumber: dto.documentNumber,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        status: DocumentStatus.PENDING,
      },
    });
  }

  // ==========================================================================
  // DASHBOARD PRO, DISPONIBILITÉ & POSITION GPS
  // ==========================================================================

  async getProDashboard(userId: string) {
    const rider = await this.prisma.riderProfile.findUnique({
      where: { userId },
      include: {
        user: { select: { id: true, name: true, phone: true, avatarUrl: true } },
        documents: true,
      },
    });
    if (!rider) {
      throw new NotFoundException(
        'Profil livreur introuvable. Veuillez compléter votre inscription coursier (/riders/onboarding).',
      );
    }

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayOfWeek = (now.getDay() + 6) % 7; // Lundi = 0
    const startOfWeek = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - dayOfWeek,
    );

    const [todayAgg, weekAgg, activeOrder, availableOrders] = await Promise.all([
      this.prisma.order.aggregate({
        where: {
          riderId: rider.id,
          status: OrderStatus.DELIVERED,
          deliveredAt: { gte: startOfToday },
        },
        _sum: { riderEarningsXOF: true, priceXOF: true },
        _count: { id: true },
      }),
      this.prisma.order.aggregate({
        where: {
          riderId: rider.id,
          status: OrderStatus.DELIVERED,
          deliveredAt: { gte: startOfWeek },
        },
        _sum: { riderEarningsXOF: true, priceXOF: true },
        _count: { id: true },
      }),
      this.prisma.order.findFirst({
        where: {
          riderId: rider.id,
          status: {
            in: [
              OrderStatus.ASSIGNED,
              OrderStatus.PICKUP_IN_PROGRESS,
              OrderStatus.PICKED_UP,
              OrderStatus.DELIVERY_IN_PROGRESS,
            ],
          },
        },
        include: ORDER_RELATIONS_INCLUDE,
        orderBy: { assignedAt: 'desc' },
      }),
      this.prisma.order.findMany({
        where: {
          status: OrderStatus.PENDING,
          riderId: null,
        },
        include: ORDER_RELATIONS_INCLUDE,
        orderBy: [{ isUrgent: 'desc' }, { createdAt: 'desc' }],
        take: 10,
      }),
    ]);

    const acceptanceRatePct =
      rider.offeredMissions > 0
        ? Math.min(100, Math.round((rider.acceptedMissions / rider.offeredMissions) * 100))
        : 100;

    return {
      profile: {
        id: rider.id,
        name: rider.user.name,
        phone: rider.user.phone,
        avatarUrl: rider.user.avatarUrl,
        vehicleType: rider.vehicleType,
        vehicleModel: rider.vehicleModel,
        plateNumber: rider.plateNumber,
        primaryZone: rider.primaryZone,
        verificationStatus: rider.verificationStatus,
        isOnline: rider.isOnline,
        rating: Number(rider.rating.toFixed(2)),
        ratingCount: rider.ratingCount,
        completedDeliveries: rider.completedDeliveries,
        acceptanceRatePct,
        documentsCount: rider.documents.length,
      },
      metrics: {
        todayEarningsXOF: todayAgg._sum.riderEarningsXOF ?? 0,
        todayGrossXOF: todayAgg._sum.priceXOF ?? 0,
        todayDeliveriesCount: todayAgg._count.id,
        weekEarningsXOF: weekAgg._sum.riderEarningsXOF ?? 0,
        weekDeliveriesCount: weekAgg._count.id,
        walletBalanceXOF: rider.walletBalanceXOF,
        cashOnHandXOF: rider.cashOnHandXOF,
        totalEarnedXOF: rider.totalEarnedXOF,
      },
      activeMission: activeOrder
        ? serializeOrder(activeOrder, { includeDeliveryCode: false })
        : null,
      availableMissions: availableOrders.map((o) =>
        serializeOrder(o, { includeDeliveryCode: false }),
      ),
    };
  }

  async updateAvailability(userId: string, dto: UpdateAvailabilityDto) {
    const rider = await this.getRiderByUserIdOrThrow(userId);

    if (
      dto.isOnline &&
      (rider.verificationStatus === RiderVerificationStatus.SUSPENDED ||
        rider.verificationStatus === RiderVerificationStatus.REJECTED)
    ) {
      throw new ForbiddenException(
        'Votre compte livreur est suspendu ou non validé. Veuillez vérifier vos documents KYC.',
      );
    }

    if (
      dto.isOnline &&
      this.config.get<string>('NODE_ENV') === 'production' &&
      rider.verificationStatus !== RiderVerificationStatus.VERIFIED
    ) {
      throw new ForbiddenException(
        'Vos documents administratifs sont en cours de vérification par l’équipe Sika Livraison.',
      );
    }

    return this.prisma.riderProfile.update({
      where: { id: rider.id },
      data: {
        isOnline: dto.isOnline,
        ...(dto.lat !== undefined ? { currentLat: dto.lat } : {}),
        ...(dto.lng !== undefined ? { currentLng: dto.lng } : {}),
        ...(dto.lat !== undefined ? { lastLocationAt: new Date() } : {}),
      },
    });
  }

  async updateLocation(userId: string, dto: UpdateLocationDto) {
    const rider = await this.getRiderByUserIdOrThrow(userId);

    const updated = await this.prisma.riderProfile.update({
      where: { id: rider.id },
      data: {
        currentLat: dto.lat,
        currentLng: dto.lng,
        lastLocationAt: new Date(),
      },
    });

    // Diffuse également en temps réel aux clients suivant les courses en cours de ce livreur
    const activeOrders = await this.prisma.order.findMany({
      where: {
        riderId: rider.id,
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

    for (const ord of activeOrders) {
      this.realtime.server?.to(`order:${ord.trackingNumber}`).emit('order:rider-location', {
        orderId: ord.id,
        trackingNumber: ord.trackingNumber,
        riderId: rider.id,
        lat: dto.lat,
        lng: dto.lng,
        updatedAt: new Date().toISOString(),
      });
    }

    return {
      riderId: updated.id,
      currentLat: updated.currentLat,
      currentLng: updated.currentLng,
      lastLocationAt: updated.lastLocationAt,
    };
  }

  // ==========================================================================
  // MISSIONS : DISPONIBLES, ACTIVES, ACCEPTATION ATOMIQUE & VALIDATION CODE
  // ==========================================================================

  async listAvailableMissions(userId: string, zoneFilter?: string) {
    const rider = await this.getRiderByUserIdOrThrow(userId);

    const pendingOrders = await this.prisma.order.findMany({
      where: {
        status: OrderStatus.PENDING,
        riderId: null,
        ...(zoneFilter
          ? { pickupCommune: { contains: zoneFilter, mode: 'insensitive' } }
          : {}),
      },
      include: ORDER_RELATIONS_INCLUDE,
      orderBy: [{ isUrgent: 'desc' }, { createdAt: 'desc' }],
      take: 40,
    });

    const items = pendingOrders.map((o) => {
      const serialized = serializeOrder(o, { includeDeliveryCode: false });
      const distanceFromRiderKm =
        rider.currentLat != null &&
        rider.currentLng != null &&
        o.pickupLat != null &&
        o.pickupLng != null
          ? calculateDistanceKm(rider.currentLat, rider.currentLng, o.pickupLat, o.pickupLng)
          : null;

      return {
        ...serialized,
        distanceFromRiderKm,
      };
    });

    items.sort((a, b) => {
      if (a.packageDetails.urgent !== b.packageDetails.urgent) {
        return a.packageDetails.urgent ? -1 : 1;
      }
      if (a.distanceFromRiderKm != null && b.distanceFromRiderKm != null) {
        return a.distanceFromRiderKm - b.distanceFromRiderKm;
      }
      return 0;
    });

    return items;
  }

  async listActiveMissions(userId: string) {
    const rider = await this.getRiderByUserIdOrThrow(userId);
    const active = await this.prisma.order.findMany({
      where: {
        riderId: rider.id,
        status: {
          in: [
            OrderStatus.ASSIGNED,
            OrderStatus.PICKUP_IN_PROGRESS,
            OrderStatus.PICKED_UP,
            OrderStatus.DELIVERY_IN_PROGRESS,
          ],
        },
      },
      include: ORDER_RELATIONS_INCLUDE,
      orderBy: { assignedAt: 'desc' },
    });

    return active.map((o) => serializeOrder(o, { includeDeliveryCode: false }));
  }

  async listMissionHistory(
    userId: string,
    query: { page?: number; limit?: number; status?: 'DELIVERED' | 'CANCELLED' },
  ) {
    const rider = await this.getRiderByUserIdOrThrow(userId);
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(50, Math.max(1, Number(query.limit ?? 20)));
    const skip = (page - 1) * limit;

    const where = {
      riderId: rider.id,
      status: query.status
        ? query.status
        : { in: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] },
    };

    const [total, orders] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        include: ORDER_RELATIONS_INCLUDE,
        orderBy: { updatedAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
      items: orders.map((o) => serializeOrder(o, { includeDeliveryCode: false })),
    };
  }

  async acceptMission(user: AuthenticatedUser, orderId: string) {
    const rider = await this.getRiderByUserIdOrThrow(user.sub);

    if (!rider.isOnline) {
      throw new BadRequestException(
        'Passez votre statut sur DISPONIBLE (EN LIGNE) avant d’accepter une mission.',
      );
    }

    if (
      rider.verificationStatus === RiderVerificationStatus.SUSPENDED ||
      rider.verificationStatus === RiderVerificationStatus.REJECTED
    ) {
      throw new ForbiddenException('Votre compte livreur ne peut pas accepter de courses.');
    }

    // Contrôle du plafond d'espèces encaissées non reversées
    const rule = await this.catalogService.getActivePricingRule();
    const targetOrder = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { payment: true },
    });
    if (!targetOrder) {
      throw new NotFoundException('Mission introuvable.');
    }

    if (
      targetOrder.payment?.method === PaymentMethod.CASH &&
      rider.cashOnHandXOF >= rule.maxCashDebtXOF
    ) {
      throw new ForbiddenException(
        `Plafond d’espèces atteint (${rider.cashOnHandXOF} FCFA). Veuillez reverser vos commissions espèces via Jèko pour accepter de nouvelles courses Cash.`,
      );
    }

    // Verrouillage atomique anti-concurrence : 1 seul livreur peut remporter la mission
    await this.prisma.$transaction(async (tx) => {
      const activeCount = await tx.order.count({
        where: {
          riderId: rider.id,
          status: {
            in: [
              OrderStatus.ASSIGNED,
              OrderStatus.PICKUP_IN_PROGRESS,
              OrderStatus.PICKED_UP,
              OrderStatus.DELIVERY_IN_PROGRESS,
            ],
          },
        },
      });
      if (activeCount >= 2) {
        throw new BadRequestException(
          'Vous avez déjà 2 courses actives en simultané. Terminez une livraison avant d’en accepter une nouvelle.',
        );
      }

      const claimed = await tx.order.updateMany({
        where: {
          id: orderId,
          status: OrderStatus.PENDING,
          riderId: null,
        },
        data: {
          status: OrderStatus.ASSIGNED,
          riderId: rider.id,
          assignedAt: new Date(),
        },
      });

      if (claimed.count === 0) {
        throw new ConflictException(
          'Cette course vient tout juste d’être prise en charge par un autre livreur.',
        );
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId,
          status: OrderStatus.ASSIGNED,
          changedById: user.sub,
          actorRole: UserRole.RIDER,
          note: `Prise en charge par le coursier ${user.name}`,
          lat: rider.currentLat,
          lng: rider.currentLng,
        },
      });

      await tx.riderProfile.update({
        where: { id: rider.id },
        data: {
          offeredMissions: { increment: 1 },
          acceptedMissions: { increment: 1 },
        },
      });
    });

    const updatedOrder = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: ORDER_RELATIONS_INCLUDE,
    });

    const publicView = serializeOrder(updatedOrder, { includeDeliveryCode: false });

    this.realtime.broadcastMissionTaken(updatedOrder.id, updatedOrder.trackingNumber, rider.id);
    this.realtime.broadcastOrderStatusUpdate({
      orderId: updatedOrder.id,
      trackingNumber: updatedOrder.trackingNumber,
      customerId: updatedOrder.customerId,
      status: updatedOrder.status,
      order: publicView,
    });

    if (updatedOrder.customerId) {
      await this.notifications.createAndPush({
        userId: updatedOrder.customerId,
        title: 'Livreur assigné 🏍️',
        body: `${user.name} a accepté votre course ${updatedOrder.trackingNumber} et se prépare à partir.`,
        type: 'ORDER_STATUS',
        metadata: { orderId: updatedOrder.id, trackingNumber: updatedOrder.trackingNumber },
      });
    }

    return publicView;
  }

  async updateMissionStatus(
    user: AuthenticatedUser,
    orderId: string,
    dto: UpdateMissionStatusDto,
  ) {
    const rider = await this.getRiderByUserIdOrThrow(user.sub);
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { payment: true },
    });

    if (!order || order.riderId !== rider.id) {
      throw new NotFoundException('Mission introuvable ou non attribuée à votre compte.');
    }

    assertValidOrderTransition(order.status, dto.status);

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: dto.status,
          ...(dto.status === OrderStatus.PICKUP_IN_PROGRESS ? { pickupStartedAt: now } : {}),
          ...(dto.status === OrderStatus.PICKED_UP
            ? {
                pickedUpAt: now,
                ...(dto.pickupProofUrl ? { pickupProofUrl: dto.pickupProofUrl } : {}),
              }
            : {}),
          ...(dto.status === OrderStatus.DELIVERY_IN_PROGRESS ? { inTransitAt: now } : {}),
        },
      });

      // Si paiement Cash à l'enlèvement (PICKUP), on note l'encaissement dès le retrait du colis
      if (
        dto.status === OrderStatus.PICKED_UP &&
        order.payment?.method === PaymentMethod.CASH &&
        order.payment.payerSide === PayerSide.PICKUP &&
        order.payment.status === PaymentStatus.PENDING
      ) {
        await tx.payment.update({
          where: { id: order.payment.id },
          data: {
            status: PaymentStatus.PAID,
            paidAt: now,
            collectedByRider: true,
          },
        });
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          status: dto.status,
          changedById: user.sub,
          actorRole: UserRole.RIDER,
          note: dto.note,
          lat: dto.lat ?? rider.currentLat,
          lng: dto.lng ?? rider.currentLng,
        },
      });
    });

    const updatedOrder = await this.prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: ORDER_RELATIONS_INCLUDE,
    });
    const publicView = serializeOrder(updatedOrder, { includeDeliveryCode: false });

    this.realtime.broadcastOrderStatusUpdate({
      orderId: updatedOrder.id,
      trackingNumber: updatedOrder.trackingNumber,
      customerId: updatedOrder.customerId,
      status: updatedOrder.status,
      order: publicView,
    });

    if (updatedOrder.customerId) {
      const statusLabels: Partial<Record<OrderStatus, string>> = {
        [OrderStatus.PICKUP_IN_PROGRESS]: 'Votre livreur est en route vers le point d’enlèvement.',
        [OrderStatus.PICKED_UP]: 'Votre article a été récupéré avec succès !',
        [OrderStatus.DELIVERY_IN_PROGRESS]: 'Votre livreur est en route vers le destinataire.',
      };
      await this.notifications.createAndPush({
        userId: updatedOrder.customerId,
        title: `Suivi ${updatedOrder.trackingNumber}`,
        body: statusLabels[dto.status] ?? 'Statut de votre commande mis à jour.',
        type: 'ORDER_STATUS',
        metadata: { orderId: updatedOrder.id, status: dto.status },
      });
    }

    return publicView;
  }

  async completeDeliveryWithCode(
    user: AuthenticatedUser,
    orderId: string,
    dto: CompleteDeliveryDto,
  ) {
    const rider = await this.getRiderByUserIdOrThrow(user.sub);
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { payment: true },
    });

    if (!order || order.riderId !== rider.id) {
      throw new NotFoundException('Mission introuvable ou non attribuée à votre compte.');
    }

    if (order.status === OrderStatus.DELIVERED) {
      throw new BadRequestException('Cette mission a déjà été clôturée.');
    }

    if (
      order.status !== OrderStatus.DELIVERY_IN_PROGRESS &&
      order.status !== OrderStatus.PICKED_UP
    ) {
      throw new BadRequestException(
        `Impossible de valider la remise depuis l’état "${order.status}". Confirmez d’abord la récupération du colis.`,
      );
    }

    if (order.deliveryCodeAttempts >= 5) {
      throw new ForbiddenException(
        'Trop de tentatives erronées sur le code secret. Ouvrez un litige ou contactez le support FindLiv.',
      );
    }

    if (dto.deliveryCode.trim() !== order.deliveryCode) {
      const updated = await this.prisma.order.update({
        where: { id: order.id },
        data: { deliveryCodeAttempts: { increment: 1 } },
      });
      const remaining = Math.max(0, 5 - updated.deliveryCodeAttempts);
      throw new BadRequestException(
        `Code secret incorrect. Demandez le code à 4 chiffres au destinataire (${remaining} essai(s) restant(s)).`,
      );
    }

    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: OrderStatus.DELIVERED,
          deliveredAt: now,
          ...(order.inTransitAt ? {} : { inTransitAt: now }),
          ...(dto.deliveryProofUrl ? { deliveryProofUrl: dto.deliveryProofUrl } : {}),
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          status: OrderStatus.DELIVERED,
          changedById: user.sub,
          actorRole: UserRole.RIDER,
          note: 'Remise validée par code secret à 4 chiffres',
          lat: dto.lat ?? rider.currentLat,
          lng: dto.lng ?? rider.currentLng,
        },
      });

      const currentRider = await tx.riderProfile.findUniqueOrThrow({
        where: { id: rider.id },
      });

      const isCashOrder = !order.payment || order.payment.method === PaymentMethod.CASH;

      if (isCashOrder) {
        if (order.payment && order.payment.status !== PaymentStatus.PAID) {
          await tx.payment.update({
            where: { id: order.payment.id },
            data: {
              status: PaymentStatus.PAID,
              paidAt: now,
              collectedByRider: true,
            },
          });
        }

        // Le livreur a encaissé 100% du cash en main propre : il garde sa part (riderEarningsXOF)
        // et doit la commission plateforme (platformCommissionXOF).
        const newWalletBalance = currentRider.walletBalanceXOF - order.platformCommissionXOF;
        const newCashOnHand = currentRider.cashOnHandXOF + order.platformCommissionXOF;

        await tx.riderProfile.update({
          where: { id: rider.id },
          data: {
            completedDeliveries: { increment: 1 },
            totalEarnedXOF: { increment: order.riderEarningsXOF },
            walletBalanceXOF: newWalletBalance,
            cashOnHandXOF: newCashOnHand,
          },
        });

        await tx.walletTransaction.create({
          data: {
            riderId: rider.id,
            orderId: order.id,
            type: WalletTxType.CASH_COMMISSION_DEBT,
            amountXOF: -order.platformCommissionXOF,
            balanceAfter: newWalletBalance,
            reference: order.trackingNumber,
            description: `Course Cash ${order.trackingNumber} (${order.priceXOF} FCFA encaissés — gain net ${order.riderEarningsXOF} FCFA, commission ${order.platformCommissionXOF} FCFA)`,
          },
        });
      } else {
        // Paiement Mobile Money via Jèko : la plateforme crédite la part nette du livreur
        const newWalletBalance = currentRider.walletBalanceXOF + order.riderEarningsXOF;

        await tx.riderProfile.update({
          where: { id: rider.id },
          data: {
            completedDeliveries: { increment: 1 },
            totalEarnedXOF: { increment: order.riderEarningsXOF },
            walletBalanceXOF: newWalletBalance,
          },
        });

        await tx.walletTransaction.create({
          data: {
            riderId: rider.id,
            orderId: order.id,
            type: WalletTxType.DELIVERY_EARNING,
            amountXOF: order.riderEarningsXOF,
            balanceAfter: newWalletBalance,
            reference: order.trackingNumber,
            description: `Gain net course Mobile Money ${order.trackingNumber}`,
          },
        });
      }
    });

    const deliveredOrder = await this.prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: ORDER_RELATIONS_INCLUDE,
    });
    const publicView = serializeOrder(deliveredOrder, { includeDeliveryCode: false });

    this.realtime.broadcastOrderStatusUpdate({
      orderId: deliveredOrder.id,
      trackingNumber: deliveredOrder.trackingNumber,
      customerId: deliveredOrder.customerId,
      status: OrderStatus.DELIVERED,
      order: publicView,
    });

    if (deliveredOrder.customerId) {
      await this.notifications.createAndPush({
        userId: deliveredOrder.customerId,
        title: 'Colis livré avec succès ✅',
        body: `Votre course ${deliveredOrder.trackingNumber} a été remise contre le code de sécurité. N’hésitez pas à noter votre livreur !`,
        type: 'ORDER_STATUS',
        metadata: { orderId: deliveredOrder.id, trackingNumber: deliveredOrder.trackingNumber },
      });
    }

    return publicView;
  }

  // ==========================================================================
  // PORTEFEUILLE PRO, GAINS, REVERSEMENTS CASH & RETRAITS (PAYOUTS)
  // ==========================================================================

  async getEarningsAndWallet(userId: string) {
    const rider = await this.getRiderByUserIdOrThrow(userId);

    const [transactions, payouts] = await Promise.all([
      this.prisma.walletTransaction.findMany({
        where: { riderId: rider.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.payoutRequest.findMany({
        where: { riderId: rider.id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);

    return {
      walletBalanceXOF: rider.walletBalanceXOF,
      cashOnHandXOF: rider.cashOnHandXOF,
      totalEarnedXOF: rider.totalEarnedXOF,
      completedDeliveries: rider.completedDeliveries,
      transactions,
      payouts,
    };
  }

  async requestPayout(userId: string, dto: RequestPayoutDto) {
    const rider = await this.getRiderByUserIdOrThrow(userId);

    if (rider.walletBalanceXOF < dto.amountXOF) {
      throw new BadRequestException(
        `Solde disponible insuffisant (${rider.walletBalanceXOF} FCFA disponibles pour un retrait de ${dto.amountXOF} FCFA).`,
      );
    }

    const destinationPhone = normalizePhoneNumber(dto.destinationPhone);

    return this.prisma.$transaction(async (tx) => {
      const freshRider = await tx.riderProfile.findUniqueOrThrow({
        where: { id: rider.id },
      });
      if (freshRider.walletBalanceXOF < dto.amountXOF) {
        throw new BadRequestException('Solde insuffisant.');
      }

      const newBalance = freshRider.walletBalanceXOF - dto.amountXOF;

      await tx.riderProfile.update({
        where: { id: rider.id },
        data: { walletBalanceXOF: newBalance },
      });

      const payout = await tx.payoutRequest.create({
        data: {
          riderId: rider.id,
          amountXOF: dto.amountXOF,
          channel: dto.channel,
          destinationPhone,
        },
      });

      await tx.walletTransaction.create({
        data: {
          riderId: rider.id,
          type: WalletTxType.PAYOUT_DEBIT,
          amountXOF: -dto.amountXOF,
          balanceAfter: newBalance,
          reference: payout.id,
          description: `Demande de retrait Mobile Money (${dto.channel} -> ${destinationPhone})`,
        },
      });

      return payout;
    });
  }

  async settleCashViaJeko(userId: string, dto: SettleRiderCashDto) {
    const rider = await this.getRiderByUserIdOrThrow(userId);
    return this.paymentsService.initiateRiderCashSettlement(rider.id, dto);
  }

  private async getRiderByUserIdOrThrow(userId: string) {
    const rider = await this.prisma.riderProfile.findUnique({
      where: { userId },
    });
    if (!rider) {
      throw new NotFoundException(
        'Aucun espace livreur associé à ce compte. Complétez d’abord votre profil coursier.',
      );
    }
    return rider;
  }
}
