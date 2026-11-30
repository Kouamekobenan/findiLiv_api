import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import {
  CancelOrderDto,
  CreateOrderDto,
  CreateOrderReviewDto,
  CreateSavedAddressDto,
} from './dto/order.dto.js';
import { OrdersService } from './orders.service.js';

@ApiTags('Orders (Client)')
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Public()
  @Post()
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Passer une commande de livraison (nourriture, médicament, colis, gare, courses, document) — connecté ou express',
  })
  createOrder(
    @Body() dto: CreateOrderDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.ordersService.createOrder(dto, user);
  }

  @ApiBearerAuth()
  @Get('my')
  @ApiQuery({ name: 'filter', required: false, enum: ['ALL', 'ACTIVE', 'DONE'] })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOperation({ summary: 'Historique et courses actives du client connecté' })
  listMyOrders(
    @CurrentUser() user: AuthenticatedUser,
    @Query('filter') filter?: 'ALL' | 'ACTIVE' | 'DONE',
    @Query('category') category?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.ordersService.listMyOrders(user, { filter, category, page, limit });
  }

  @ApiBearerAuth()
  @Get('saved-addresses')
  @ApiOperation({ summary: 'Lister les adresses favorites du client' })
  listSavedAddresses(@CurrentUser() user: AuthenticatedUser) {
    return this.ordersService.listSavedAddresses(user.sub);
  }

  @ApiBearerAuth()
  @Post('saved-addresses')
  @ApiOperation({ summary: 'Enregistrer une adresse favorite (Maison, Bureau, Pharmacie, Gare...)' })
  createSavedAddress(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSavedAddressDto,
  ) {
    return this.ordersService.createSavedAddress(user.sub, dto);
  }

  @ApiBearerAuth()
  @Delete('saved-addresses/:addressId')
  @ApiOperation({ summary: 'Supprimer une adresse favorite' })
  deleteSavedAddress(
    @CurrentUser() user: AuthenticatedUser,
    @Param('addressId') addressId: string,
  ) {
    return this.ordersService.deleteSavedAddress(user.sub, addressId);
  }

  @Public()
  @ApiBearerAuth()
  @Get('track/:trackingNumber')
  @ApiOperation({
    summary:
      'Suivre une commande en temps réel par numéro de suivi (ex: SIKA-8241) — position livreur, timeline et statut',
  })
  trackOrder(
    @Param('trackingNumber') trackingNumber: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.ordersService.trackOrder(trackingNumber, user);
  }

  @ApiBearerAuth()
  @Get(':id')
  @ApiOperation({ summary: 'Obtenir le détail complet d’une commande' })
  getOrderById(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.ordersService.getOrderById(id, user);
  }

  @ApiBearerAuth()
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Annuler une commande avant l’enlèvement du colis' })
  cancelOrder(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CancelOrderDto,
  ) {
    return this.ordersService.cancelOrder(id, user, dto);
  }

  @ApiBearerAuth()
  @Post(':id/review')
  @ApiOperation({ summary: 'Noter le livreur (1 à 5 étoiles) après la livraison' })
  reviewOrder(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOrderReviewDto,
  ) {
    return this.ordersService.reviewOrder(id, user, dto);
  }
}
