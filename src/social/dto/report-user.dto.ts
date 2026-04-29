import { IsString, MinLength } from 'class-validator';

export class ReportUserDto {
  @IsString()
  @MinLength(10)
  reason!: string;
}
