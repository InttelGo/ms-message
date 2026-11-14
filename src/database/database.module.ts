import { Global, Module } from '@nestjs/common';
import { MongoService } from './mongo.service';
import { SeedService } from './seed.service';

@Global()
@Module({
  providers: [MongoService, SeedService],
  exports: [MongoService],
})
export class DatabaseModule {}
