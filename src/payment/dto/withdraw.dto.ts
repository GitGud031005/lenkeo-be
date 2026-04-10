import { IsInt, IsString, Min } from 'class-validator';

export class WithdrawDto {
  @IsInt()
  @Min(1)
  amount!: number;

  @IsString()
  toBankAccount!: string;

  @IsString()
  toBankCode!: string;
}
