import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator.js';
import {
  generateFourDigitCode,
  hashSecret,
  sha256Hex,
  verifySecret,
} from '../common/utils/crypto.util.js';
import { normalizePhoneNumber } from '../common/utils/geo.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import {
  AdminLoginDto,
  RefreshTokenDto,
  RegisterRoleInput,
  RequestOtpDto,
  UpdateProfileDto,
  VerifyOtpDto,
} from './dto/auth.dto.js';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async requestOtp(dto: RequestOtpDto) {
    const phone = normalizePhoneNumber(dto.phone);
    const code = generateFourDigitCode();
    const ttlMinutes = Number(this.configService.get('OTP_TTL_MINUTES') ?? 10);
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

    const relayToAdmin = this.configService.get<string>('OTP_RELAY_TO_ADMIN') !== 'false';
    const existingUser = await this.prisma.user.findUnique({
      where: { phone },
      select: { name: true, role: true },
    });

    const resolvedName = dto.name?.trim() || existingUser?.name || null;
    const resolvedRole: UserRole =
      dto.role === RegisterRoleInput.RIDER
        ? UserRole.RIDER
        : (existingUser?.role ?? UserRole.CLIENT);

    const createdOtp = await this.prisma.otpCode.create({
      data: {
        phone,
        codeHash: hashSecret(code),
        adminCodeView: relayToAdmin ? code : null,
        requesterName: resolvedName,
        requesterRole: resolvedRole,
        purpose: 'AUTH',
        expiresAt,
      },
    });

    this.logger.log(`[SMS OTP] Code généré pour ${phone} (expire dans ${ttlMinutes} min)`);

    if (relayToAdmin) {
      this.realtime.emitOtpRequestedToAdmins({
        id: createdOtp.id,
        phone,
        code,
        requesterName: resolvedName,
        requesterRole: resolvedRole,
        expiresAt: expiresAt.toISOString(),
        createdAt: createdOtp.createdAt.toISOString(),
      });
    }

    const showOtpToUser =
      this.configService.get<string>('OTP_SHOW_TO_USER') !== 'false' ||
      this.configService.get<string>('OTP_EXPOSE_IN_DEV') === 'true';

    return {
      message: showOtpToUser
        ? `Votre code de vérification est : ${code}`
        : relayToAdmin
          ? 'Demande enregistrée. Votre code à 4 chiffres vous est transmis par l’équipe Sika / FindLiv.'
          : 'Code de vérification à 4 chiffres envoyé par SMS.',
      phone,
      relayedToAdmin: relayToAdmin,
      expiresInSeconds: ttlMinutes * 60,
      ...(showOtpToUser ? { devOtpCode: code } : {}),
    };
  }

  async verifyOtp(dto: VerifyOtpDto, meta?: { ip?: string; userAgent?: string }) {
    const phone = normalizePhoneNumber(dto.phone);

    const latestOtp = await this.prisma.otpCode.findFirst({
      where: {
        phone,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!latestOtp) {
      throw new BadRequestException('Code expiré ou introuvable. Demandez un nouveau code SMS.');
    }

    if (latestOtp.attempts >= 5) {
      throw new ForbiddenException(
        'Nombre maximal de tentatives atteint. Veuillez demander un nouveau code.',
      );
    }

    const isValid = verifySecret(dto.code.trim(), latestOtp.codeHash);
    if (!isValid) {
      await this.prisma.otpCode.update({
        where: { id: latestOtp.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('Code de vérification incorrect.');
    }

    await this.prisma.otpCode.update({
      where: { id: latestOtp.id },
      data: {
        consumedAt: new Date(),
        adminCodeView: null, // Nettoyage immédiat une fois le code utilisé
      },
    });

    this.realtime.emitOtpConsumedToAdmins(latestOtp.id, phone);

    const targetRole: UserRole =
      dto.role === RegisterRoleInput.RIDER ? UserRole.RIDER : UserRole.CLIENT;

    let user = await this.prisma.user.findUnique({
      where: { phone },
      include: { riderProfile: true },
    });

    if (!user) {
      user = await this.prisma.user.create({
        data: {
          phone,
          name: dto.name?.trim() || `Utilisateur ${phone.slice(-4)}`,
          role: targetRole,
          lastLoginAt: new Date(),
          ...(targetRole === UserRole.RIDER
            ? {
                riderProfile: {
                  create: {
                    whatsappPhone: phone,
                  },
                },
              }
            : {}),
        },
        include: { riderProfile: true },
      });
    } else {
      if (!user.isActive) {
        throw new ForbiddenException('Ce compte a été suspendu. Contactez le support.');
      }

      // Si l'utilisateur existait en tant que CLIENT et s'inscrit désormais comme RIDER
      if (dto.role === RegisterRoleInput.RIDER && user.role === UserRole.CLIENT) {
        user = await this.prisma.user.update({
          where: { id: user.id },
          data: {
            role: UserRole.RIDER,
            lastLoginAt: new Date(),
            ...(dto.name?.trim() ? { name: dto.name.trim() } : {}),
            riderProfile: user.riderProfile
              ? undefined
              : {
                  create: { whatsappPhone: phone },
                },
          },
          include: { riderProfile: true },
        });
      } else {
        user = await this.prisma.user.update({
          where: { id: user.id },
          data: {
            lastLoginAt: new Date(),
            ...(dto.name?.trim() && user.name.startsWith('Utilisateur ')
              ? { name: dto.name.trim() }
              : {}),
          },
          include: { riderProfile: true },
        });
      }
    }

    const tokens = await this.issueSessionTokens(
      {
        sub: user.id,
        phone: user.phone,
        name: user.name,
        role: user.role,
        riderId: user.riderProfile?.id ?? null,
      },
      meta,
    );

    return {
      ...tokens,
      user: this.sanitizeUser(user),
    };
  }

  async adminLogin(dto: AdminLoginDto, meta?: { ip?: string; userAgent?: string }) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase().trim() },
      include: { riderProfile: true },
    });

    if (!user || user.role !== UserRole.ADMIN || !user.passwordHash) {
      throw new UnauthorizedException('Identifiants administrateur invalides.');
    }

    if (!user.isActive) {
      throw new ForbiddenException('Compte administrateur désactivé.');
    }

    if (!verifySecret(dto.password, user.passwordHash)) {
      throw new UnauthorizedException('Identifiants administrateur invalides.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const tokens = await this.issueSessionTokens(
      {
        sub: user.id,
        phone: user.phone,
        name: user.name,
        role: user.role,
        riderId: null,
      },
      meta,
    );

    return {
      ...tokens,
      user: this.sanitizeUser(user),
    };
  }

  async refreshTokens(dto: RefreshTokenDto, meta?: { ip?: string; userAgent?: string }) {
    const tokenHash = sha256Hex(dto.refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: { include: { riderProfile: true } } },
    });

    if (!stored || stored.revokedAt || stored.expiresAt <= new Date()) {
      throw new UnauthorizedException('Session expirée. Veuillez vous reconnecter.');
    }

    if (!stored.user.isActive) {
      throw new ForbiddenException('Compte suspendu.');
    }

    // Rotation du refresh token
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    const tokens = await this.issueSessionTokens(
      {
        sub: stored.user.id,
        phone: stored.user.phone,
        name: stored.user.name,
        role: stored.user.role,
        riderId: stored.user.riderProfile?.id ?? null,
      },
      meta,
    );

    return {
      ...tokens,
      user: this.sanitizeUser(stored.user),
    };
  }

  async logout(refreshToken?: string) {
    if (refreshToken) {
      const tokenHash = sha256Hex(refreshToken);
      await this.prisma.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return { message: 'Déconnexion réussie.' };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        riderProfile: {
          include: { documents: true },
        },
        savedAddresses: {
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
        },
      },
    });
    if (!user) {
      throw new UnauthorizedException('Utilisateur introuvable.');
    }
    return this.sanitizeUser(user);
  }

  async updateMe(userId: string, dto: UpdateProfileDto) {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.email !== undefined ? { email: dto.email.toLowerCase().trim() } : {}),
        ...(dto.avatarUrl !== undefined ? { avatarUrl: dto.avatarUrl } : {}),
      },
      include: { riderProfile: true },
    });
    return this.sanitizeUser(updated);
  }

  private async issueSessionTokens(
    payload: AuthenticatedUser,
    meta?: { ip?: string; userAgent?: string },
  ) {
    const accessTtl = Number(this.configService.get('JWT_ACCESS_TTL_SECONDS') ?? 3600);
    const refreshDays = Number(this.configService.get('JWT_REFRESH_TTL_DAYS') ?? 30);

    const accessToken = await this.jwtService.signAsync(payload, {
      secret: this.configService.get<string>('JWT_ACCESS_SECRET'),
      expiresIn: accessTtl,
    });

    const rawRefreshToken = randomBytes(48).toString('hex');
    await this.prisma.refreshToken.create({
      data: {
        userId: payload.sub,
        tokenHash: sha256Hex(rawRefreshToken),
        ipAddress: meta?.ip,
        userAgent: meta?.userAgent,
        expiresAt: new Date(Date.now() + refreshDays * 24 * 60 * 60 * 1000),
      },
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: accessTtl,
    };
  }

  private sanitizeUser<T extends { passwordHash?: string | null }>(user: T) {
    const { passwordHash: _ignored, ...safeUser } = user;
    return safeUser;
  }
}
