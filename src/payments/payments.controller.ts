import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { InitiateJekoCheckoutDto } from './dto/payment.dto.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('Payments (Jèko & Cash)')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @ApiBearerAuth()
  @Post('orders/:orderId/jeko-checkout')
  @ApiOperation({ summary: 'Générer ou relancer un lien de paiement Jèko (Wave, Orange, MTN, Moov, Djamo) pour une commande' })
  initiateOrderCheckout(
    @Param('orderId') orderId: string,
    @Body() dto: InitiateJekoCheckoutDto,
  ) {
    return this.paymentsService.retryOrderJekoCheckout(orderId, dto);
  }

  @Public()
  @Post('webhooks/jeko')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Endpoint Webhook officiel Jèko (vérification Jeko-Signature HMAC-SHA256 & idempotence)' })
  handleJekoWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('jeko-signature') signatureHeader?: string,
    @Headers('jeko-event') eventHeader?: string,
    @Body() body?: Record<string, unknown>,
  ) {
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(body ?? {}));
    return this.paymentsService.handleJekoWebhook({
      rawBody,
      signatureHeader,
      eventHeader,
      payload: body ?? {},
    });
  }
}
