import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { JekoChannel } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsUrl, Min } from 'class-validator';

export class InitiateJekoCheckoutDto {
  @ApiProperty({ enum: JekoChannel, default: JekoChannel.WAVE, description: 'Canal Mobile Money via Jèko' })
  @IsEnum(JekoChannel)
  channel: JekoChannel = JekoChannel.WAVE;

  @ApiPropertyOptional({ example: 'https://findlivraison.vercel.app/historique?payment=success' })
  @IsOptional()
  @IsUrl({ require_tld: false })
  successUrl?: string;

  @ApiPropertyOptional({ example: 'https://findlivraison.vercel.app/commander/recapitulatif?payment=error' })
  @IsOptional()
  @IsUrl({ require_tld: false })
  errorUrl?: string;
}

export class SettleRiderCashDto {
  @ApiProperty({ example: 5000, description: 'Montant en FCFA (multiple de 100) à reverser via Jèko' })
  @IsInt()
  @Min(100)
  amountXOF: number;

  @ApiProperty({ enum: JekoChannel, default: JekoChannel.WAVE })
  @IsEnum(JekoChannel)
  channel: JekoChannel = JekoChannel.WAVE;
}
