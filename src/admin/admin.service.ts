import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DisputeStatus,
  OrderStatus,
  PayoutStatus,
  Prisma,
  UserRole,
  WalletTxType,
} from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ORDER_RELATIONS_INCLUDE, serializeOrder } from '../orders/order.serializer.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import {
  AssignOrderRiderDto,
  ProcessPayoutDto,
  ResolveDisputeDto,
  ReviewRiderDocumentDto,
  ReviewRiderVerificationDto,
  ToggleUserActiveDto,
  UpdatePricingRuleDto,
  UpsertCategoryDto,
} from './dto/admin.dto.js';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async getOverviewStats() {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const [
      activeOrdersCount,
      deliveredTodayAgg,
      totalDeliveredAgg,
      onlineRidersCount,
      totalRidersCount,
      totalClientsCount,
      openDisputesCount,
      pendingPayoutsCount,
      pendingOtpCount,
      recentOrders,
    ] = await Promise.all([
      this.prisma.order.count({
        where: {
          status: { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] },
        },
      }),
      this.prisma.order.aggregate({
        where: {
          status: OrderStatus.DELIVERED,
          deliveredAt: { gte: startOfToday },
        },
        _sum: { priceXOF: true, platformCommissionXOF: true },
        _count: { id: true },
      }),
      this.prisma.order.aggregate({
        where: { status: OrderStatus.DELIVERED },
        _sum: { priceXOF: true, platformCommissionXOF: true },
        _count: { id: true },
      }),
      this.prisma.riderProfile.count({ where: { isOnline: true } }),
      this.prisma.riderProfile.count(),
      this.prisma.user.count({ where: { role: UserRole.CLIENT } }),
      this.prisma.dispute.count({
        where: { status: { in: [DisputeStatus.OPEN, DisputeStatus.UNDER_REVIEW] } },
      }),
      this.prisma.payoutRequest.count({ where: { status: PayoutStatus.PENDING } }),
      this.prisma.otpCode.count({
        where: {
          consumedAt: null,
          adminCodeView: { not: null },
          expiresAt: { gt: now },
        },
      }),
      this.prisma.order.findMany({
        include: ORDER_RELATIONS_INCLUDE,
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
    ]);

    return {
      kpis: {
        activeOrdersCount,
        onlineRidersCount,
        totalRidersCount,
        totalClientsCount,
        todayVolumeXOF: deliveredTodayAgg._sum.priceXOF ?? 0,
        todayCommissionXOF: deliveredTodayAgg._sum.platformCommissionXOF ?? 0,
        todayDeliveredCount: deliveredTodayAgg._count.id,
        totalVolumeXOF: totalDeliveredAgg._sum.priceXOF ?? 0,
        totalCommissionXOF: totalDeliveredAgg._sum.platformCommissionXOF ?? 0,
        totalDeliveredCount: totalDeliveredAgg._count.id,
        openDisputesCount,
        pendingPayoutsCount,
        pendingOtpCount,
      },
      recentOrders: recentOrders.map((o) =>
        serializeOrder(o, { includeDeliveryCode: true }),
      ),
    };
  }

  async listAllOrders(query: { status?: OrderStatus; page?: number; limit?: number }) {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 30)));
    const skip = (page - 1) * limit;

    const where = query.status ? { status: query.status } : {};
    const [total, items] = await Promise.all([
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
      items: items.map((o) => serializeOrder(o, { includeDeliveryCode: true })),
    };
  }

  async assignRiderManually(adminId: string, orderId: string, dto: AssignOrderRiderDto) {
    const [order, rider] = await Promise.all([
      this.prisma.order.findUnique({ where: { id: orderId } }),
      this.prisma.riderProfile.findUnique({
        where: { id: dto.riderId },
        include: { user: true },
      }),
    ]);

    if (!order) throw new NotFoundException('Commande introuvable.');
    if (!rider) throw new NotFoundException('Livreur introuvable.');

    if (
      order.status === OrderStatus.DELIVERED ||
      order.status === OrderStatus.CANCELLED
    ) {
      throw new BadRequestException('Impossible de réassigner une course terminée ou annulée.');
    }

    const updated = await this.prisma.order.update({
      where: { id: order.id },
      data: {
        riderId: rider.id,
        status:
          order.status === OrderStatus.PENDING ? OrderStatus.ASSIGNED : order.status,
        assignedAt: order.assignedAt ?? new Date(),
        statusHistory: {
          create: {
            status:
              order.status === OrderStatus.PENDING ? OrderStatus.ASSIGNED : order.status,
            changedById: adminId,
            actorRole: UserRole.ADMIN,
            note: `Assigné manuellement par l’administration à ${rider.user.name}`,
          },
        },
      },
      include: ORDER_RELATIONS_INCLUDE,
    });

    await this.logAudit(adminId, 'ASSIGN_RIDER', 'Order', order.id, {
      riderId: rider.id,
      riderName: rider.user.name,
    });

    await this.notifications.createAndPush({
      userId: rider.userId,
      title: 'Nouvelle mission assignée 🎯',
      body: `Le dispatch vous a attribué la course ${order.trackingNumber}.`,
      type: 'NEW_MISSION',
      metadata: { orderId: order.id, trackingNumber: order.trackingNumber },
    });

    const publicView = serializeOrder(updated, { includeDeliveryCode: false });
    this.realtime.broadcastOrderStatusUpdate({
      orderId: updated.id,
      trackingNumber: updated.trackingNumber,
      customerId: updated.customerId,
      status: updated.status,
      order: publicView,
    });

    return serializeOrder(updated, { includeDeliveryCode: true });
  }

  async listRiders() {
    return this.prisma.riderProfile.findMany({
      include: {
        user: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
            isActive: true,
            createdAt: true,
          },
        },
        documents: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async reviewRiderVerification(
    adminId: string,
    riderId: string,
    dto: ReviewRiderVerificationDto,
  ) {
    const rider = await this.prisma.riderProfile.update({
      where: { id: riderId },
      data: {
        verificationStatus: dto.status,
        rejectionReason: dto.rejectionReason ?? null,
        ...(dto.status !== 'VERIFIED' ? { isOnline: false } : {}),
      },
    });

    await this.logAudit(adminId, 'REVIEW_RIDER_KYC', 'RiderProfile', rider.id, {
      status: dto.status,
      rejectionReason: dto.rejectionReason,
    });

    await this.notifications.createAndPush({
      userId: rider.userId,
      title: 'Statut dossier Livreur Pro',
      body:
        dto.status === 'VERIFIED'
          ? 'Félicitations ! Votre dossier coursier Pro est validé. Vous pouvez passer EN LIGNE.'
          : `Mise à jour de votre dossier : ${dto.status} ${dto.rejectionReason ? `(${dto.rejectionReason})` : ''}`,
      type: 'KYC',
      metadata: { status: dto.status },
    });

    return rider;
  }

  async reviewRiderDocument(
    adminId: string,
    docId: string,
    dto: ReviewRiderDocumentDto,
  ) {
    const doc = await this.prisma.riderDocument.update({
      where: { id: docId },
      data: {
        status: dto.status,
        rejectionReason: dto.rejectionReason ?? null,
        reviewedById: adminId,
        reviewedAt: new Date(),
      },
    });

    await this.logAudit(adminId, 'REVIEW_DOCUMENT', 'RiderDocument', doc.id, {
      status: dto.status,
    });

    return doc;
  }

  async listUsers(role?: UserRole) {
    return this.prisma.user.findMany({
      where: role ? { role } : {},
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async toggleUserActive(adminId: string, userId: string, dto: ToggleUserActiveDto) {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { isActive: dto.isActive },
      select: { id: true, name: true, phone: true, role: true, isActive: true },
    });

    await this.logAudit(adminId, 'TOGGLE_USER_ACTIVE', 'User', userId, {
      isActive: dto.isActive,
    });

    return updated;
  }

  async listAllCategories() {
    return this.prisma.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async upsertCategory(adminId: string, dto: UpsertCategoryDto) {
    const cat = await this.prisma.category.upsert({
      where: { slug: dto.slug.trim().toLowerCase() },
      update: {
        name: dto.name.trim(),
        description: dto.description.trim(),
        ...(dto.icon ? { icon: dto.icon } : {}),
        ...(dto.badge !== undefined ? { badge: dto.badge } : {}),
        ...(dto.highlight !== undefined ? { highlight: dto.highlight } : {}),
        basePrice: dto.basePrice,
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      create: {
        slug: dto.slug.trim().toLowerCase(),
        name: dto.name.trim(),
        description: dto.description.trim(),
        icon: dto.icon ?? 'PackageCheck',
        badge: dto.badge,
        highlight: dto.highlight,
        basePrice: dto.basePrice,
        isActive: dto.isActive ?? true,
      },
    });

    await this.logAudit(adminId, 'UPSERT_CATEGORY', 'Category', cat.id, {
      slug: cat.slug,
      basePrice: cat.basePrice,
    });

    return cat;
  }

  async updatePricingRule(adminId: string, dto: UpdatePricingRuleDto) {
    const updateData = {
      ...(dto.intraZoneSurchargeXOF !== undefined
        ? { intraZoneSurchargeXOF: dto.intraZoneSurchargeXOF }
        : {}),
      ...(dto.interZoneSurchargeXOF !== undefined
        ? { interZoneSurchargeXOF: dto.interZoneSurchargeXOF }
        : {}),
      ...(dto.urgentSurchargeXOF !== undefined
        ? { urgentSurchargeXOF: dto.urgentSurchargeXOF }
        : {}),
      ...(dto.fragileSurchargeXOF !== undefined
        ? { fragileSurchargeXOF: dto.fragileSurchargeXOF }
        : {}),
      ...(dto.perKmRateXOF !== undefined ? { perKmRateXOF: dto.perKmRateXOF } : {}),
      ...(dto.minPriceXOF !== undefined ? { minPriceXOF: dto.minPriceXOF } : {}),
      ...(dto.platformCommissionPct !== undefined
        ? { platformCommissionPct: dto.platformCommissionPct }
        : {}),
      ...(dto.maxCashDebtXOF !== undefined ? { maxCashDebtXOF: dto.maxCashDebtXOF } : {}),
    };

    const rule = await this.prisma.pricingRule.upsert({
      where: { code: 'DEFAULT' },
      update: updateData,
      create: { code: 'DEFAULT', ...updateData },
    });

    await this.logAudit(adminId, 'UPDATE_PRICING_RULE', 'PricingRule', rule.id, updateData);

    return rule;
  }

  async listPayouts(status?: PayoutStatus) {
    return this.prisma.payoutRequest.findMany({
      where: status ? { status } : {},
      include: {
        rider: {
          include: {
            user: { select: { id: true, name: true, phone: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async processPayout(adminId: string, payoutId: string, dto: ProcessPayoutDto) {
    const payout = await this.prisma.payoutRequest.findUnique({
      where: { id: payoutId },
      include: { rider: true },
    });
    if (!payout) {
      throw new NotFoundException('Demande de versement introuvable.');
    }
    if (payout.status !== PayoutStatus.PENDING && payout.status !== PayoutStatus.PROCESSING) {
      throw new BadRequestException('Ce versement a déjà été traité.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const p = await tx.payoutRequest.update({
        where: { id: payout.id },
        data: {
          status: dto.status,
          externalRef: dto.externalRef,
          rejectionReason: dto.rejectionReason,
          processedById: adminId,
          processedAt: new Date(),
        },
      });

      // Si rejeté, recréditer le portefeuille du livreur !
      if (dto.status === PayoutStatus.REJECTED) {
        const freshRider = await tx.riderProfile.findUniqueOrThrow({
          where: { id: payout.riderId },
        });
        const newBalance = freshRider.walletBalanceXOF + payout.amountXOF;

        await tx.riderProfile.update({
          where: { id: payout.riderId },
          data: { walletBalanceXOF: newBalance },
        });

        await tx.walletTransaction.create({
          data: {
            riderId: payout.riderId,
            type: WalletTxType.PAYOUT_REFUND,
            amountXOF: payout.amountXOF,
            balanceAfter: newBalance,
            reference: payout.id,
            description: `Remboursement demande de retrait rejetée (${dto.rejectionReason ?? 'Non spécifié'})`,
          },
        });
      }

      return p;
    });

    await this.logAudit(adminId, 'PROCESS_PAYOUT', 'PayoutRequest', payout.id, {
      status: dto.status,
      amountXOF: payout.amountXOF,
    });

    await this.notifications.createAndPush({
      userId: payout.rider.userId,
      title:
        dto.status === PayoutStatus.COMPLETED
          ? 'Versement envoyé 💸'
          : 'Demande de retrait rejetée',
      body:
        dto.status === PayoutStatus.COMPLETED
          ? `Votre versement de ${payout.amountXOF} FCFA (${payout.channel}) a été exécuté.`
          : `Votre demande de retrait a été refusée et votre solde a été recrédité (${dto.rejectionReason ?? ''}).`,
      type: 'PAYMENT',
      metadata: { payoutId: payout.id, status: dto.status },
    });

    return updated;
  }

  async listDisputes(status?: DisputeStatus) {
    return this.prisma.dispute.findMany({
      where: status ? { status } : {},
      include: {
        order: {
          select: {
            id: true,
            trackingNumber: true,
            status: true,
            priceXOF: true,
            customerName: true,
            customerPhone: true,
          },
        },
        openedBy: { select: { id: true, name: true, phone: true, role: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async resolveDispute(adminId: string, disputeId: string, dto: ResolveDisputeDto) {
    const dispute = await this.prisma.dispute.update({
      where: { id: disputeId },
      data: {
        status: dto.status,
        resolution: dto.resolution.trim(),
        resolvedById: adminId,
        resolvedAt: new Date(),
      },
    });

    await this.logAudit(adminId, 'RESOLVE_DISPUTE', 'Dispute', dispute.id, {
      status: dto.status,
    });

    await this.notifications.createAndPush({
      userId: dispute.openedById,
      title: 'Mise à jour de votre réclamation',
      body: dto.resolution,
      type: 'DISPUTE',
      metadata: { disputeId: dispute.id, status: dto.status },
    });

    return dispute;
  }

  async listOtpCodes(activeOnly = false) {
    const now = new Date();
    const records = await this.prisma.otpCode.findMany({
      where: activeOnly
        ? {
            consumedAt: null,
            adminCodeView: { not: null },
            expiresAt: { gt: now },
          }
        : {},
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return records.map((otp) => {
      const isConsumed = otp.consumedAt !== null;
      const isExpired = !isConsumed && otp.expiresAt <= now;
      return {
        id: otp.id,
        phone: otp.phone,
        code: isConsumed || isExpired ? null : otp.adminCodeView,
        requesterName: otp.requesterName,
        requesterRole: otp.requesterRole,
        status: isConsumed ? 'CONSUMED' : isExpired ? 'EXPIRED' : 'PENDING',
        attempts: otp.attempts,
        expiresAt: otp.expiresAt.toISOString(),
        consumedAt: otp.consumedAt ? otp.consumedAt.toISOString() : null,
        createdAt: otp.createdAt.toISOString(),
      };
    });
  }

  async listAuditLogs() {
    return this.prisma.auditLog.findMany({
      include: {
        actor: { select: { id: true, name: true, email: true, role: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  private async logAudit(
    actorId: string,
    action: string,
    entityType: string,
    entityId: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.prisma.auditLog.create({
      data: {
        actorId,
        action,
        entityType,
        entityId,
        metadata: (metadata ?? {}) as Prisma.InputJsonValue,
      },
    });
  }
}
