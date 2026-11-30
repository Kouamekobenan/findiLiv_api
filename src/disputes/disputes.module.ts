import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateDisputeDto } from './dto/dispute.dto.js';

@Injectable()
export class DisputesService {
  constructor(private readonly prisma: PrismaService) {}

  async createDispute(user: AuthenticatedUser, dto: CreateDisputeDto) {
    const order = await this.prisma.order.findUnique({
      where: { id: dto.orderId },
    });
    if (!order) {
      throw new NotFoundException('Commande introuvable.');
    }

    const isCustomer = order.customerId === user.sub || order.customerPhone === user.phone;
    const isRider = Boolean(user.riderId) && order.riderId === user.riderId;
    const isAdmin = user.role === UserRole.ADMIN;

    if (!isCustomer && !isRider && !isAdmin) {
      throw new ForbiddenException(
        'Seules les parties prenantes de la course peuvent ouvrir un litige.',
      );
    }

    return this.prisma.dispute.create({
      data: {
        orderId: order.id,
        openedById: user.sub,
        reason: dto.reason,
        description: dto.description.trim(),
        evidenceUrls: dto.evidenceUrls ?? [],
      },
      include: {
        order: {
          select: { id: true, trackingNumber: true, status: true, priceXOF: true },
        },
      },
    });
  }

  async listMyDisputes(userId: string) {
    return this.prisma.dispute.findMany({
      where: { openedById: userId },
      include: {
        order: {
          select: { id: true, trackingNumber: true, status: true, packageTitle: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }
}

@ApiTags('Disputes (Litiges)')
@ApiBearerAuth()
@Controller('disputes')
export class DisputesController {
  constructor(private readonly disputesService: DisputesService) {}

  @Post()
  @ApiOperation({ summary: 'Ouvrir une réclamation / un litige sur une livraison (Client ou Livreur)' })
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateDisputeDto) {
    return this.disputesService.createDispute(user, dto);
  }

  @Get('my')
  @ApiOperation({ summary: 'Consulter mes litiges ouverts et leur résolution' })
  listMine(@CurrentUser() user: AuthenticatedUser) {
    return this.disputesService.listMyDisputes(user.sub);
  }
}

@Module({
  controllers: [DisputesController],
  providers: [DisputesService],
  exports: [DisputesService],
})
export class DisputesModule {}
