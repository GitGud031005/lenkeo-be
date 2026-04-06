import { ArrayMinSize, IsArray, IsUUID } from 'class-validator';

export class CreateChatDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('all', { each: true })
  participantIds!: string[];
}
