import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const COLOR = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z-]{1,30})$/;

export class CreateMapNodeStatusDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  description: string;

  @IsOptional()
  @IsString()
  @Matches(COLOR, { message: 'color debe ser hexadecimal (#1565C0) o un nombre' })
  color?: string | null;
}

export class UpdateMapNodeStatusDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  description?: string;

  @IsOptional()
  @IsString()
  @Matches(COLOR, { message: 'color debe ser hexadecimal (#1565C0) o un nombre' })
  color?: string | null;
}
