import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsMongoId, IsNotEmpty, IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { FLOW_USER_STATUSES } from '../database/schemas';

export class FlowBodyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsString()
  @IsNotEmpty()
  entry_message_key: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  regex_key: string;

  /** Productos (números de WhatsApp) donde corre el flujo; vacío: todos. */
  @IsOptional()
  @IsArray()
  @IsMongoId({ each: true })
  product_ids?: string[] | null;

  /** Grafo completo de React Flow: `{ nodes, edges, viewport }`. También se aceptan nodes/edges/viewport sueltos. */
  @IsOptional()
  @IsObject()
  graph?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  nodes?: unknown[];

  @IsOptional()
  @IsArray()
  edges?: unknown[];

  @IsOptional()
  @IsObject()
  viewport?: Record<string, unknown>;

  /** Copia los botones del grafo a `auto_messages.actions` (por defecto true). */
  @IsOptional()
  @IsBoolean()
  sync_actions?: boolean;
}

export class CreateFlowDto extends FlowBodyDto {
  @IsString()
  @Matches(/^[a-z0-9_-]+$/, { message: 'key solo admite minúsculas, números, _ y -' })
  @MaxLength(100)
  key: string;
}

export class ToggleFlowDto {
  @Type(() => Boolean)
  @IsBoolean()
  active: boolean;
}

export class FlowUserStateDto {
  @IsOptional()
  @IsString()
  flow_key?: string | null;

  @IsString()
  @IsNotEmpty()
  current_message_key: string;

  @IsOptional()
  @IsObject()
  variables?: Record<string, unknown>;

  @IsOptional()
  @IsIn([...FLOW_USER_STATUSES])
  status?: (typeof FLOW_USER_STATUSES)[number];

  @IsOptional()
  @IsString()
  conversation_id?: string | null;
}
