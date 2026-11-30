import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  JekoChannel,
  PayerSide,
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
  Prisma,
  WalletTxType,
} from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { sha256Hex, verifyHmacSignature } from '../common/utils/crypto.util.js';
import { roundToHundredXOF } from '../common/utils/geo.util.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { InitiateJekoCheckoutDto, SettleRiderCashDto } from './dto/payment.dto.js';

interface JekoApiResponse {
  id: string;
  redirectUrl: string;
  status: string;
  reference: string;
  errorReason?: string | null;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async createPaymentForOrder(params: {
    tx?: Prisma.TransactionClient;
    orderId: string;
    trackingNumber: string;
    amountXOF: number;
    deliveryFeeXOF: number;
    method: PaymentMethod;
    payerSide: PayerSide;
    jekoChannel?: JekoChannel;
    successUrl?: string;
    errorUrl?: string;
  }) {
    const db = params.tx ?? this.prisma;
    const reference = `ORD-${params.trackingNumber}-${randomBytes(3).toString('hex').toUpperCase()}`;

    if (params.method === PaymentMethod.CASH) {
      return db.payment.create({
        data: {
          purpose: PaymentPurpose.ORDER_DELIVERY,
          orderId: params.orderId,
          reference,
          method: PaymentMethod.CASH,
          payerSide: params.payerSide,
          status: PaymentStatus.PENDING,
          amountXOF: params.amountXOF,
          deliveryFeeXOF: params.deliveryFeeXOF,
        },
      });
    }

    const channel = params.jekoChannel ?? JekoChannel.WAVE;
    const jekoResult = await this.callJekoCreatePaymentRequest({
      reference,
      amountXOF: params.amountXOF,
      channel,
      successUrl: params.successUrl,
      errorUrl: params.errorUrl,
    });

    return db.payment.create({
      data: {
        purpose: PaymentPurpose.ORDER_DELIVERY,
        orderId: params.orderId,
        reference,
        method: PaymentMethod.JEKO,
        jekoChannel: channel,
        payerSide: params.payerSide,
        status: PaymentStatus.PENDING,
        amountXOF: params.amountXOF,
        deliveryFeeXOF: params.deliveryFeeXOF,
        jekoRequestId: jekoResult.id,
        redirectUrl: jekoResult.redirectUrl,
      },
    });
  }

