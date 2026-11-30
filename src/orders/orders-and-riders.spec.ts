import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  JekoChannel,
  OrderStatus,
  PayerSide,
  PaymentMethod,
  PaymentStatus,
  RiderVerificationStatus,
  UserRole,
  VehicleType,
} from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  computeHmacSha256Hex,
  hashSecret,
  verifyHmacSignature,
  verifySecret,
} from '../common/utils/crypto.util.js';
import {
  calculateDistanceKm,
  normalizePhoneNumber,
  roundToHundredXOF,
} from '../common/utils/geo.util.js';
import { assertValidOrderTransition, canTransitionOrderStatus } from './order-state-machine.js';
import { OrderWithRelations, serializeOrder } from './order.serializer.js';
import { PaymentsService } from '../payments/payments.service.js';
import { RidersService } from '../riders/riders.service.js';

describe('Domain Utilities (Phone, Geo, Crypto & Jèko HMAC)', () => {
  it('normalizes Côte d’Ivoire phone numbers to E.164 (+225)', () => {
    expect(normalizePhoneNumber('07 48 77 82 81')).toBe('+2250748778281');
    expect(normalizePhoneNumber('+225 05 12 34 56 78')).toBe('+2250512345678');
    expect(normalizePhoneNumber('002250102030405')).toBe('+2250102030405');
  });

  it('computes realistic urban distance and rounds XOF to 100 FCFA multiples for Jèko', () => {
    const km = calculateDistanceKm(6.8812, -6.4465, 6.9055, -6.438);
    expect(km).toBeGreaterThan(2);
    expect(km).toBeLessThan(8);
    expect(roundToHundredXOF(1460)).toBe(1500);
    expect(roundToHundredXOF(1220)).toBe(1200);
  });

  it('hashes & verifies OTP/passwords and validates Jèko HMAC-SHA256 webhook signatures', () => {
    const hash = hashSecret('8241');
    expect(verifySecret('8241', hash)).toBe(true);
    expect(verifySecret('9999', hash)).toBe(false);

    const payload = JSON.stringify({ id: 'pr_123', reference: 'ORD-SIKA-8241', status: 'completed' });
    const secret = 'jeko_webhook_secret_ci';
    const sig = computeHmacSha256Hex(payload, secret);

    expect(verifyHmacSignature(payload, sig, secret)).toBe(true);
    expect(verifyHmacSignature(payload, 'deadbeef', secret)).toBe(false);
  });
});

