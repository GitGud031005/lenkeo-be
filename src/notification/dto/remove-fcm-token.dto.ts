import { IsString, MinLength } from 'class-validator';

export class RemoveFcmTokenDto {
  @IsString()
  @MinLength(1)
  token!: string;
}
