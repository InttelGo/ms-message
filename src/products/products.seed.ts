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

/**
 * Números de la empresa además de la línea principal (que sale de META_NUMBER_ID). Sin número no se siembran.
 * Soporte es el número de respaldo: lo conservan los clientes que aún escriben ahí; sus conversaciones no se mueven.
 */
export function productSeeds(config: AppConfig): ProductSeed[] {
  const seeds: ProductSeed[] = [
    {
      key: 'soporte',
      name: 'Soporte',
      description: 'Número de respaldo (clientes que aún escriben a soporte)',
      position: 2,
      phone_number_id: config.meta.support_number_id,
      // Las conversaciones nuevas del número de respaldo entran en General, no en el área Soporte.
      area_id: '665f00000000000000000001',
      bot_enabled: true,
    },
  ];
  return seeds.filter((seed) => seed.phone_number_id);
}
