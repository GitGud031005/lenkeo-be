import {
  IsArray,
  IsDateString,
  IsEmail,
  IsEmpty,
  IsOptional,
  IsString,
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

  // Required when googleId is absent; must not be provided together with googleId
  @ValidateIf((o: RegisterDto) => !!o.googleId)
  @IsEmpty({ message: 'Provide either password or googleId, not both' })
  @ValidateIf((o: RegisterDto) => !o.googleId)
  @IsString()
  @MinLength(8)
  password?: string;

  // Required when password is absent; must not be provided together with password
  @ValidateIf((o: RegisterDto) => !!o.password)
  @IsEmpty({ message: 'Provide either password or googleId, not both' })
  @ValidateIf((o: RegisterDto) => !o.password)
  @IsString()
  googleId?: string;

  // OTP — required only for password-based registration
  @ValidateIf((o: RegisterDto) => !!o.password)
  @IsString()
  @Length(6, 6)
  otpCode?: string;

  // Set by the server after uploading the avatar file — not validated from request body
  @IsOptional()
  @IsString()
  avatarUrl?: string;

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
