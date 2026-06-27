import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** Body for `POST /api/projects` — register a local git repo by path. */
export class RegisterProjectDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4096)
  absPath!: string;

  /** Display name; defaults to the directory base name when omitted. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @IsString({ each: true })
  tags?: string[];
}
