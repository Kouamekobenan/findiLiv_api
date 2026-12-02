import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule, ObserveInstrument } from './app.module.js';

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true, // Indispensable pour vérifier Jeko-Signature HMAC-SHA256 sur le payload brut
    instrument: ObserveInstrument,
  });

  const apiPrefix = process.env.API_PREFIX || 'api/v1';
  app.setGlobalPrefix(apiPrefix);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  const defaultOrigins = [
    'http://localhost:3000',
    'http://localhost:3001',
    'https://findlivraison.vercel.app',
    'https://sikalivraison.vercel.app',
    'https://sika-livraison.ci',
  ];

  const envOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const allowAll = envOrigins.includes('*');
  const mergedOrigins = new Set([...defaultOrigins, ...envOrigins]);
  const vercelPreviewRegex = /^https:\/\/(sikalivraison|findlivraison)(-[a-z0-9-]+)?\.vercel\.app$/i;

  app.enableCors({
    origin: (requestOrigin, callback) => {
      if (!requestOrigin || allowAll) {
        callback(null, true);
        return;
      }
      const normalized = requestOrigin.trim().replace(/\/+$/, '');
      if (mergedOrigins.has(normalized) || vercelPreviewRegex.test(normalized)) {
        callback(null, true);
        return;
      }
      logger.warn(`CORS bloqué pour l’origine non autorisée : ${requestOrigin}`);
      callback(null, false);
    },
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'Origin', 'X-Requested-With'],
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Documentation interactive OpenAPI / Swagger
  const swaggerConfig = new DocumentBuilder()
    .setTitle('FindLiv / Sika Livraison API')
    .setDescription(
      'Backend NestJS 12 complet : Commandes multiservices (nourriture, pharmacie, gares, colis, courses, documents), Suivi GPS temps réel Socket.IO, Espace Livreur Pro (KYC, Wallet, Cash & Versements), Paiements Jèko & Espèces (FCFA/XOF) et Backoffice Admin.',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true },
  });

  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port, '0.0.0.0');
  logger.log(`🚀 API active sur http://localhost:${port}/${apiPrefix}`);
  logger.log(`📚 Documentation Swagger disponible sur http://localhost:${port}/api/docs`);
}

await bootstrap();
