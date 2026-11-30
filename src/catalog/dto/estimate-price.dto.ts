import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class EstimatePriceDto {
  @ApiProperty({ example: 'pharmacie', description: 'Slug de la catégorie (colis, repas, pharmacie, courses, gares, documents)' })
  @IsString()
  categorySlug: string;

  @ApiProperty({ example: 'centre-marche', description: 'Zone ou commune de départ (Point A)' })
  @IsString()
  pickupZone: string;

  @ApiProperty({ example: 'tazibouo', description: 'Zone ou commune d’arrivée (Point B)' })
  @IsString()
  dropoffZone: string;

  @ApiPropertyOptional({ example: 6.8774 })
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  pickupLat?: number;

  @ApiPropertyOptional({ example: -6.4502 })
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  pickupLng?: number;

  @ApiPropertyOptional({ example: 6.9055 })
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  dropoffLat?: number;

  @ApiPropertyOptional({ example: -6.438 })
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  dropoffLng?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isUrgent?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isFragile?: boolean;
}
