import { Injectable } from '@nestjs/common';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class UsersService {
  // Tiêm PrismaService vào đây thông qua constructor
  constructor(private readonly prisma: PrismaService) {}

  async create(createUserDto: CreateUserDto) {
    return this.prisma.client.user.create({
      data: {
        phone: createUserDto.phone,
        name: createUserDto.name,
      },
    });
  }

  async findAll() {
    return this.prisma.client.user.findMany();
  }

  async findOne(id: string) {
    return this.prisma.client.user.findUnique({
      where: { id },
    });
  }

  async update(id: string, updateUserDto: UpdateUserDto) {
    return this.prisma.client.user.update({
      where: { id },
      data: updateUserDto,
    });
  }

  async remove(id: string) {
    return this.prisma.client.user.delete({
      where: { id },
    });
  }
}
