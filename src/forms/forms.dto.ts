import { PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { FLOW_CATEGORIES, FORM_BENEFIT_TYPES, FORM_FIELD_TYPES, FORM_TARGET_TYPES } from '../database/schemas';
import { BENEFIT_MAX, CLOSING_MAX, INTRO_MAX, QUESTION_MAX, SEND_TEXT_MAX, SUBMIT_MAX, TITLE_MAX } from './flow-json';

/** Rango del reporte, días de Colombia incluidos los dos. Sin fechas: todo. */
export class FormMetricsQuery {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from debe ser AAAA-MM-DD' })
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to debe ser AAAA-MM-DD' })
  to?: string;
}

export class FormFieldOptionDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  id?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  title: string;
}

export class FormFieldDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{0,39}$/, { message: 'key usa minúsculas, números y _ y empieza con letra' })
  key: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  label: string;

  @IsIn([...FORM_FIELD_TYPES])
  type: (typeof FORM_FIELD_TYPES)[number];

  @IsBoolean()
  required: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(QUESTION_MAX)
  question?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  helper_text?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => FormFieldOptionDto)
  options?: FormFieldOptionDto[] | null;
}

export class CreateFormDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @IsIn([...FLOW_CATEGORIES], { each: true })
  categories: (typeof FLOW_CATEGORIES)[number][];

  @IsIn([...FORM_TARGET_TYPES])
  target_type: (typeof FORM_TARGET_TYPES)[number];

  @IsBoolean()
  require_document: boolean;

  @IsString()
  @IsNotEmpty()
  @MaxLength(TITLE_MAX)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(INTRO_MAX)
  intro_text?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(SUBMIT_MAX)
  submit_label: string;

  @IsOptional()
  @IsIn([...FORM_BENEFIT_TYPES])
  benefit_type?: (typeof FORM_BENEFIT_TYPES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(BENEFIT_MAX)
  benefit_text?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(CLOSING_MAX)
  closing_text?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(SEND_TEXT_MAX)
  send_text?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  send_button?: string | null;

  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => FormFieldDto)
  fields: FormFieldDto[];
}

export class UpdateFormDto extends PartialType(CreateFormDto) {}

/** De qué instalaciones, tickets o tareas se pide la calificación del cliente. */
export class TargetRatingsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsInt({ each: true })
  @Min(1, { each: true })
  target_ids: number[];
}

/** Enviar el formulario por WhatsApp a un número (dentro de las 24 h desde el último mensaje del cliente). */
export class SendFormDto {
  @IsString()
  @Matches(/^\+?\d{7,15}$/, { message: 'phone debe ser un número de teléfono' })
  phone: string;

  @IsOptional()
  @IsString()
  product_id?: string;

  /** A qué se asocia la respuesta; si no viene, el del formulario. */
  @IsOptional()
  @IsIn([...FORM_TARGET_TYPES])
  target_type?: (typeof FORM_TARGET_TYPES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  target_id?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  body_text?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  button_text?: string;
}

/** Asociar a mano una respuesta (o volver a buscar por cédula/teléfono si no viene target_id). */
export class LinkResponseDto {
  @IsIn([...FORM_TARGET_TYPES])
  target_type: (typeof FORM_TARGET_TYPES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  target_id?: number;
}
