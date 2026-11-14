import { Module } from '@nestjs/common';
import { MapNodeStatusesController } from './map-node-statuses.controller';
import { MapNodeStatusesService } from './map-node-statuses.service';

@Module({ controllers: [MapNodeStatusesController], providers: [MapNodeStatusesService] })
export class MapNodeStatusesModule {}
