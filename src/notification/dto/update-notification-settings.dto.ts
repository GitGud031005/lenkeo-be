import { IsBoolean, IsOptional } from 'class-validator';

export class UpdateNotificationSettingsDto {
  @IsOptional()
  @IsBoolean()
  paymentReceived?: boolean;

  @IsOptional()
  @IsBoolean()
  paymentDebt?: boolean;

  @IsOptional()
  @IsBoolean()
  friendRequest?: boolean;

  @IsOptional()
  @IsBoolean()
  sessionRequest?: boolean;

  @IsOptional()
  @IsBoolean()
  sessionInvite?: boolean;

  @IsOptional()
  @IsBoolean()
  sessionAccepted?: boolean;

  @IsOptional()
  @IsBoolean()
  sessionUpdate?: boolean;

  @IsOptional()
  @IsBoolean()
  sessionCompleted?: boolean;

  @IsOptional()
  @IsBoolean()
  sessionKicked?: boolean;

  @IsOptional()
  @IsBoolean()
  sessionTomorrow?: boolean;

  @IsOptional()
  @IsBoolean()
  sessionSoon?: boolean;

  @IsOptional()
  @IsBoolean()
  chatMessage?: boolean;
}
