import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import type { Webhook } from '@payos/node/lib/resources/webhooks/webhook';
import { PaymentService } from './payment.service';
import { CurrentUser, Public } from '../auth/decorators';
import {
  CreatePaymentDto,
  PayDebtBankDto,
  PayDebtWalletDto,
  WithdrawDto,
} from './dto';

@Controller('payment')
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Post('create')
  async createPaymentLink(
    @CurrentUser() user: User,
    @Body() dto: CreatePaymentDto,
  ) {
    return this.paymentService.createPaymentLink(user.id, dto);
  }

  @Get('info/:orderCode')
  async getPaymentInfo(
    @CurrentUser() user: User,
    @Param('orderCode', ParseIntPipe) orderCode: number,
  ) {
    return this.paymentService.getPaymentInfo(user.id, orderCode, user.isAdmin);
  }

  @Post('cancel/:orderCode')
  async cancelPaymentLink(
    @CurrentUser() user: User,
    @Param('orderCode', ParseIntPipe) orderCode: number,
    @Body('reason') reason?: string,
  ) {
    return this.paymentService.cancelPaymentLink(
      user.id,
      orderCode,
      reason,
      user.isAdmin,
    );
  }

  @Post('pay-debt/bank')
  async payDebtViaBank(@CurrentUser() user: User, @Body() dto: PayDebtBankDto) {
    return this.paymentService.payDebtViaBank(user.id, dto);
  }

  @Post('pay-debt/wallet')
  async payDebtViaWallet(
    @CurrentUser() user: User,
    @Body() dto: PayDebtWalletDto,
  ) {
    return this.paymentService.payDebtViaWallet(user.id, dto);
  }

  @Post('withdraw')
  async requestWithdrawal(@CurrentUser() user: User, @Body() dto: WithdrawDto) {
    return this.paymentService.requestWithdrawal(user.id, dto);
  }

  @Public()
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  async handleWebhook(@Body() body: Webhook) {
    return this.paymentService.handleWebhook(body);
  }

  @Post('sync/:orderCode')
  syncOrderStatus(
    @CurrentUser() user: User,
    @Param('orderCode', ParseIntPipe) orderCode: number,
  ) {
    return this.paymentService.syncOrderStatus(
      orderCode,
      user.id,
      user.isAdmin,
    );
  }

  @Get('orders')
  async getMyOrders(@CurrentUser() user: User) {
    return this.paymentService.getOrdersByUser(user.id);
  }

  @Get('payout/balance')
  async getPayoutAccountBalance(@CurrentUser() user: User) {
    if (!user.isAdmin) throw new ForbiddenException();
    return this.paymentService.getPayoutAccountBalance();
  }

  @Get('payout/:payoutId')
  async getPayoutInfo(
    @CurrentUser() user: User,
    @Param('payoutId') payoutId: string,
  ) {
    return this.paymentService.getPayoutInfo(user.id, payoutId);
  }

  @Get('admin/orders')
  async getAllOrders(@CurrentUser() user: User) {
    if (!user.isAdmin) throw new ForbiddenException();
    return this.paymentService.getAllOrders();
  }
}