describe('Order State Machine & Delivery Code Security', () => {
  it('enforces valid progression and blocks illegal jumps', () => {
    expect(canTransitionOrderStatus(OrderStatus.PENDING, OrderStatus.ASSIGNED)).toBe(true);
    expect(
      canTransitionOrderStatus(OrderStatus.ASSIGNED, OrderStatus.PICKUP_IN_PROGRESS),
    ).toBe(true);
    expect(
      canTransitionOrderStatus(OrderStatus.PICKUP_IN_PROGRESS, OrderStatus.PICKED_UP),
    ).toBe(true);
    expect(
      canTransitionOrderStatus(OrderStatus.PICKED_UP, OrderStatus.DELIVERY_IN_PROGRESS),
    ).toBe(true);
    expect(
      canTransitionOrderStatus(OrderStatus.DELIVERY_IN_PROGRESS, OrderStatus.DELIVERED),
    ).toBe(true);

    // Interdit de sauter directement de PENDING à DELIVERED ou d'annuler après PICKED_UP
    expect(() =>
      assertValidOrderTransition(OrderStatus.PENDING, OrderStatus.DELIVERED),
    ).toThrow(BadRequestException);
    expect(() =>
      assertValidOrderTransition(OrderStatus.PICKED_UP, OrderStatus.CANCELLED),
    ).toThrow(BadRequestException);
  });

  it('masks deliveryCode for riders and public viewers while exposing it to the customer', () => {
    const sampleOrder = {
      id: 'ord-1',
      trackingNumber: 'SIKA-8241',
      categoryId: 'cat-1',
      categorySlug: 'pharmacie',
      status: OrderStatus.DELIVERY_IN_PROGRESS,
      customerId: 'usr-client',
      customerName: 'Kouadio Michel',
      customerPhone: '+2250748778281',
      pickupCommune: 'Centre-Ville & Grand Marché',
      pickupQuartier: 'Commerce',
      pickupAddress: 'Pharmacie du Centre',
      pickupLandmark: 'Face Mairie',
      pickupContactName: 'Pharmacien',
      pickupContactPhone: '+2250500112233',
      pickupInstructions: 'Ordonnance urgente',
      pickupLat: 6.8774,
      pickupLng: -6.4502,
      busCompany: null,
      waybillCode: null,
      dropoffCommune: 'Tazibouo & Université',
      dropoffQuartier: 'Tazibouo 2',
      dropoffAddress: 'Cité U Bât C',
      dropoffLandmark: 'Portail UJLoG',
      dropoffContactName: 'Kouadio Michel',
      dropoffContactPhone: '+2250748778281',
      dropoffInstructions: null,
      dropoffLat: 6.9055,
      dropoffLng: -6.438,
      packageTitle: 'Médicaments ordonnance',
      packageDescription: null,
      isFragile: true,
      isUrgent: true,
      prescriptionUrl: null,
      estimatedItemCostXOF: null,
      riderId: 'rid-1',
      distanceKm: 4.5,
      estimatedMinutes: 16,
      priceXOF: 2000,
      platformCommissionXOF: 300,
      riderEarningsXOF: 1700,
      deliveryCode: '8241',
      deliveryCodeAttempts: 0,
      pickupProofUrl: null,
      deliveryProofUrl: null,
      assignedAt: new Date(),
      pickupStartedAt: new Date(),
      pickedUpAt: new Date(),
      inTransitAt: new Date(),
      deliveredAt: null,
      cancelledAt: null,
      cancelReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      rider: {
        id: 'rid-1',
        userId: 'usr-rider',
        vehicleType: VehicleType.MOTO,
        vehicleModel: 'Haojue 125',
        plateNumber: '6241 DL 01',
        primaryZone: 'Centre-Ville',
        whatsappPhone: '+2250701020304',
        verificationStatus: RiderVerificationStatus.VERIFIED,
        rejectionReason: null,
        isOnline: true,
        currentLat: 6.89,
        currentLng: -6.44,
        lastLocationAt: new Date(),
        rating: 4.95,
        ratingCount: 20,
        completedDeliveries: 120,
        offeredMissions: 125,
        acceptedMissions: 122,
        walletBalanceXOF: 10000,
        cashOnHandXOF: 1500,
        totalEarnedXOF: 200000,
        createdAt: new Date(),
        updatedAt: new Date(),
        user: {
          id: 'usr-rider',
          name: 'Mamadou Bakayoko',
          phone: '+2250701020304',
          avatarUrl: null,
        },
      },
      payment: {
        id: 'pay-1',
        purpose: 'ORDER_DELIVERY',
        orderId: 'ord-1',
        riderId: null,
        reference: 'ORD-SIKA-8241-AA',
        method: PaymentMethod.JEKO,
        jekoChannel: JekoChannel.WAVE,
        payerSide: PayerSide.DROPOFF,
        status: PaymentStatus.PAID,
        amountXOF: 2000,
        deliveryFeeXOF: 2000,
        jekoRequestId: 'pr_1',
        redirectUrl: 'https://pay.jeko.africa/pay_request/pr/pr_1',
        errorReason: null,
        paidAt: new Date(),
        collectedByRider: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      review: null,
      statusHistory: [],
    } as OrderWithRelations;

    const riderPayload = serializeOrder(sampleOrder, { includeDeliveryCode: false });
    expect('deliveryCode' in riderPayload).toBe(false);

    const clientPayload = serializeOrder(sampleOrder, { includeDeliveryCode: true });
    expect(clientPayload.deliveryCode).toBe('8241');
  });
});

describe('Jèko Webhook & Rider Pro Atomic Concurrency', () => {
  it('verifies Jèko HMAC webhook, enforces idempotency, and marks payment PAID', async () => {
    const secret = 'jeko_secret_test';
    const bodyObj = {
      data: {
        id: 'pr_live_99',
        reference: 'ORD-SIKA-1001',
        status: 'completed',
      },
    };
    const rawBody = Buffer.from(JSON.stringify(bodyObj));
    const validSignature = computeHmacSha256Hex(rawBody, secret);

    const mockPrisma: any = {
      webhookEvent: {
        findUnique: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'evt-1' }),
        create: vi.fn().mockResolvedValue({ id: 'evt-1' }),
      },
      payment: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'pay-99',
          purpose: 'ORDER_DELIVERY',
          status: PaymentStatus.PENDING,
          amountXOF: 1500,
          order: { id: 'ord-99', trackingNumber: 'SIKA-1001', customerId: 'usr-1' },
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn(async (cb: any) => cb(mockPrisma)),
    };

    const config = {
      get: (k: string) => (k === 'JEKO_WEBHOOK_SECRET' ? secret : undefined),
    } as unknown as ConfigService;

    const notifications = { createAndPush: vi.fn().mockResolvedValue({}) } as any;
    const realtime = { server: { to: vi.fn().mockReturnValue({ emit: vi.fn() }) } } as any;

    const service = new PaymentsService(mockPrisma, config, notifications, realtime);

    const res1 = await service.handleJekoWebhook({
      rawBody,
      signatureHeader: validSignature,
      eventHeader: 'payment_request.completed',
      payload: bodyObj,
    });
    expect(res1).toEqual({ received: true, matched: true, paymentId: 'pay-99' });
    expect(mockPrisma.payment.update).toHaveBeenCalledTimes(1);

    // Rejeu idempotent du même webhook : aucune double écriture
    const res2 = await service.handleJekoWebhook({
      rawBody,
      signatureHeader: validSignature,
      eventHeader: 'payment_request.completed',
      payload: bodyObj,
    });
    expect(res2).toEqual({ received: true, duplicate: true });
    expect(mockPrisma.payment.update).toHaveBeenCalledTimes(1);
  });

  it('prevents double-acceptance when two riders try to claim the same mission concurrently', async () => {
    const mockPrisma: any = {
      riderProfile: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'rid-2',
          userId: 'usr-rider-2',
          isOnline: true,
          verificationStatus: RiderVerificationStatus.VERIFIED,
          cashOnHandXOF: 0,
        }),
      },
      order: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'ord-race',
          payment: { method: PaymentMethod.CASH },
        }),
        count: vi.fn().mockResolvedValue(0),
        // Simule updateMany retournant count: 0 car un autre livreur vient de verrouiller la ligne !
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: vi.fn(async (cb: any) => cb(mockPrisma)),
    };

    const catalog = {
      getActivePricingRule: vi.fn().mockResolvedValue({ maxCashDebtXOF: 50000 }),
    } as any;

    const ridersService = new RidersService(
      mockPrisma,
      { get: () => 'development' } as any,
      catalog,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      ridersService.acceptMission(
        {
          sub: 'usr-rider-2',
          phone: '+2250555667788',
          name: 'Bakary Diarra',
          role: UserRole.RIDER,
          riderId: 'rid-2',
        },
        'ord-race',
      ),
    ).rejects.toThrow(ConflictException);
  });
});
