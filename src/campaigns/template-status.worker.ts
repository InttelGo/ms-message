import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import { MetaClient } from '../integrations/meta.client';
import { TemplatesService } from './templates.service';

/**
 * Cada TEMPLATE_STATUS_INTERVAL_MS (6 horas por defecto) consulta en Meta las plantillas que están en revisión
 * (PENDING o IN_APPEAL) y guarda si ya quedaron aprobadas o rechazadas. También revisa una vez al arrancar.
 * Con varias réplicas de ms-message, déjalo en una sola (TEMPLATE_STATUS_WORKER_ENABLED=false en las demás).
 */
@Injectable()
export class TemplateStatusWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(TemplateStatusWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private first: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly templates: TemplatesService,
    private readonly meta: MetaClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.templates.status_worker_enabled) return;
    // Primera revisión al minuto de arrancar (no frena el arranque) y luego cada intervalo.
    this.first = setTimeout(() => void this.tick(), 60_000);
    this.first.unref();
    this.timer = setInterval(() => void this.tick(), this.config.templates.status_interval_ms);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.busy || !this.meta.configured) return;
    this.busy = true;
    try {
      const result = await this.templates.refreshInReview();
      for (const item of result.changed) {
        this.log.log(`Plantilla ${item.name} (${item.language}): ${item.from} → ${item.to}`);
      }
      if (result.checked > 0) {
        this.log.log(`Plantillas en revisión: ${result.checked} consultada(s), ${result.changed.length} cambiaron${result.failed ? `, ${result.failed} con error` : ''}`);
      }
    } catch (error) {
      this.log.error(`Error al revisar el estado de las plantillas en Meta: ${error.message}`);
    } finally {
      this.busy = false;
    }
  }
}
