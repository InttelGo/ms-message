import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class CreateAutoMessageDto {
  @IsString()
  @Matches(/^[a-z0-9_-]+$/, { message: 'key solo admite minúsculas, números, _ y -' })
  @MaxLength(100)
  key: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  icon?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  content: string;
}

export class UpdateAutoMessageDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  icon?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  content?: string;
}
