import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getHealth() {
    return {
      status: 'ok',
      service: 'find-liv_api',
      brand: 'FindLiv / Sika Livraison',
      timestamp: new Date().toISOString(),
    };
  }
}
