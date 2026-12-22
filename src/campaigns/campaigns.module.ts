import { Module } from '@nestjs/common';
import { ConversationsModule } from '../conversations/conversations.module';
import { FormsModule } from '../forms/forms.module';
import { AutoSendService } from './auto-send.service';
import { AudienceService } from './audience.service';
import { CampaignWorker } from './campaign.worker';
import { TemplateStatusWorker } from './template-status.worker';
import { CampaignsController, CategoriesController, TemplatesController, VariablesController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { CategoriesService } from './categories.service';
import { MediaStorage } from './media.storage';
import { TemplatesService } from './templates.service';
import { VariablesService } from './variables.service';

@Module({
  imports: [ConversationsModule, FormsModule],
  // Las rutas fijas (templates, variables, categories) van antes que /campaigns/:id.
  controllers: [TemplatesController, VariablesController, CategoriesController, CampaignsController],
  providers: [AutoSendService, MediaStorage, TemplatesService, VariablesService, CategoriesService, AudienceService, CampaignsService, CampaignWorker, TemplateStatusWorker],
  exports: [CampaignsService],
})
export class CampaignsModule {}
