import {
  DocumentStatus,
  DocumentType,
  PrismaClient,
  RiderVerificationStatus,
  UserRole,
  VehicleType,
} from '@prisma/client';
import { DEFAULT_CATEGORIES, DEFAULT_ZONES } from '../src/catalog/catalog.constants.js';
import { hashSecret } from '../src/common/utils/crypto.util.js';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Initialisation des données de référence FindLiv / Sika Livraison...');

  // 1. Catégories de livraison
  for (const cat of DEFAULT_CATEGORIES) {
    await prisma.category.upsert({
      where: { slug: cat.slug },
      update: cat,
      create: cat,
    });
  }

  // 2. Zones de Daloa + principales communes d'Abidjan
  const abidjanZones = [
    {
      slug: 'cocody',
      city: 'Abidjan',
      name: 'Cocody',
      popularQuartiers: ['Deux-Plateaux', 'Riviera 2', 'Riviera Palmeraie', 'Angré'],
      centerLat: 5.36,
      centerLng: -3.98,
      surchargeXOF: 0,
    },
    {
      slug: 'plateau',
      city: 'Abidjan',
      name: 'Plateau',
      popularQuartiers: ['Centre des Affaires', 'Cité Administrative', 'Postel 2001'],
      centerLat: 5.325,
      centerLng: -4.02,
      surchargeXOF: 0,
    },
    {
      slug: 'marcory',
      city: 'Abidjan',
      name: 'Marcory',
      popularQuartiers: ['Zone 4', 'Biétry', 'Marcory Résidentiel'],
      centerLat: 5.3,
      centerLng: -3.98,
      surchargeXOF: 0,
    },
    {
      slug: 'yopougon',
      city: 'Abidjan',
      name: 'Yopougon',
      popularQuartiers: ['Niangon', 'Maroc', 'Selmer', 'Gesco'],
      centerLat: 5.34,
      centerLng: -4.08,
      surchargeXOF: 300,
    },
  ];

  for (const zone of [...DEFAULT_ZONES, ...abidjanZones]) {
    await prisma.zone.upsert({
      where: { slug: zone.slug },
      update: zone,
      create: zone,
    });
  }

  // 3. Grille tarifaire par défaut
  await prisma.pricingRule.upsert({
    where: { code: 'DEFAULT' },
    update: {},
    create: {
      code: 'DEFAULT',
      city: 'Daloa',
      intraZoneSurchargeXOF: 0,
      interZoneSurchargeXOF: 500,
      urgentSurchargeXOF: 500,
      fragileSurchargeXOF: 200,
      perKmRateXOF: 150,
      freeKmIncluded: 4.0,
      minPriceXOF: 1000,
      platformCommissionPct: 15.0,
      maxCashDebtXOF: 50000,
    },
  });

  // 4. Compte Administrateur
  await prisma.user.upsert({
    where: { email: 'admin@sikalivraison.ci' },
    update: {},
    create: {
      phone: '+2250700000000',
      email: 'admin@sikalivraison.ci',
      name: 'Superviseur FindLiv',
      role: UserRole.ADMIN,
      passwordHash: hashSecret('AdminSika2026!'),
    },
  });

  // 5. Compte Client démo
  const demoClient = await prisma.user.upsert({
    where: { phone: '+2250748778281' },
    update: {},
    create: {
      phone: '+2250748778281',
      name: 'Kouadio Michel',
      role: UserRole.CLIENT,
      savedAddresses: {
        create: [
          {
            label: 'Cité UJLoG',
            commune: 'Tazibouo & Université',
            quartier: 'Tazibouo 2',
            address: 'Cité Universitaire, Bâtiment C',
            landmark: "Près de l'entrée principale de l'UJLoG",
            contactName: 'Kouadio Michel',
            contactPhone: '+2250748778281',
            lat: 6.9055,
            lng: -6.438,
            isDefault: true,
          },
        ],
      },
    },
  });

  // 6. Compte Livreur Pro vérifié
  const demoRiderUser = await prisma.user.upsert({
    where: { phone: '+2250701020304' },
    update: {},
    create: {
      phone: '+2250701020304',
      name: 'Mamadou Bakayoko',
      role: UserRole.RIDER,
    },
  });

  const demoRider = await prisma.riderProfile.upsert({
    where: { userId: demoRiderUser.id },
    update: {},
    create: {
      userId: demoRiderUser.id,
      vehicleType: VehicleType.MOTO,
      vehicleModel: 'Moto Haojue 125',
      plateNumber: '6241 DL 01',
      primaryZone: 'Hub Gares Routières',
      whatsappPhone: '+2250701020304',
      verificationStatus: RiderVerificationStatus.VERIFIED,
      isOnline: true,
      currentLat: 6.8812,
      currentLng: -6.4465,
      rating: 4.95,
      ratingCount: 42,
      completedDeliveries: 480,
      walletBalanceXOF: 24500,
      cashOnHandXOF: 4500,
      totalEarnedXOF: 580000,
    },
  });

  await prisma.riderDocument.upsert({
    where: {
      riderId_type: {
        riderId: demoRider.id,
        type: DocumentType.CNI,
      },
    },
    update: {},
    create: {
      riderId: demoRider.id,
      type: DocumentType.CNI,
      fileUrl: 'https://cdn.sikalivraison.ci/demo/cni.pdf',
      documentNumber: 'CI-DALOA-88291',
      status: DocumentStatus.APPROVED,
      reviewedAt: new Date(),
    },
  });

  await prisma.riderDocument.upsert({
    where: {
      riderId_type: {
        riderId: demoRider.id,
        type: DocumentType.DRIVER_LICENSE,
      },
    },
    update: {},
    create: {
      riderId: demoRider.id,
      type: DocumentType.DRIVER_LICENSE,
      fileUrl: 'https://cdn.sikalivraison.ci/demo/permis-a.pdf',
      documentNumber: 'PERMIS-A-99102',
      status: DocumentStatus.APPROVED,
      reviewedAt: new Date(),
    },
  });

  console.log('✅ Seed terminé avec succès !');
  console.log(`   • Admin  : admin@sikalivraison.ci / AdminSika2026!`);
  console.log(`   • Client : ${demoClient.phone} (${demoClient.name})`);
  console.log(`   • Livreur: ${demoRiderUser.phone} (${demoRiderUser.name} — VERIFIED & EN LIGNE)`);
}

main()
  .catch((e) => {
    console.error('❌ Erreur lors du seed :', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
