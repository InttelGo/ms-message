import { OmitType, PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { RECIPIENT_STATUSES, TEMPLATE_CATEGORIES, TEMPLATE_HEADER_TYPES, VARIABLE_COMPONENTS, VARIABLE_ORIGINS } from '../database/schemas';

// ─── Plantillas ─────────────────────────────────────────────────────────────

export class TemplateButtonDto {
  @IsIn(['QUICK_REPLY', 'URL', 'PHONE_NUMBER'])
  type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER';

  @IsString()
  @IsNotEmpty()
  @MaxLength(25)
  text: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone_number?: string;
}

export class CreateTemplateDto {
  @IsString()
  @Matches(/^[a-z0-9_]+$/, { message: 'name solo admite minúsculas, números y _ (regla de Meta)' })
  @MaxLength(512)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;

  @IsIn([...TEMPLATE_CATEGORIES])
  category: (typeof TEMPLATE_CATEGORIES)[number];

  @IsOptional()
  @IsIn([...TEMPLATE_HEADER_TYPES])
  header_type?: (typeof TEMPLATE_HEADER_TYPES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(60)
  header_text?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  body_text: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  footer_text?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => TemplateButtonDto)
  buttons?: TemplateButtonDto[];

  /** Variables (en orden) que llenan los {{n}} del encabezado, cuerpo y botones. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  variable_ids?: string[];
}

export class UpdateTemplateDto extends PartialType(OmitType(CreateTemplateDto, ['name', 'language'] as const)) {}

// ─── Variables ──────────────────────────────────────────────────────────────

export class CreateVariableDto {
  @IsIn([...VARIABLE_COMPONENTS])
  component: (typeof VARIABLE_COMPONENTS)[number];

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  position: number;

  @IsIn([...VARIABLE_ORIGINS])
  origin_type: (typeof VARIABLE_ORIGINS)[number];

  /** Campo de donde sale el valor: `client.full_name`, `code`, `address`, `account_number`, `name`, `phone`… */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  origin_field?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  default_value?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;
}

export class UpdateVariableDto extends PartialType(CreateVariableDto) {}

// ─── Categorías (audiencias) ────────────────────────────────────────────────

export class CreateCategoryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  /** Servicios de ms-service: se usan sus teléfonos. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20000)
  @Type(() => Number)
  @IsInt({ each: true })
  service_ids?: number[];

  /** Teléfonos sueltos (carga de datos), con o sin indicativo. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20000)
  @IsString({ each: true })
  phones?: string[];

  /** Filtros de búsqueda de ms-service (mismo formato que su `POST /search`), p. ej. por barrio o estado. */
  @IsOptional()
  @IsArray()
  filters?: unknown[];
}

export class UpdateCategoryDto extends PartialType(CreateCategoryDto) {}

// ─── Campañas ───────────────────────────────────────────────────────────────

export class CreateCampaignDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  /** Fecha y hora de inicio (ISO). Vacío: arranca apenas se inicia. */
  @IsOptional()
  @IsDateString()
  program_at?: string | null;

  /** Enlace público del archivo del encabezado (plantillas con IMAGE, VIDEO o DOCUMENT). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  header_media_url?: string | null;

  /** Máximo de envíos por día; vacío: sin tope diario. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  daily_shipping_rate?: number | null;

  @IsString()
  @IsNotEmpty()
  template_id: string;

  /** Producto (número) que envía la campaña; vacío: el producto principal. */
  @IsOptional()
  @IsString()
  product_id?: string | null;

  @IsArray()
  @IsString({ each: true })
  category_ids: string[];
}

export class UpdateCampaignDto extends PartialType(CreateCampaignDto) {}

export class RecipientQuery {
  @IsOptional()
  @IsIn([...RECIPIENT_STATUSES])
  status?: (typeof RECIPIENT_STATUSES)[number];
}
