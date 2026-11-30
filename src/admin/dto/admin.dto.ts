import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DisputeStatus,
  DocumentStatus,
  PayoutStatus,
  RiderVerificationStatus,
} from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class ReviewRiderVerificationDto {
  @ApiProperty({ enum: RiderVerificationStatus, example: RiderVerificationStatus.VERIFIED })
  @IsEnum(RiderVerificationStatus)
  status: RiderVerificationStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  rejectionReason?: string;
}

export class ReviewRiderDocumentDto {
  @ApiProperty({ enum: DocumentStatus, example: DocumentStatus.APPROVED })
  @IsEnum(DocumentStatus)
  status: DocumentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  rejectionReason?: string;
}

export class AssignOrderRiderDto {
  @ApiProperty({ description: 'Identifiant du RiderProfile à assigner manuellement' })
  @IsString()
  @IsNotEmpty()
  riderId: string;
}

export class UpsertCategoryDto {
  @ApiProperty({ example: 'boulangerie' })
  @IsString()
  @IsNotEmpty()
  slug: string;

  @ApiProperty({ example: 'Pâtisserie & Boulangerie' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'Gâteaux d’anniversaire, viennoiseries et pains frais' })
  @IsString()
  @IsNotEmpty()
  description: string;

  @ApiPropertyOptional({ default: 'PackageCheck' })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ example: 'Fragile' })
  @IsOptional()
  @IsString()
  badge?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  highlight?: string;

  @ApiProperty({ example: 1200 })
  @IsInt()
  @Min(100)
  basePrice: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdatePricingRuleDto {
  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  intraZoneSurchargeXOF?: number;

  @ApiPropertyOptional({ example: 500 })
  @IsOptional()
  @IsInt()
  @Min(0)
  interZoneSurchargeXOF?: number;

  @ApiPropertyOptional({ example: 500 })
  @IsOptional()
  @IsInt()
  @Min(0)
  urgentSurchargeXOF?: number;

  @ApiPropertyOptional({ example: 200 })
  @IsOptional()
  @IsInt()
  @Min(0)
  fragileSurchargeXOF?: number;

  @ApiPropertyOptional({ example: 150 })
  @IsOptional()
  @IsInt()
  @Min(0)
  perKmRateXOF?: number;

  @ApiPropertyOptional({ example: 1000 })
  @IsOptional()
  @IsInt()
  @Min(100)
  minPriceXOF?: number;

  @ApiPropertyOptional({ example: 15 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(50)
  platformCommissionPct?: number;

  @ApiPropertyOptional({ example: 50000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  maxCashDebtXOF?: number;
}

export class ProcessPayoutDto {
  @ApiProperty({ enum: [PayoutStatus.COMPLETED, PayoutStatus.REJECTED] })
  @IsEnum(PayoutStatus)
  status: PayoutStatus;

  @ApiPropertyOptional({ example: 'WAVE-TX-9928172' })
  @IsOptional()
  @IsString()
  externalRef?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  rejectionReason?: string;
}

export class ResolveDisputeDto {
  @ApiProperty({ enum: [DisputeStatus.UNDER_REVIEW, DisputeStatus.RESOLVED, DisputeStatus.REJECTED] })
  @IsEnum(DisputeStatus)
  status: DisputeStatus;

  @ApiProperty({ example: 'Client contacté et nouvelle remise planifiée sans surcoût.' })
  @IsString()
  @IsNotEmpty()
  resolution: string;
}

export class ToggleUserActiveDto {
  @ApiProperty()
  @IsBoolean()
  isActive: boolean;
}
