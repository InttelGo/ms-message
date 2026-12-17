import { Global, Module } from '@nestjs/common';
import { ClientClient } from './client.client';
import { MetaClient } from './meta.client';
import { NotificationClient } from './notification.client';
import { PaymentClient } from './payment.client';
import { ProcessClient } from './process.client';
import { ServiceClient } from './service.client';
import { UserClient } from './user.client';

@Global()
@Module({
  providers: [ServiceClient, ClientClient, UserClient, ProcessClient, MetaClient, NotificationClient, PaymentClient],
  exports: [ServiceClient, ClientClient, UserClient, ProcessClient, MetaClient, NotificationClient, PaymentClient],
})
export class IntegrationsModule {}
