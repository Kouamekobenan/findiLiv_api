import { OrderStatus, Prisma } from '@prisma/client';

export const ORDER_RELATIONS_INCLUDE = {
  rider: {
    include: {
      user: {
        select: { id: true, name: true, phone: true, avatarUrl: true },
      },
    },
  },
  payment: true,
  review: true,
  statusHistory: {
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.OrderInclude;

export type OrderWithRelations = Prisma.OrderGetPayload<{
  include: typeof ORDER_RELATIONS_INCLUDE;
}>;

/**
 * Formate une commande exactement selon le contrat attendu par le frontend `findliv`
 * tout en protégeant strictement le `deliveryCode` (jamais exposé au livreur).
 */
export function serializeOrder(
  order: OrderWithRelations,
  options: { includeDeliveryCode: boolean },
) {
  return {
    id: order.id,
    trackingNumber: order.trackingNumber,
    category: order.categorySlug,
    status: order.status,
    customerId: order.customerId,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    pickup: {
      commune: order.pickupCommune,
      quartier: order.pickupQuartier,
      address: order.pickupAddress,
      landmark: order.pickupLandmark,
      contactName: order.pickupContactName,
      contactPhone: order.pickupContactPhone,
      instructions: order.pickupInstructions,
      lat: order.pickupLat,
      lng: order.pickupLng,
      busCompany: order.busCompany,
      waybillCode: order.waybillCode,
    },
    dropoff: {
      commune: order.dropoffCommune,
      quartier: order.dropoffQuartier,
      address: order.dropoffAddress,
      landmark: order.dropoffLandmark,
      contactName: order.dropoffContactName,
      contactPhone: order.dropoffContactPhone,
      instructions: order.dropoffInstructions,
      lat: order.dropoffLat,
      lng: order.dropoffLng,
    },
    packageDetails: {
      title: order.packageTitle,
      description: order.packageDescription,
      isFragile: order.isFragile,
      urgent: order.isUrgent,
      prescriptionUrl: order.prescriptionUrl,
      estimatedItemCostXOF: order.estimatedItemCostXOF,
    },
    rider: order.rider
      ? {
          id: order.rider.id,
          name: order.rider.user.name,
          phone: order.rider.user.phone,
          avatarUrl: order.rider.user.avatarUrl,
          vehicleType: order.rider.vehicleType,
          vehicleModel: order.rider.vehicleModel,
          plateNumber: order.rider.plateNumber,
          rating: Number(order.rider.rating.toFixed(2)),
          completedDeliveries: order.rider.completedDeliveries,
          isOnline: order.rider.isOnline,
          currentLat:
            order.status !== OrderStatus.DELIVERED && order.status !== OrderStatus.CANCELLED
              ? order.rider.currentLat
              : null,
          currentLng:
            order.status !== OrderStatus.DELIVERED && order.status !== OrderStatus.CANCELLED
              ? order.rider.currentLng
              : null,
        }
      : undefined,
    pricing: {
      distanceKm: order.distanceKm,
      estimatedMinutes: order.estimatedMinutes,
      priceXOF: order.priceXOF,
      riderEarningsXOF: order.riderEarningsXOF,
      platformCommissionXOF: order.platformCommissionXOF,
    },
    payment: order.payment
      ? {
          id: order.payment.id,
          reference: order.payment.reference,
          method: order.payment.method,
          jekoChannel: order.payment.jekoChannel,
          payerSide: order.payment.payerSide,
          status: order.payment.status,
          amount: order.payment.amountXOF,
          deliveryFee: order.payment.deliveryFeeXOF,
          redirectUrl: order.payment.redirectUrl,
        }
      : undefined,
    ...(options.includeDeliveryCode ? { deliveryCode: order.deliveryCode } : {}),
    proofs: {
      pickupProofUrl: order.pickupProofUrl,
      deliveryProofUrl: order.deliveryProofUrl,
    },
    timestamps: {
      assignedAt: order.assignedAt,
      pickupStartedAt: order.pickupStartedAt,
      pickedUpAt: order.pickedUpAt,
      inTransitAt: order.inTransitAt,
      deliveredAt: order.deliveredAt,
      cancelledAt: order.cancelledAt,
    },
    cancelReason: order.cancelReason,
    review: order.review,
    statusHistory: order.statusHistory,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}
