import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { DisputeStatus, OrderStatus, PayoutStatus, UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { RolesGuard } from '../common/guards/roles.guard.js';
import { AdminService } from './admin.service.js';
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

@ApiTags('Admin (Supervision Backoffice)')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('stats')
  @ApiOperation({ summary: 'KPIs globaux et activité en direct (commandes, livreurs en ligne, volume FCFA, litiges)' })
  getStats() {
    return this.adminService.getOverviewStats();
  }

  @Get('orders')
  @ApiQuery({ name: 'status', required: false, enum: OrderStatus })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOperation({ summary: 'Lister et filtrer toutes les commandes de la plateforme' })
  listOrders(
    @Query('status') status?: OrderStatus,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.adminService.listAllOrders({ status, page, limit });
  }

  @Patch('orders/:orderId/assign-rider')
  @ApiOperation({ summary: 'Assigner manuellement un livreur à une commande (dispatch opérateur)' })
  assignRider(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('orderId') orderId: string,
    @Body() dto: AssignOrderRiderDto,
  ) {
    return this.adminService.assignRiderManually(admin.sub, orderId, dto);
  }

  @Get('riders')
  @ApiOperation({ summary: 'Lister tous les livreurs inscrits, leurs pièces KYC et soldes' })
  listRiders() {
    return this.adminService.listRiders();
  }

  @Patch('riders/:riderId/verify')
  @ApiOperation({ summary: 'Valider, rejeter ou suspendre le compte Pro d’un livreur' })
  reviewRiderVerification(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('riderId') riderId: string,
    @Body() dto: ReviewRiderVerificationDto,
  ) {
    return this.adminService.reviewRiderVerification(admin.sub, riderId, dto);
  }

  @Patch('riders/documents/:docId/review')
  @ApiOperation({ summary: 'Approuver ou rejeter une pièce administrative KYC' })
  reviewDocument(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('docId') docId: string,
    @Body() dto: ReviewRiderDocumentDto,
  ) {
    return this.adminService.reviewRiderDocument(admin.sub, docId, dto);
  }

  @Get('users')
  @ApiQuery({ name: 'role', required: false, enum: UserRole })
  @ApiOperation({ summary: 'Lister les utilisateurs par rôle' })
  listUsers(@Query('role') role?: UserRole) {
    return this.adminService.listUsers(role);
  }

  @Patch('users/:userId/status')
  @ApiOperation({ summary: 'Activer ou suspendre un compte utilisateur' })
  toggleUserActive(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId') userId: string,
    @Body() dto: ToggleUserActiveDto,
  ) {
    return this.adminService.toggleUserActive(admin.sub, userId, dto);
  }

  @Get('categories')
  @ApiOperation({ summary: 'Lister toutes les catégories (actives et masquées)' })
  listCategories() {
    return this.adminService.listAllCategories();
  }

  @Post('categories')
  @ApiOperation({ summary: 'Créer ou mettre à jour une catégorie de service et son tarif de base' })
  upsertCategory(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: UpsertCategoryDto,
  ) {
    return this.adminService.upsertCategory(admin.sub, dto);
  }

  @Patch('pricing-rules')
  @ApiOperation({ summary: 'Mettre à jour la grille tarifaire et le taux de commission plateforme' })
  updatePricingRules(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: UpdatePricingRuleDto,
  ) {
    return this.adminService.updatePricingRule(admin.sub, dto);
  }

  @Get('payouts')
  @ApiQuery({ name: 'status', required: false, enum: PayoutStatus })
  @ApiOperation({ summary: 'Lister les demandes de versements Mobile Money des livreurs' })
  listPayouts(@Query('status') status?: PayoutStatus) {
    return this.adminService.listPayouts(status);
  }

  @Patch('payouts/:payoutId/process')
  @ApiOperation({ summary: 'Valider ou rejeter un versement livreur (avec remboursement auto si rejeté)' })
  processPayout(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('payoutId') payoutId: string,
    @Body() dto: ProcessPayoutDto,
  ) {
    return this.adminService.processPayout(admin.sub, payoutId, dto);
  }

  @Get('disputes')
  @ApiQuery({ name: 'status', required: false, enum: DisputeStatus })
  @ApiOperation({ summary: 'Lister tous les litiges et réclamations' })
  listDisputes(@Query('status') status?: DisputeStatus) {
    return this.adminService.listDisputes(status);
  }

  @Patch('disputes/:disputeId/resolve')
  @ApiOperation({ summary: 'Traiter et résoudre un litige' })
  resolveDispute(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('disputeId') disputeId: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    return this.adminService.resolveDispute(admin.sub, disputeId, dto);
  }

  @Get('otp-codes')
  @ApiQuery({ name: 'activeOnly', required: false, type: Boolean })
  @ApiOperation({
    summary:
      'Lister les codes SMS OTP générés à transmettre aux utilisateurs (mode relais Admin sans passerelle SMS)',
  })
  listOtpCodes(@Query('activeOnly') activeOnly?: string) {
    return this.adminService.listOtpCodes(activeOnly === 'true');
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Consulter le journal d’audit des actions administratives' })
  listAuditLogs() {
    return this.adminService.listAuditLogs();
  }
}

@Module({
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
