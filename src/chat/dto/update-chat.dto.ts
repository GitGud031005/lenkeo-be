import { IsOptional, IsString, IsUrl } from 'class-validator';

export class UpdateChatDto {
  @IsOptional()
  @IsString()
  groupName?: string;

  @IsOptional()
  @IsUrl()
  groupAvatar?: string;
}
