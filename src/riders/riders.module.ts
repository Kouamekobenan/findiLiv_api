import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { RidersController } from './riders.controller.js';
import { RidersService } from './riders.service.js';

@Module({
  imports: [CatalogModule, PaymentsModule],
  controllers: [RidersController],
  providers: [RidersService],
  exports: [RidersService],
})
export class RidersModule {}
