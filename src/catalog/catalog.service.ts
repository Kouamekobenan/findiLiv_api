import { Injectable, NotFoundException } from '@nestjs/common';
import { calculateDistanceKm, roundToHundredXOF } from '../common/utils/geo.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DEFAULT_CATEGORIES, DEFAULT_ZONES } from './catalog.constants.js';
import { EstimatePriceDto } from './dto/estimate-price.dto.js';

export interface PriceQuote {
  categoryId: string;
  categorySlug: string;
  categoryName: string;
  distanceKm: number;
  estimatedMinutes: number;
  breakdown: {
    basePriceXOF: number;
    zoneSurchargeXOF: number;
    distanceSurchargeXOF: number;
    urgentSurchargeXOF: number;
    fragileSurchargeXOF: number;
  };
  priceXOF: number;
  platformCommissionXOF: number;
  riderEarningsXOF: number;
}

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async listCategories() {
    const categories = await this.prisma.category.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    if (categories.length > 0) return categories;

    // Auto-seed defaults on first call if DB is empty
    await this.ensureDefaultCatalog();
    return this.prisma.category.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async listZones(city?: string) {
    const count = await this.prisma.zone.count();
    if (count === 0) {
      await this.ensureDefaultCatalog();
    }

    return this.prisma.zone.findMany({
      where: {
        isActive: true,
        ...(city ? { city: { equals: city, mode: 'insensitive' } } : {}),
      },
      orderBy: { name: 'asc' },
    });
  }

  async getActivePricingRule() {
    let rule = await this.prisma.pricingRule.findUnique({
      where: { code: 'DEFAULT' },
    });
    if (!rule) {
      await this.ensureDefaultCatalog();
      rule = await this.prisma.pricingRule.findUnique({
        where: { code: 'DEFAULT' },
      });
    }
    return rule!;
  }

  async estimatePrice(dto: EstimatePriceDto): Promise<PriceQuote> {
    await this.ensureDefaultCatalogIfEmpty();

    const category = await this.prisma.category.findFirst({
      where: {
        OR: [{ slug: dto.categorySlug }, { id: dto.categorySlug }],
        isActive: true,
      },
    });

    if (!category) {
      throw new NotFoundException(`Catégorie de livraison "${dto.categorySlug}" introuvable.`);
    }

    const rule = await this.getActivePricingRule();

    const [pickupZoneRecord, dropoffZoneRecord] = await Promise.all([
      this.findZoneFlexible(dto.pickupZone),
      this.findZoneFlexible(dto.dropoffZone),
    ]);

    const normalizedPickup = pickupZoneRecord?.slug ?? dto.pickupZone.trim().toLowerCase();
    const normalizedDropoff = dropoffZoneRecord?.slug ?? dto.dropoffZone.trim().toLowerCase();
    const isSameZone = normalizedPickup === normalizedDropoff;

    // Distance calculation: exact GPS if provided, else zone centers, else heuristic
    let distanceKm: number;
    if (
      dto.pickupLat !== undefined &&
      dto.pickupLng !== undefined &&
      dto.dropoffLat !== undefined &&
      dto.dropoffLng !== undefined
    ) {
      distanceKm = Math.max(
        1.2,
        calculateDistanceKm(dto.pickupLat, dto.pickupLng, dto.dropoffLat, dto.dropoffLng),
      );
    } else if (
      pickupZoneRecord?.centerLat != null &&
      pickupZoneRecord?.centerLng != null &&
      dropoffZoneRecord?.centerLat != null &&
      dropoffZoneRecord?.centerLng != null &&
      !isSameZone
    ) {
      distanceKm = Math.max(
        2.5,
        calculateDistanceKm(
          pickupZoneRecord.centerLat,
          pickupZoneRecord.centerLng,
          dropoffZoneRecord.centerLat,
          dropoffZoneRecord.centerLng,
        ),
      );
    } else {
      distanceKm = isSameZone ? 3.5 : 7.2;
    }

    const basePriceXOF = category.basePrice;
    const zoneSurchargeXOF =
      (isSameZone ? rule.intraZoneSurchargeXOF : rule.interZoneSurchargeXOF) +
      (pickupZoneRecord?.surchargeXOF ?? 0) +
      (dropoffZoneRecord?.surchargeXOF ?? 0);

    const extraKm = Math.max(0, distanceKm - rule.freeKmIncluded);
    // Pour rester fidèle à la grille simple Daloa (1000 / 1500 / 2000 FCFA) sur trajets urbains <= 8 km
    const distanceSurchargeXOF =
      distanceKm > 8 ? roundToHundredXOF(extraKm * rule.perKmRateXOF) : 0;

    const urgentSurchargeXOF = dto.isUrgent ? rule.urgentSurchargeXOF : 0;
    const fragileSurchargeXOF = dto.isFragile ? rule.fragileSurchargeXOF : 0;

    const rawTotal =
      basePriceXOF +
      zoneSurchargeXOF +
      distanceSurchargeXOF +
      urgentSurchargeXOF +
      fragileSurchargeXOF;

    const priceXOF = roundToHundredXOF(Math.max(rule.minPriceXOF, rawTotal));
    const platformCommissionXOF = Math.round((priceXOF * rule.platformCommissionPct) / 100);
    const riderEarningsXOF = priceXOF - platformCommissionXOF;

    const isGareTrip = category.slug === 'gares' || normalizedPickup === 'gares';
    const baseMinutes = isSameZone ? 15 : isGareTrip ? 20 : Math.max(18, Math.round(distanceKm * 3.2));
    const estimatedMinutes = dto.isUrgent ? Math.max(10, baseMinutes - 4) : baseMinutes;

    return {
      categoryId: category.id,
      categorySlug: category.slug,
      categoryName: category.name,
      distanceKm,
      estimatedMinutes,
      breakdown: {
        basePriceXOF,
        zoneSurchargeXOF,
        distanceSurchargeXOF,
        urgentSurchargeXOF,
        fragileSurchargeXOF,
      },
      priceXOF,
      platformCommissionXOF,
      riderEarningsXOF,
    };
  }

  private async findZoneFlexible(zoneKey: string) {
    return this.prisma.zone.findFirst({
      where: {
        OR: [
          { slug: { equals: zoneKey.trim(), mode: 'insensitive' } },
          { name: { equals: zoneKey.trim(), mode: 'insensitive' } },
        ],
      },
    });
  }

  private async ensureDefaultCatalogIfEmpty() {
    const catCount = await this.prisma.category.count();
    if (catCount === 0) {
      await this.ensureDefaultCatalog();
    }
  }

  async ensureDefaultCatalog() {
    for (const cat of DEFAULT_CATEGORIES) {
      await this.prisma.category.upsert({
        where: { slug: cat.slug },
        update: {},
        create: cat,
      });
    }
    for (const zone of DEFAULT_ZONES) {
      await this.prisma.zone.upsert({
        where: { slug: zone.slug },
        update: {},
        create: zone,
      });
    }
    await this.prisma.pricingRule.upsert({
      where: { code: 'DEFAULT' },
      update: {},
      create: {
        code: 'DEFAULT',
        city: 'Daloa',
        intraZoneSurchargeXOF: 0,
        interZoneSurchargeXOF: 500,
        urgentSurchargeXOF: 500,
        fragileSurchargeXOF: 200,
        perKmRateXOF: 150,
        freeKmIncluded: 4.0,
        minPriceXOF: 1000,
        platformCommissionPct: 15.0,
        maxCashDebtXOF: 50000,
      },
    });
  }
}
