import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DocumentType,
  JekoChannel,
  OrderStatus,
  VehicleType,
} from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class RiderOnboardingDto {
  @ApiPropertyOptional({ example: 'Bakayoko Souleymane' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  fullName?: string;

  @ApiProperty({ enum: VehicleType, default: VehicleType.MOTO })
  @IsEnum(VehicleType)
  vehicleType: VehicleType = VehicleType.MOTO;

  @ApiProperty({ example: 'Moto Haojue 125 / Yamaha YBR' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  vehicleModel: string;

  @ApiProperty({ example: '6241 DL 01' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  plateNumber: string;

  @ApiProperty({ example: 'Centre-Ville & Grand Marché', description: 'Commune ou zone principale d’activité' })
  @IsString()
  @IsNotEmpty()
  primaryZone: string;

  @ApiPropertyOptional({ example: '+2250748778281' })
  @IsOptional()
  @IsString()
  whatsappPhone?: string;
}

export class SubmitRiderDocumentDto {
  @ApiProperty({ enum: DocumentType, example: DocumentType.CNI })
  @IsEnum(DocumentType)
  type: DocumentType;

  @ApiProperty({ example: 'https://storage.sikalivraison.ci/kyc/cni-recto-verso.jpg' })
  @IsString()
  @IsNotEmpty()
  fileUrl: string;

  @ApiPropertyOptional({ example: 'CI-009823412' })
  @IsOptional()
  @IsString()
  documentNumber?: string;

  @ApiPropertyOptional({ example: '2028-12-31T00:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class UpdateAvailabilityDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isOnline: boolean;

  @ApiPropertyOptional({ example: 6.8774 })
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @ApiPropertyOptional({ example: -6.4502 })
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;
}

export class UpdateLocationDto {
  @ApiProperty({ example: 6.8812 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat: number;

  @ApiProperty({ example: -6.4465 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng: number;
}

export class UpdateMissionStatusDto {
  @ApiProperty({
    enum: [
      OrderStatus.PICKUP_IN_PROGRESS,
      OrderStatus.PICKED_UP,
      OrderStatus.DELIVERY_IN_PROGRESS,
    ],
    example: OrderStatus.PICKUP_IN_PROGRESS,
  })
  @IsIn([
    OrderStatus.PICKUP_IN_PROGRESS,
    OrderStatus.PICKED_UP,
    OrderStatus.DELIVERY_IN_PROGRESS,
  ])
  status: OrderStatus;

  @ApiPropertyOptional({ description: 'Photo preuve d’enlèvement (colis / ticket de caisse / bordereau)' })
  @IsOptional()
  @IsString()
  pickupProofUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  lat?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  lng?: number;
}

export class CompleteDeliveryDto {
  @ApiProperty({ example: '8241', description: 'Code secret à 4 chiffres remis par le destinataire' })
  @IsString()
  @Length(4, 4)
  deliveryCode: string;

  @ApiPropertyOptional({ description: 'URL preuve photo optionnelle de remise' })
  @IsOptional()
  @IsString()
  deliveryProofUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  lat?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  lng?: number;
}

export class RequestPayoutDto {
  @ApiProperty({ example: 15000, description: 'Montant à retirer en FCFA (minimum 1 000 FCFA)' })
  @IsInt()
  @Min(1000)
  amountXOF: number;

  @ApiProperty({ enum: JekoChannel, default: JekoChannel.WAVE })
  @IsEnum(JekoChannel)
  channel: JekoChannel = JekoChannel.WAVE;

  @ApiProperty({ example: '+2250701020304' })
  @IsString()
  @IsNotEmpty()
  destinationPhone: string;
}
