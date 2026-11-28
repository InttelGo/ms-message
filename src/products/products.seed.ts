import type { AppConfig } from '../config/env';

/** Producto que se siembra con APP_SEED=true si no existe ninguno con su `key` ni con su número. */
export interface ProductSeed {
  key: string;
  name: string;
  description: string | null;
  position: number;
  phone_number_id: string;
  /** Id fijo del área de las conversaciones nuevas (ver AREAS en seed.service.ts). */
  area_id: string | null;
  bot_enabled: boolean;
}

/** Números de la empresa además del principal (Ventas, que sale de META_NUMBER_ID). Sin número no se siembran. */
export function productSeeds(config: AppConfig): ProductSeed[] {
  const seeds: ProductSeed[] = [
    {
      key: 'soporte',
      name: 'Soporte',
      description: 'Número de soporte técnico',
      position: 2,
      phone_number_id: config.meta.support_number_id,
      area_id: '665f00000000000000000003',
      bot_enabled: true,
    },
  ];
  return seeds.filter((seed) => seed.phone_number_id);
}
