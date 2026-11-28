import { PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from 'class-validator';

export class CreateProductDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name: string;

  /** Identificador corto (ventas, soporte). Si no viene se genera del nombre. */
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9_-]+$/, { message: 'key solo admite minúsculas, números, _ y -' })
  @MaxLength(50)
  key?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  /** Id del número en la Cloud API (WhatsApp Manager → API Setup → Phone number ID). */
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{1,30}$/, { message: 'phone_number_id debe ser el id numérico del número en Meta' })
  phone_number_id: string;

  /** Cuenta de WhatsApp Business del número; vacío usa META_WABA_ID. */
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,30}$/, { message: 'waba_id debe ser el id numérico de la cuenta de WhatsApp Business' })
  waba_id?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  position?: number | null;

  @IsOptional()
  @IsBoolean()
  bot_enabled?: boolean;

  /** Único flujo que arranca en este número; vacío: todos los flujos activos. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  flow_key?: string | null;

  /** Área a la que entran las conversaciones nuevas; vacío: el área por defecto. */
  @IsOptional()
  @IsString()
  area_id?: string | null;

  @IsOptional()
  @IsBoolean()
  is_default?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateProductDto extends PartialType(CreateProductDto) {}

export class RegisterProductDto {
  /** PIN de verificación en dos pasos del número (6 dígitos). Si el número no tiene, se le asigna este. */
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El PIN debe tener 6 dígitos' })
  pin: string;
}

export class RequestCodeDto {
  @IsOptional()
  @IsIn(['SMS', 'VOICE'])
  method?: 'SMS' | 'VOICE';

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;
}

export class VerifyCodeDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El código debe tener 6 dígitos' })
  code: string;
}

export class MetaNumbersQuery {
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,30}$/, { message: 'waba_id debe ser numérico' })
  waba_id?: string;
}
