import { IsString, MinLength } from 'class-validator';

export class CreateQuoteDto {
  @IsString()
  @MinLength(1)
  content!: string;
}
