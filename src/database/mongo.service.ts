import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Collection, Db, MongoClient, Filter } from 'mongodb';
import { APP_CONFIG, AppConfig } from '../config/env';
import type {
  AreaDoc,
  AutoMessageDoc,
  QuickResponseDoc,
  CampaignCategoryDoc,
  CampaignDoc,
  CampaignRecipientDoc,
  CampaignStatusBufferDoc,
  CampaignTemplateDoc,
  CampaignVariableDoc,
  ConversationDoc,
  FlowDoc,
  FlowUserStateDoc,
  MapNodeStatusDoc,
  ProductDoc,
  WhatsappFormDoc,
  WhatsappFormResponseDoc,
  TemplateAutoSendDoc,
} from './documents';
import { ALL_SCHEMAS, COLLECTIONS, CollectionSchema } from './schemas';

/** Conexión única a MongoDB, colecciones tipadas y aplicación de validadores e índices. */
@Injectable()
export class MongoService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(MongoService.name);
  private readonly client: MongoClient;
  readonly db: Db;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = new MongoClient(config.mongo.url, { serverSelectionTimeoutMS: 10000 });
    this.db = this.client.db(config.mongo.database);
  }

  async onModuleInit(): Promise<void> {
    await this.client.connect();
    for (const schema of ALL_SCHEMAS) {
      await this.apply(schema);
    }
    await this.migrateFlowProducts();
    this.log.log(`MongoDB listo (${this.db.databaseName})`);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.close();
  }

  get areas(): Collection<AreaDoc> {
    return this.db.collection<AreaDoc>(COLLECTIONS.areas);
  }
  get autoMessages(): Collection<AutoMessageDoc> {
    return this.db.collection<AutoMessageDoc>(COLLECTIONS.auto_messages);
  }
  get quickResponses(): Collection<QuickResponseDoc> {
    return this.db.collection<QuickResponseDoc>(COLLECTIONS.quick_responses);
  }
  get conversations(): Collection<ConversationDoc> {
    return this.db.collection<ConversationDoc>(COLLECTIONS.conversations);
  }
  get flows(): Collection<FlowDoc> {
    return this.db.collection<FlowDoc>(COLLECTIONS.flows);
  }
  get flowUserStates(): Collection<FlowUserStateDoc> {
    return this.db.collection<FlowUserStateDoc>(COLLECTIONS.flow_user_states);
  }
  get mapNodeStatuses(): Collection<MapNodeStatusDoc> {
    return this.db.collection<MapNodeStatusDoc>(COLLECTIONS.map_node_statuses);
  }
  get campaigns(): Collection<CampaignDoc> {
    return this.db.collection<CampaignDoc>(COLLECTIONS.campaigns);
  }
  get campaignTemplates(): Collection<CampaignTemplateDoc> {
    return this.db.collection<CampaignTemplateDoc>(COLLECTIONS.campaign_templates);
  }
  get campaignVariables(): Collection<CampaignVariableDoc> {
    return this.db.collection<CampaignVariableDoc>(COLLECTIONS.campaign_variables);
  }
  get campaignCategories(): Collection<CampaignCategoryDoc> {
    return this.db.collection<CampaignCategoryDoc>(COLLECTIONS.campaign_categories);
  }
  get products(): Collection<ProductDoc> {
    return this.db.collection<ProductDoc>(COLLECTIONS.products);
  }
  get campaignRecipients(): Collection<CampaignRecipientDoc> {
    return this.db.collection<CampaignRecipientDoc>(COLLECTIONS.campaign_recipients);
  }
  get campaignStatusBuffer(): Collection<CampaignStatusBufferDoc> {
    return this.db.collection<CampaignStatusBufferDoc>(COLLECTIONS.campaign_status_buffer);
  }
  get whatsappForms(): Collection<WhatsappFormDoc> {
    return this.db.collection<WhatsappFormDoc>(COLLECTIONS.whatsapp_forms);
  }
  get whatsappFormResponses(): Collection<WhatsappFormResponseDoc> {
    return this.db.collection<WhatsappFormResponseDoc>(COLLECTIONS.whatsapp_form_responses);
  }

  get templateAutoSends(): Collection<TemplateAutoSendDoc> {
    return this.db.collection<TemplateAutoSendDoc>(COLLECTIONS.template_auto_sends);
  }

  /** Los flujos guardaban un solo `product_id`; ahora es la lista `product_ids` (vacía: todos). */
  private async migrateFlowProducts(): Promise<void> {
    const { modifiedCount } = await this.flows.updateMany({ product_id: { $exists: true } } as Filter<FlowDoc>, [
      { $set: { product_ids: { $ifNull: ['$product_ids', { $cond: [{ $eq: [{ $type: '$product_id' }, 'objectId'] }, ['$product_id'], []] }] } } },
      { $unset: 'product_id' },
    ]);
    if (modifiedCount > 0) this.log.log(`Flujos con lista de productos: ${modifiedCount}`);
  }

  private async apply(schema: CollectionSchema): Promise<void> {
    const exists = await this.db.listCollections({ name: schema.collection }, { nameOnly: true }).hasNext();
    if (exists) {
      await this.db.command({
        collMod: schema.collection,
        validator: schema.validator,
        validationLevel: 'moderate',
        validationAction: 'error',
      });
    } else {
      await this.db.createCollection(schema.collection, {
        validator: schema.validator,
        validationLevel: 'moderate',
        validationAction: 'error',
      });
    }
    for (const name of schema.drop_indexes ?? []) {
      if (await this.db.collection(schema.collection).indexExists(name)) {
        await this.db.collection(schema.collection).dropIndex(name);
        this.log.log(`Índice ${schema.collection}.${name} eliminado`);
      }
    }
    for (const index of schema.indexes) {
      await this.db.collection(schema.collection).createIndex(index.keys, index.options);
    }
  }
}
