// tables-provider.ts — provider / provider_model

import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createdAtColumn, updatedAtColumn } from './schema-helpers';

export const provider = sqliteTable(
  'provider',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    type: text('type').notNull(),
    baseUrl: text('base_url'),
    apiKey: text('api_key'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    config: text('config').notNull().default('{}'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    nameIdx: index('idx_provider_name').on(t.name),
    typeIdx: index('idx_provider_type').on(t.type),
  }),
);

export const providerModel = sqliteTable(
  'provider_model',
  {
    id: text('id').primaryKey(),
    providerId: text('provider_id')
      .notNull()
      .references(() => provider.id, { onDelete: 'cascade' }),
    modelId: text('model_id').notNull(),
    displayName: text('display_name'),
    pricingInput: real('pricing_input').notNull().default(0),
    pricingOutput: real('pricing_output').notNull().default(0),
    pricingCacheRead: real('pricing_cache_read').notNull().default(0),
    pricingCacheWrite: real('pricing_cache_write').notNull().default(0),
    capabilities: text('capabilities').notNull().default('{}'),
    aliases: text('aliases').notNull().default('[]'),
    priority: integer('priority').notNull().default(0),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    providerIdx: index('idx_provider_model_provider').on(t.providerId),
    modelIdx: index('idx_provider_model_model').on(t.modelId),
  }),
);
