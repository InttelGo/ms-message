import { OmitType, PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  IsUrl,
  ValidateIf,
} from 'class-validator';
import { EDITABLE_HEADER_TYPES, RECIPIENT_STATUSES, TEMPLATE_CATEGORIES, TEMPLATE_EVENTS, VARIABLE_COMPONENTS, VARIABLE_ORIGINS } from '../database/schemas';

// ─── Plantillas ─────────────────────────────────────────────────────────────

export class TemplateButtonDto {
  /** FLOW: abre un formulario de WhatsApp (form_id) ya creado en Meta. */
  @IsIn(['QUICK_REPLY', 'URL', 'PHONE_NUMBER', 'FLOW'])
  type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER' | 'FLOW';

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

  @ValidateIf((button: TemplateButtonDto) => button.type === 'FLOW')
  @IsString()
  @Matches(/^[a-f0-9]{24}$/, { message: 'form_id debe ser el id del formulario' })
  form_id?: string;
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

  /**
   * Sin encabezado, texto, imagen (se sube con POST /templates/:id/header-image) o documento. El documento no sirve
   * en campañas: lo adjunta quien envía la plantilla (p. ej. ms-installation con el contrato de la venta).
   */
  @IsOptional()
  @IsIn([...EDITABLE_HEADER_TYPES], { message: 'header_type debe ser NONE, TEXT, IMAGE o DOCUMENT' })
  header_type?: (typeof EDITABLE_HEADER_TYPES)[number];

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

// ─── Envío directo ──────────────────────────────────────────────────────────

/**
 * Una plantilla aprobada a un solo número con los valores que manda quien llama (p. ej. ms-verification con el
 * enlace de verificación). `template` es el id o el nombre de la plantilla en Meta.
 */
export class SendTemplateDocumentDto {
  /** PDF en base64 (el cuerpo JSON admite hasta 5 MB). */
  @IsString()
  @IsNotEmpty()
  content_base64: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  filename: string;
}

export class SendTemplateDto {
  @IsString()
  @IsNotEmpty()
  template: string;

  /** Solo si hay dos plantillas con el mismo nombre en idiomas distintos. */
  @IsOptional()
  @IsString()
  language?: string;

  @IsString()
  @IsNotEmpty()
  phone: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  header?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  body?: string[];

  /**
   * Valores por nombre ({"payer_name": "Ana"}): cada variable "request" de la plantilla toma el de su origin_field.
   * Si la plantilla no tiene variables se usan header/body en orden.
   */
  @IsOptional()
  @IsObject()
  values?: Record<string, string>;

  /** Valor de cada botón URL dinámico, por índice del botón: {"0": "token"}. */
  @IsOptional()
  @IsObject()
  buttons?: Record<string, string>;

  /** Producto (número de WhatsApp) que envía; vacío = el principal. */
  @IsOptional()
  @IsString()
  product_id?: string;

  /** Archivo del encabezado en plantillas DOCUMENT (p. ej. el contrato firmado que manda ms-installation). */
  @IsOptional()
  @ValidateNested()
  @Type(() => SendTemplateDocumentDto)
  document?: SendTemplateDocumentDto;
}

// ─── Variables ──────────────────────────────────────────────────────────────

export class CreateVariableDto {
  /**
   * Opcional: la plantilla decide en qué {{n}} va cada variable (orden de `variable_ids`). Solo se usa en plantillas
   * viejas cuyas variables no coinciden con sus huecos.
   */
  @IsOptional()
  @IsIn([...VARIABLE_COMPONENTS])
  component?: (typeof VARIABLE_COMPONENTS)[number];

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  position?: number;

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

  /** Clientes de ms-client: se usan los teléfonos de todos sus servicios. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20000)
  @Type(() => Number)
  @IsInt({ each: true })
  client_ids?: number[];

  /** Ya no se admiten teléfonos sueltos: los envíos masivos solo van a los teléfonos de los servicios. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(0, { message: 'Los envíos masivos solo van a los teléfonos de los servicios: no se admiten teléfonos sueltos' })
  phones?: string[];

  /** Filtros de búsqueda de ms-service (mismo formato que su `POST /search`), p. ej. por barrio o estado. */
  @IsOptional()
  @IsArray()
  filters?: unknown[];
}

export class ImportCategoryQuery {
  /** Qué ids trae el Excel: clientes (ID CLIENTE) o servicios (ID SERVICIO). */
  @IsIn(['client', 'service'], { message: 'type debe ser client o service' })
  type: 'client' | 'service';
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

  /**
   * Opcional: link público HTTPS de la imagen del encabezado (Meta la descarga). Si falta se usa la imagen
   * guardada de la campaña o, si tampoco hay, la de la plantilla.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsUrl({ protocols: ['https'], require_protocol: true }, { message: 'header_media_url debe ser un link público https://' })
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

/** Momento en que la plantilla se envía sola; null la quita. */
export class AutoSendDto {
  @IsOptional()
  @IsIn([...TEMPLATE_EVENTS])
  event?: (typeof TEMPLATE_EVENTS)[number] | null;
}

export class SendToInstallationDto {
  @IsInt()
  @Min(1)
  installation_id: number;

  @IsString()
  @Matches(/^\+?\d{7,15}$/, { message: 'phone debe ser un número de teléfono' })
  phone: string;
}

export class InstallationFinishedDto {
  @IsInt()
  @Min(1)
  installation_id: number;
}
