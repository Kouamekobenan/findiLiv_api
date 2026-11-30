import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { JekoChannel, PayerSide, PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class LocationPointDto {
  @ApiProperty({ example: 'Hub Gares Routières', description: 'Commune ou zone (ex: Tazibouo, Kennedy, Cocody...)' })
  @IsString()
  @IsNotEmpty()
  commune: string;

  @ApiPropertyOptional({ example: 'Gare Centrale' })
  @IsOptional()
  @IsString()
  quartier?: string;

  @ApiProperty({ example: 'Guichet Bagages & Colis, Gare UTB Daloa' })
  @IsString()
  @IsNotEmpty()
  address: string;

  @ApiPropertyOptional({ example: 'Face au grand carrefour des cars' })
  @IsOptional()
  @IsString()
  landmark?: string;

  @ApiProperty({ example: 'Chef de Gare UTB' })
  @IsString()
  @IsNotEmpty()
  contactName: string;

  @ApiProperty({ example: '+2250512345678' })
  @IsString()
  @IsNotEmpty()
  contactPhone: string;

  @ApiPropertyOptional({ example: 'Présenter le bordereau N° UTB-99214' })
  @IsOptional()
  @IsString()
  instructions?: string;

  @ApiPropertyOptional({ example: 6.8812 })
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @ApiPropertyOptional({ example: -6.4465 })
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;
}

export class PackageDetailsDto {
  @ApiProperty({ example: 'Médicaments ordonnance urgente / Repas chaud / Colis UTB' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title: string;

  @ApiPropertyOptional({ example: 'Manipuler avec précaution' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isFragile?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  urgent?: boolean;

  @ApiPropertyOptional({ description: 'URL photo ordonnance (catégorie pharmacie)' })
  @IsOptional()
  @IsString()
  prescriptionUrl?: string;

  @ApiPropertyOptional({ example: 5000, description: 'Valeur estimée des achats à avancer (supermarché / pharmacie)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  estimatedItemCostXOF?: number;
}

export class CreateOrderDto {
  @ApiProperty({ example: 'pharmacie', description: 'Slug de catégorie: colis, repas, pharmacie, courses, gares, documents' })
  @IsString()
  @IsNotEmpty()
  category: string;

  @ApiPropertyOptional({ example: 'Kouadio Michel', description: 'Nom du donneur d’ordre (requis si commande invité sans compte)' })
  @IsOptional()
  @IsString()
  customerName?: string;

  @ApiPropertyOptional({ example: '+2250748778281', description: 'Téléphone du donneur d’ordre' })
  @IsOptional()
  @IsString()
  customerPhone?: string;

  @ApiProperty({ type: LocationPointDto, description: 'Point A — Où se trouve l’article à récupérer' })
  @ValidateNested()
  @Type(() => LocationPointDto)
  pickup: LocationPointDto;

  @ApiProperty({ type: LocationPointDto, description: 'Point B — Localisation du destinataire final' })
  @ValidateNested()
  @Type(() => LocationPointDto)
  dropoff: LocationPointDto;

  @ApiProperty({ type: PackageDetailsDto })
  @ValidateNested()
  @Type(() => PackageDetailsDto)
  packageDetails: PackageDetailsDto;

  @ApiPropertyOptional({ example: 'Gare UTB', description: 'Compagnie de car (si catégorie gares)' })
  @IsOptional()
  @IsString()
  busCompany?: string;

  @ApiPropertyOptional({ example: 'UTB-99214', description: 'Numéro de bordereau / code bagage' })
  @IsOptional()
  @IsString()
  waybillCode?: string;

  @ApiProperty({ enum: PaymentMethod, default: PaymentMethod.CASH })
  @IsEnum(PaymentMethod)
  paymentMethod: PaymentMethod = PaymentMethod.CASH;

  @ApiPropertyOptional({ enum: PayerSide, default: PayerSide.DROPOFF, description: 'Qui paie la course en espèces (expéditeur PICKUP ou destinataire DROPOFF)' })
  @IsOptional()
  @IsEnum(PayerSide)
  payerSide?: PayerSide;

  @ApiPropertyOptional({ enum: JekoChannel, default: JekoChannel.WAVE, description: 'Canal Mobile Money si paymentMethod = JEKO' })
  @IsOptional()
  @IsEnum(JekoChannel)
  jekoChannel?: JekoChannel;
}

export class CancelOrderDto {
  @ApiPropertyOptional({ example: 'Changement de programme' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class CreateOrderReviewDto {
  @ApiProperty({ example: 5, minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;

  @ApiPropertyOptional({ example: 'Livreur très courtois et rapide !' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class CreateSavedAddressDto {
  @ApiProperty({ example: 'Maison Tazibouo' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  label: string;

  @ApiProperty({ example: 'Tazibouo & Université' })
  @IsString()
  @IsNotEmpty()
  commune: string;

  @ApiPropertyOptional({ example: 'Tazibouo 2' })
  @IsOptional()
  @IsString()
  quartier?: string;

  @ApiProperty({ example: 'Cité Universitaire, Bâtiment C' })
  @IsString()
  @IsNotEmpty()
  address: string;

  @ApiPropertyOptional({ example: 'Près du portail principal UJLoG' })
  @IsOptional()
  @IsString()
  landmark?: string;

  @ApiProperty({ example: 'Kouadio Michel' })
  @IsString()
  @IsNotEmpty()
  contactName: string;

  @ApiProperty({ example: '+2250748778281' })
  @IsString()
  @IsNotEmpty()
  contactPhone: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  instructions?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  lat?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  lng?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
