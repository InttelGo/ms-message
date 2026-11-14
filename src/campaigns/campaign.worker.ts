import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/env';
import { CampaignsService } from './campaigns.service';

/**
 * Cada CAMPAIGN_TICK_MS activa las campañas programadas y envía un lote (CAMPAIGN_BATCH_SIZE) de cada
 * campaña en curso, respetando su tope diario. Un solo lote a la vez por proceso: con varias réplicas
 * de ms-message deja el worker en una sola (CAMPAIGN_WORKER_ENABLED=false en las demás).
 */
@Injectable()
export class CampaignWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(CampaignWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly campaigns: CampaignsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.campaigns.worker_enabled) return;
    this.timer = setInterval(() => void this.tick(), this.config.campaigns.tick_ms);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.campaigns.activateScheduled();
      for (const campaign of await this.campaigns.running()) {
        const sent = await this.campaigns.sendBatch(campaign);
        if (sent > 0) this.log.log(`Campaña ${campaign.name}: ${sent} envío(s)`);
      }
    } catch (error) {
      this.log.error(`Error en el envío de campañas: ${error.message}`);
    } finally {
      this.busy = false;
    }
  }
}
