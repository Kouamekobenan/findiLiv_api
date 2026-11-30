import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { RolesGuard } from '../common/guards/roles.guard.js';
import { SettleRiderCashDto } from '../payments/dto/payment.dto.js';
import {
  CompleteDeliveryDto,
  RequestPayoutDto,
  RiderOnboardingDto,
  SubmitRiderDocumentDto,
  UpdateAvailabilityDto,
  UpdateLocationDto,
  UpdateMissionStatusDto,
} from './dto/rider.dto.js';
import { RidersService } from './riders.service.js';

@ApiTags('Rider Pro (Espace Livreur)')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('riders')
export class RidersController {
  constructor(private readonly ridersService: RidersService) {}

  @Post('onboarding')
  @ApiOperation({
    summary: 'Candidature / Activation de l’Espace Livreur Pro (engin, plaque, zone principale)',
  })
  submitOnboarding(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RiderOnboardingDto,
  ) {
    return this.ridersService.submitOnboarding(user, dto);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Get('me/dashboard')
  @ApiOperation({
    summary:
      'Tableau de bord complet du Livreur Pro (statut en ligne, KPIs du jour/semaine, mission en cours, missions proches)',
  })
  getDashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.ridersService.getProDashboard(user.sub);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Get('me/documents')
  @ApiOperation({ summary: 'Lister les pièces justificatives KYC du livreur (CNI, Permis, Assurance...)' })
  listDocuments(@CurrentUser() user: AuthenticatedUser) {
    return this.ridersService.listDocuments(user.sub);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Post('me/documents')
  @ApiOperation({ summary: 'Soumettre ou mettre à jour un document KYC du livreur' })
  submitDocument(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SubmitRiderDocumentDto,
  ) {
    return this.ridersService.submitDocument(user.sub, dto);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Patch('me/availability')
  @ApiOperation({ summary: 'Basculer le statut du coursier : DISPONIBLE (EN LIGNE) / HORS LIGNE' })
  updateAvailability(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateAvailabilityDto,
  ) {
    return this.ridersService.updateAvailability(user.sub, dto);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Patch('me/location')
  @ApiOperation({ summary: 'Mettre à jour la position GPS en direct du livreur (HTTP fallback de Socket.IO)' })
  updateLocation(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateLocationDto,
  ) {
    return this.ridersService.updateLocation(user.sub, dto);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Get('missions/available')
  @ApiQuery({ name: 'zone', required: false })
  @ApiOperation({ summary: 'Lister les demandes de livraison en attente (triées par urgence et proximité GPS)' })
  listAvailableMissions(
    @CurrentUser() user: AuthenticatedUser,
    @Query('zone') zone?: string,
  ) {
    return this.ridersService.listAvailableMissions(user.sub, zone);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Get('missions/active')
  @ApiOperation({ summary: 'Lister les missions actuellement prises en charge par le livreur' })
  listActiveMissions(@CurrentUser() user: AuthenticatedUser) {
    return this.ridersService.listActiveMissions(user.sub);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Get('missions/history')
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'status', required: false, enum: ['DELIVERED', 'CANCELLED'] })
  @ApiOperation({ summary: 'Historique complet des prestations effectuées par le livreur' })
  listMissionHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('status') status?: 'DELIVERED' | 'CANCELLED',
  ) {
    return this.ridersService.listMissionHistory(user.sub, { page, limit, status });
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Post('missions/:orderId/accept')
  @ApiOperation({ summary: 'Accepter une demande de livraison (verrouillage atomique anti-concurrence)' })
  acceptMission(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId') orderId: string,
  ) {
    return this.ridersService.acceptMission(user, orderId);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Patch('missions/:orderId/status')
  @ApiOperation({
    summary:
      'Faire progresser la mission : PICKUP_IN_PROGRESS -> PICKED_UP -> DELIVERY_IN_PROGRESS',
  })
  updateMissionStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId') orderId: string,
    @Body() dto: UpdateMissionStatusDto,
  ) {
    return this.ridersService.updateMissionStatus(user, orderId, dto);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Post('missions/:orderId/deliver')
  @ApiOperation({
    summary:
      'Valider la remise finale au destinataire avec le code secret à 4 chiffres et créditer les gains',
  })
  completeDelivery(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId') orderId: string,
    @Body() dto: CompleteDeliveryDto,
  ) {
    return this.ridersService.completeDeliveryWithCode(user, orderId, dto);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Get('me/earnings')
  @ApiOperation({
    summary: 'Portefeuille Pro : solde disponible, espèces à reverser, grand livre et historique des versements',
  })
  getEarnings(@CurrentUser() user: AuthenticatedUser) {
    return this.ridersService.getEarningsAndWallet(user.sub);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Post('me/payouts')
  @ApiOperation({ summary: 'Demander un versement des gains vers Mobile Money (Wave, Orange, MTN, Moov)' })
  requestPayout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RequestPayoutDto,
  ) {
    return this.ridersService.requestPayout(user.sub, dto);
  }

  @Roles(UserRole.RIDER, UserRole.ADMIN)
  @Post('me/settle-cash')
  @ApiOperation({ summary: 'Reverser les commissions espèces détenues via un paiement Jèko' })
  settleCash(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SettleRiderCashDto,
  ) {
    return this.ridersService.settleCashViaJeko(user.sub, dto);
  }
}