  async retryOrderJekoCheckout(orderId: string, dto: InitiateJekoCheckoutDto) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { payment: true },
    });
    if (!order) {
      throw new NotFoundException('Commande introuvable.');
    }
    if (order.payment?.status === PaymentStatus.PAID) {
      throw new BadRequestException('Cette commande est déjà réglée.');
    }

    const reference = `ORD-${order.trackingNumber}-${randomBytes(3).toString('hex').toUpperCase()}`;
    const jekoResult = await this.callJekoCreatePaymentRequest({
      reference,
      amountXOF: order.priceXOF,
      channel: dto.channel,
      successUrl: dto.successUrl,
      errorUrl: dto.errorUrl,
    });

    if (order.payment) {
      return this.prisma.payment.update({
        where: { id: order.payment.id },
        data: {
          reference,
          method: PaymentMethod.JEKO,
          jekoChannel: dto.channel,
          status: PaymentStatus.PENDING,
          jekoRequestId: jekoResult.id,
          redirectUrl: jekoResult.redirectUrl,
          errorReason: null,
        },
      });
    }

    return this.prisma.payment.create({
      data: {
        purpose: PaymentPurpose.ORDER_DELIVERY,
        orderId: order.id,
        reference,
        method: PaymentMethod.JEKO,
        jekoChannel: dto.channel,
        status: PaymentStatus.PENDING,
        amountXOF: order.priceXOF,
        deliveryFeeXOF: order.priceXOF,
        jekoRequestId: jekoResult.id,
        redirectUrl: jekoResult.redirectUrl,
      },
    });
  }

  async initiateRiderCashSettlement(riderId: string, dto: SettleRiderCashDto) {
    const amountXOF = roundToHundredXOF(dto.amountXOF);
    const rider = await this.prisma.riderProfile.findUnique({
      where: { id: riderId },
    });
    if (!rider) {
      throw new NotFoundException('Profil livreur introuvable.');
    }

    const reference = `SETTLE-${rider.id.slice(0, 6).toUpperCase()}-${randomBytes(3).toString('hex').toUpperCase()}`;
    const jekoResult = await this.callJekoCreatePaymentRequest({
      reference,
      amountXOF,
      channel: dto.channel,
    });

    return this.prisma.payment.create({
      data: {
        purpose: PaymentPurpose.RIDER_CASH_SETTLEMENT,
        riderId: rider.id,
        reference,
        method: PaymentMethod.JEKO,
        jekoChannel: dto.channel,
        status: PaymentStatus.PENDING,
        amountXOF,
        deliveryFeeXOF: 0,
        jekoRequestId: jekoResult.id,
        redirectUrl: jekoResult.redirectUrl,
      },
    });
  }

  async handleJekoWebhook(params: {
    rawBody: Buffer | string;
    signatureHeader?: string;
    eventHeader?: string;
    payload: Record<string, unknown>;
  }) {
    const webhookSecret = this.config.get<string>('JEKO_WEBHOOK_SECRET');
    if (webhookSecret) {
      const valid = verifyHmacSignature(
        params.rawBody,
        params.signatureHeader ?? '',
        webhookSecret,
      );
      if (!valid) {
        throw new UnauthorizedException('Signature Jeko-Signature HMAC-SHA256 invalide.');
      }
    }

    const dataObj =
      params.payload.data && typeof params.payload.data === 'object'
        ? (params.payload.data as Record<string, unknown>)
        : params.payload;

    const jekoRequestId = typeof dataObj.id === 'string' ? dataObj.id : '';
    const reference = typeof dataObj.reference === 'string' ? dataObj.reference : '';
    const statusCandidate =
      typeof dataObj.status === 'string' ? dataObj.status : (params.eventHeader ?? '');
    const rawStatus = statusCandidate.toLowerCase();

    const eventKey = sha256Hex(`${jekoRequestId}:${reference}:${rawStatus}`);
    const alreadyProcessed = await this.prisma.webhookEvent.findUnique({
      where: { eventKey },
    });
    if (alreadyProcessed) {
      return { received: true, duplicate: true };
    }

    const payment = await this.prisma.payment.findFirst({
      where: {
        OR: [
          ...(jekoRequestId ? [{ jekoRequestId }] : []),
          ...(reference ? [{ reference }] : []),
        ],
      },
      include: {
        order: true,
        rider: true,
      },
    });

    await this.prisma.webhookEvent.create({
      data: {
        provider: 'JEKO',
        eventKey,
        eventType: params.eventHeader ?? rawStatus ?? 'unknown',
        payload: params.payload as Prisma.InputJsonValue,
      },
    });

    if (!payment) {
      this.logger.warn(`Webhook Jèko reçu pour une transaction inconnue (ref=${reference}, id=${jekoRequestId})`);
      return { received: true, matched: false };
    }

    const isSuccess = ['success', 'succeeded', 'completed', 'paid'].some((s) =>
      rawStatus.includes(s),
    );
    const isFailed = ['failed', 'error', 'cancelled', 'expired'].some((s) =>
      rawStatus.includes(s),
    );

    if (isSuccess && payment.status !== PaymentStatus.PAID) {
      await this.prisma.$transaction(async (tx) => {
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: PaymentStatus.PAID,
            paidAt: new Date(),
          },
        });

        // Si c'est un reversement d'espèces d'un livreur Pro
        if (payment.purpose === PaymentPurpose.RIDER_CASH_SETTLEMENT && payment.riderId) {
          const rider = await tx.riderProfile.findUniqueOrThrow({
            where: { id: payment.riderId },
          });
          const newBalance = rider.walletBalanceXOF + payment.amountXOF;
          const newCashOnHand = Math.max(0, rider.cashOnHandXOF - payment.amountXOF);

          await tx.riderProfile.update({
            where: { id: rider.id },
            data: {
              walletBalanceXOF: newBalance,
              cashOnHandXOF: newCashOnHand,
            },
          });

          await tx.walletTransaction.create({
            data: {
              riderId: rider.id,
              type: WalletTxType.CASH_SETTLEMENT,
              amountXOF: payment.amountXOF,
              balanceAfter: newBalance,
              reference: payment.reference,
              description: `Reversement espèces via Jèko (${payment.jekoChannel ?? 'WAVE'})`,
            },
          });
        }
      });

      if (payment.order?.customerId) {
        await this.notifications.createAndPush({
          userId: payment.order.customerId,
          title: 'Paiement confirmé',
          body: `Votre paiement de ${payment.amountXOF} FCFA pour la course ${payment.order.trackingNumber} a été validé.`,
          type: 'PAYMENT',
          metadata: { orderId: payment.order.id, trackingNumber: payment.order.trackingNumber },
        });
      }

      if (payment.order) {
        this.realtime.server
          ?.to(`order:${payment.order.trackingNumber}`)
          .emit('order:payment-updated', {
            orderId: payment.order.id,
            trackingNumber: payment.order.trackingNumber,
            status: PaymentStatus.PAID,
          });
      }
    } else if (isFailed && payment.status === PaymentStatus.PENDING) {
      const errorReason =
        typeof dataObj.errorReason === 'string'
          ? dataObj.errorReason
          : 'Paiement échoué ou annulé';
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.FAILED,
          errorReason,
        },
      });
    }

    return { received: true, matched: true, paymentId: payment.id };
  }

  private async callJekoCreatePaymentRequest(params: {
    reference: string;
    amountXOF: number;
    channel: JekoChannel;
    successUrl?: string;
    errorUrl?: string;
  }): Promise<JekoApiResponse> {
    const baseUrl = this.config.get<string>('JEKO_BASE_URL') || 'https://api.jeko.africa';
    const storeId = this.config.get<string>('JEKO_STORE_ID');
    const apiKey = this.config.get<string>('JEKO_API_KEY');
    const apiKeyId = this.config.get<string>('JEKO_API_KEY_ID');

    const successUrl =
      params.successUrl ||
      this.config.get<string>('JEKO_SUCCESS_URL') ||
      'https://findlivraison.vercel.app/historique?payment=success';
    const errorUrl =
      params.errorUrl ||
      this.config.get<string>('JEKO_ERROR_URL') ||
      'https://findlivraison.vercel.app/commander/recapitulatif?payment=error';

    // Montant en centimes multiple de 100 (ex: 1500 FCFA -> 150000)
    const roundedXOF = roundToHundredXOF(params.amountXOF);
    const amountCents = roundedXOF * 100;

    if (!apiKey || !apiKeyId || !storeId) {
      const mockId = `jeko_sim_${randomBytes(8).toString('hex')}`;
      this.logger.warn(
        `[JEKO DEV SIMULATION] Clés Jèko absentes de .env — URL de paiement simulée générée (${mockId}, ${amountCents} cents XOF).`,
      );
      return {
        id: mockId,
        reference: params.reference,
        status: 'pending',
        redirectUrl: `https://pay.jeko.africa/pay_request/pr/${mockId}?simulated=true&ref=${encodeURIComponent(params.reference)}`,
      };
    }

    const response = await fetch(`${baseUrl}/partner_api/payment_requests`, {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'X-API-KEY-ID': apiKeyId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        storeId,
        amountCents,
        currency: 'XOF',
        reference: params.reference,
        paymentDetails: {
          type: 'redirect',
          data: {
            paymentMethod: params.channel.toLowerCase(),
            successUrl,
            errorUrl,
          },
        },
      }),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      this.logger.error(`Erreur API Jèko (${response.status}): ${errorBody}`);
      throw new BadRequestException(
        'Impossible d’initialiser le paiement Mobile Money Jèko pour le moment. Réessayez ou choisissez le paiement en espèces.',
      );
    }

    return (await response.json()) as JekoApiResponse;
  }
}
