import {
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
} from 'class-validator';

export class CreateGroupDto {
  @IsString()
  @IsNotEmpty()
  groupName!: string;

  @IsOptional()
  @IsUrl()
  groupAvatar?: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  memberIds!: string[];
}
