import {
  IsArray,
  IsDateString,
  IsEmail,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  firstName!: string;

  @IsString()
  lastName!: string;

  // ─── Auth — one of password or googleId must be present ──────────

  // Required when googleId is absent
  @ValidateIf((o: RegisterDto) => !o.googleId)
  @IsString()
  @MinLength(8)
  password?: string;

  // Required when password is absent
  @ValidateIf((o: RegisterDto) => !o.password)
  @IsString()
  googleId?: string;

  // OTP — required only for password-based registration
  @ValidateIf((o: RegisterDto) => !!o.password)
  @IsString()
  @Length(6, 6)
  otpCode?: string;

  @IsUrl()
  avatarUrl!: string;

  @IsArray()
  @IsString({ each: true })
  hobbies!: string[];

  @IsString()
  city!: string;

  @IsArray()
  @IsString({ each: true })
  favoriteDistricts!: string[];

  @IsDateString()
  dob!: string;

  @IsString()
  phoneNo!: string;

  @IsOptional()
  @IsString()
  description?: string;
}
