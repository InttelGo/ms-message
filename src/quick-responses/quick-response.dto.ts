import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { PageQuery } from '../common/pagination';

/** Atajo: sin espacios; se guarda tal cual lo escribe el asesor (p. ej. `/saludo`). */
const KEY_PATTERN = /^\S+$/;
const toBool = ({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value;

export class CreateQuickResponseDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(KEY_PATTERN, { message: 'El atajo no puede tener espacios' })
  key: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  content: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  /** Dueño de la respuesta; si no viene, es el usuario que la crea (X-User-Id). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  user_id?: number;
}

export class UpdateQuickResponseDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(KEY_PATTERN, { message: 'El atajo no puede tener espacios' })
  key?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  content?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class QuickResponseQuery extends PageQuery {
  /** Filtra por usuario (consulta de todos). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  user_id?: number;

  /** true = solo activas, false = solo inactivas. */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  active?: boolean;
}
