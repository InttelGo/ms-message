import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PageQuery } from '../common/pagination';

export const READ_FILTERS = ['unread', 'read'] as const;

export class ConversationListQuery {
  /** Producto (tab Ventas / Soporte). */
  @IsOptional()
  @IsString()
  product_id?: string;

  @IsOptional()
  @IsString()
  area_id?: string;

  /** `unread`: con mensajes del cliente sin leer. `read`: sin pendientes. Acepta 1 / 2 como antes. */
  @IsOptional()
  @Transform(({ value }) => (value === '1' || value === 1 ? 'unread' : value === '2' || value === 2 ? 'read' : value))
  @IsIn([...READ_FILTERS])
  read?: (typeof READ_FILTERS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class ConversationStatusQuery {
  /** Producto (tab Ventas / Soporte). */
  @IsOptional()
  @IsString()
  product_id?: string;

  @IsOptional()
  @IsString()
  area_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class MessagesQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  /** Incluir los redireccionamientos en la línea de tiempo (por defecto no: vienen en el detalle). */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  include_redirections?: boolean;
}

export class MessageSearchQuery extends MessagesQuery {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  query: string;
}

/** Teléfonos que cambiaron en ms-service (con o sin indicativo). */
export class RefreshPhonesDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  phones!: string[];
}

export class UpdateConversationDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;

  /** Servicio de ms-service al que pertenece el chat (debe tener el teléfono o lo elige el asesor). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  service_id?: number | null;
}

export class RedirectDto {
  @IsString()
  @IsNotEmpty()
  area_id: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  content: string;
}

export class LocationDto {
  @IsLatitude()
  latitude: number;

  @IsLongitude()
  longitude: number;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  address?: string;
}

export class RawTemplateDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsNotEmpty()
  language: string;

  @IsOptional()
  @IsArray()
  components?: unknown[];
}

export const OUTBOUND_TYPES = ['text', 'image', 'document', 'video', 'audio', 'sticker', 'location', 'template'] as const;

export class SendMessageDto {
  @IsIn([...OUTBOUND_TYPES])
  type: (typeof OUTBOUND_TYPES)[number] = 'text';

  /** Texto del mensaje o pie de foto/video/documento. */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  content?: string;

  /** Id devuelto por `POST /conversations/{id}/media`. */
  @IsOptional()
  @IsString()
  media_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  file_name?: string;

  @IsOptional()
  @IsString()
  mime_type?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => LocationDto)
  location?: LocationDto;

  /** Plantilla guardada en campañas (debe estar aprobada) y sus parámetros {{1}}, {{2}}… */
  @IsOptional()
  @IsString()
  template_id?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  parameters?: string[];

  /** {{n}} del encabezado de texto de la plantilla. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  header_parameters?: string[];

  /** Valor del {{1}} de cada botón URL dinámico, por índice del botón: `{ "0": "abc" }`. */
  @IsOptional()
  @IsObject()
  button_parameters?: Record<string, string>;

  /** Plantilla armada a mano (formato de la Cloud API). */
  @IsOptional()
  @ValidateNested()
  @Type(() => RawTemplateDto)
  template?: RawTemplateDto;

  /** Responder citando un mensaje (wamid). */
  @IsOptional()
  @IsString()
  reply_to?: string;
}

export class MarkReadDto {
  @IsBoolean()
  is_read: boolean;
}

export class ProcessQuery extends PageQuery {
  /** Cuando el teléfono tiene varios servicios, cuál usar (debe estar en `service_ids`). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  service_id?: number;
}

export class ProcessSearchDto {
  @IsOptional()
  @IsArray()
  filters?: unknown[];
}

