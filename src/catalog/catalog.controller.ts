import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import { CatalogService } from './catalog.service.js';
import { EstimatePriceDto } from './dto/estimate-price.dto.js';

@ApiTags('Catalog & Pricing')
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  @Public()
  @Get('categories')
  @ApiOperation({ summary: 'Lister les types de livraison actifs (nourriture, pharmacie, colis, gares, courses, documents)' })
  listCategories() {
    return this.catalogService.listCategories();
  }

  @Public()
  @Get('zones')
  @ApiQuery({ name: 'city', required: false, example: 'Daloa' })
  @ApiOperation({ summary: 'Lister les zones, communes et quartiers populaires couverts' })
  listZones(@Query('city') city?: string) {
    return this.catalogService.listZones(city);
  }

  @Public()
  @Post('estimate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calculer un devis instantané (prix XOF, distance km, délai estimé)' })
  estimatePrice(@Body() dto: EstimatePriceDto) {
    return this.catalogService.estimatePrice(dto);
  }
}
