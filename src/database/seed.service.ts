import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ObjectId } from 'mongodb';
import { APP_CONFIG, AppConfig } from '../config/env';
import { AUTO_MESSAGE_DEFAULTS } from '../bot/auto-message-keys';
import { MongoService } from './mongo.service';

/** Ids fijos: el App usa el del área general (665f…0001) como área por defecto en sus rutas. */
const AREAS = [
  { id: '665f00000000000000000001', key: 'general', name: 'General' },
  { id: '665f00000000000000000002', key: 'ventas', name: 'Ventas' },
  { id: '665f00000000000000000003', key: 'soporte', name: 'Soporte' },
  { id: '665f00000000000000000004', key: 'facturacion', name: 'Facturación' },
  { id: '665f00000000000000000005', key: 'solicitudes', name: 'Solicitudes' },
  { id: '665f00000000000000000006', key: 'quejas', name: 'Quejas' },
];

/** Con APP_SEED=true crea las áreas y los mensajes automáticos que el bot necesita, si no existen. */
@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly log = new Logger(SeedService.name);

  constructor(
    private readonly mongo: MongoService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.seed) return;
    const now = new Date();
    let created = 0;
    for (const area of AREAS) {
      const result = await this.mongo.areas.updateOne(
        { key: area.key },
        {
          $setOnInsert: {
            _id: new ObjectId(area.id),
            key: area.key,
            name: area.name,
            create_at: now,
            create_by: null,
            update_at: null,
            update_by: null,
            delete_at: null,
          },
        },
        { upsert: true },
      );
      created += result.upsertedCount;
    }
    for (const message of AUTO_MESSAGE_DEFAULTS) {
      const result = await this.mongo.autoMessages.updateOne(
        { key: message.key },
        {
          $setOnInsert: {
            key: message.key,
            title: message.title,
            icon: message.icon,
            content: message.content,
            actions: [],
            create_at: now,
            create_by: null,
            update_at: null,
            update_by: null,
            delete_at: null,
          },
        },
        { upsert: true },
      );
      created += result.upsertedCount;
    }
    if (created > 0) {
      this.log.log(`Siembra: ${created} registro(s) creados`);
    }
  }
}
