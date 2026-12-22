import { Global, Module } from '@nestjs/common';
import { ClientClient } from './client.client';
import { InstallationClient } from './installation.client';
import { MetaClient } from './meta.client';
import { NotificationClient } from './notification.client';
import { PaymentClient } from './payment.client';
import { ProcessDataClient } from './process-data.client';
import { ProcessClient } from './process.client';
import { ServiceClient } from './service.client';
import { UserClient } from './user.client';

@Global()
@Module({
  providers: [ServiceClient, ClientClient, UserClient, ProcessClient, InstallationClient, MetaClient, NotificationClient, PaymentClient, ProcessDataClient],
  exports: [ServiceClient, ClientClient, UserClient, ProcessClient, InstallationClient, MetaClient, NotificationClient, PaymentClient, ProcessDataClient],
})
export class IntegrationsModule {}
