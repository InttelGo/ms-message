import { Global, Module } from '@nestjs/common';
import { MetaClient } from './meta.client';
import { NotificationClient } from './notification.client';
import { ProcessClient } from './process.client';
import { ServiceClient } from './service.client';
import { UserClient } from './user.client';

@Global()
@Module({
  providers: [ServiceClient, UserClient, ProcessClient, MetaClient, NotificationClient],
  exports: [ServiceClient, UserClient, ProcessClient, MetaClient, NotificationClient],
})
export class IntegrationsModule {}
