import { IsOptional, IsString, IsUrl, IsUUID } from 'class-validator';

export class PayDebtBankDto {
  @IsUUID()
  debtId!: string;

  @IsUrl({ require_tld: false })
  returnUrl!: string;

  @IsUrl({ require_tld: false })
  cancelUrl!: string;

  @IsOptional()
  @IsString()
  buyerName?: string;

  @IsOptional()
  @IsString()
  buyerEmail?: string;

  @IsOptional()
  @IsString()
  buyerPhone?: string;
}

export class PayDebtWalletDto {
  @IsUUID()
  debtId!: string;
}
