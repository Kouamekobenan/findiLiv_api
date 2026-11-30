import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from './../src/app.module.js';

describe('FindLiv API (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    process.env.SKIP_DB_CONNECT = 'true';
    process.env.JWT_ACCESS_SECRET = 'e2e-test-access-secret';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('/api/v1 (GET) returns health status', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('find-liv_api');
  });

  it('/api/v1/riders/me/dashboard (GET) rejects unauthenticated requests with 401', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/riders/me/dashboard')
      .expect(401);
    expect(res.body.success).toBe(false);
    expect(res.body.statusCode).toBe(401);
  });
});
