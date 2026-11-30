import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  MinLength,
} from 'class-validator';

export enum RegisterRoleInput {
  CLIENT = 'CLIENT',
  RIDER = 'RIDER',
}

export class RequestOtpDto {
  @ApiProperty({ example: '+2250748778281', description: 'Numéro de téléphone du client ou livreur' })
  @IsString()
  @IsNotEmpty()
  @MinLength(8)
  @MaxLength(20)
  phone: string;

  @ApiPropertyOptional({ example: 'Kouassi Ange', description: 'Nom complet (lors d’une inscription)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ enum: RegisterRoleInput, default: RegisterRoleInput.CLIENT })
  @IsOptional()
  @IsEnum(RegisterRoleInput)
  role?: RegisterRoleInput;
}

export class VerifyOtpDto {
  @ApiProperty({ example: '+2250748778281' })
  @IsString()
  @IsNotEmpty()
  phone: string;

  @ApiProperty({ example: '4829', description: 'Code SMS à 4 chiffres' })
  @IsString()
  @Length(4, 4)
  code: string;

  @ApiPropertyOptional({ example: 'Kouassi Ange' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ enum: RegisterRoleInput, default: RegisterRoleInput.CLIENT })
  @IsOptional()
  @IsEnum(RegisterRoleInput)
  role?: RegisterRoleInput;
}

export class AdminLoginDto {
  @ApiProperty({ example: 'admin@sikalivraison.ci' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'AdminSika2026!' })
  @IsString()
  @MinLength(6)
  password: string;
}

export class RefreshTokenDto {
  @ApiProperty({ description: 'Jeton de rafraîchissement (refresh token)' })
  @IsString()
  @IsNotEmpty()
  refreshToken: string;
}

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Kouadio Michel' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ example: 'michel@example.com' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: 'https://cdn.sikalivraison.ci/avatars/u1.jpg' })
  @IsOptional()
  @IsString()
  avatarUrl?: string;
}
