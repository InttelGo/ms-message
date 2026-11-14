import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateAreaDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9_-]+$/, { message: 'key solo admite minúsculas, números, _ y -' })
  @MaxLength(50)
  key?: string;
}

export class UpdateAreaDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Matches(/^[a-z0-9_-]+$/, { message: 'key solo admite minúsculas, números, _ y -' })
  @MaxLength(50)
  key?: string;
}
