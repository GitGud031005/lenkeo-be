import { IsInt, IsOptional, IsString, IsUrl, Min } from 'class-validator';

export class CreatePaymentDto {
  @IsInt()
  @Min(1)
  amount!: number;

  @IsString()
  description!: string;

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

  /** Unix timestamp (seconds). Defaults to 15 minutes from now if omitted. */
  @IsOptional()
  @IsInt()
  @Min(1)
  expiredAt?: number;
}
