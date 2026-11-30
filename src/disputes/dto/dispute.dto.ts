import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DisputeReason } from '@prisma/client';
import {
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateDisputeDto {
  @ApiProperty({ example: 'uuid-de-la-commande' })
  @IsString()
  @IsNotEmpty()
  orderId: string;

  @ApiProperty({ enum: DisputeReason, example: DisputeReason.RECIPIENT_UNREACHABLE })
  @IsEnum(DisputeReason)
  reason: DisputeReason;

  @ApiProperty({ example: 'Le destinataire ne répond pas depuis 20 minutes au portail.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  description: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  evidenceUrls?: string[];
}
