import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PayOS } from '@payos/node';
import type { Webhook } from '@payos/node/lib/resources/webhooks/webhook';
import * as QRCode from 'qrcode';
import { PrismaService } from '../prisma/prisma.service';
import { PAYOS_CLIENT, PAYOS_PAYOUT_CLIENT } from './payment.constants';
import {
  CreatePaymentDto,
  PayDebtBankDto,
  PayDebtWalletDto,
  WithdrawDto,
} from './dto';

@Injectable()
export class PaymentService implements OnModuleInit {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    @Inject(PAYOS_CLIENT) private readonly payos: PayOS,
    @Inject(PAYOS_PAYOUT_CLIENT) private readonly payosPayout: PayOS,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit() {
    try {
      const res = await fetch('https://api.ipify.org?format=json');
      const data = (await res.json()) as { ip: string };
      this.logger.log(`Server public IP: ${data.ip}`);
    } catch {
      this.logger.warn('Could not determine server public IP');
    }
  }

  async createPaymentLink(userId: string, dto: CreatePaymentDto) {
    try {
      const orderCode = Date.now();

      const paymentLink = await this.payos.paymentRequests.create({
        orderCode,
        amount: dto.amount,
        description: dto.description,
        returnUrl: dto.returnUrl,
        cancelUrl: dto.cancelUrl,
        buyerName: dto.buyerName,
        buyerEmail: dto.buyerEmail,
        buyerPhone: dto.buyerPhone,
        expiredAt: dto.expiredAt ?? Math.floor(Date.now() / 1000) + 15 * 60,
      });

      await this.prisma.client.paymentOrder.create({
        data: {
          userId,
          orderCode: BigInt(orderCode),
          amount: dto.amount,
          description: dto.description,
          purpose: 'DEPOSIT',
          direction: 'IN',
          paymentLinkId: paymentLink.paymentLinkId,
          checkoutUrl: paymentLink.checkoutUrl,
        },
      });

      const qrCodeUrl = await QRCode.toDataURL(paymentLink.qrCode);

      this.logger.log(
        `Payment link created: orderCode=${orderCode}, userId=${userId}`,
      );

      return {
        orderCode,
        checkoutUrl: paymentLink.checkoutUrl,
        paymentLinkId: paymentLink.paymentLinkId,
        qrCode: paymentLink.qrCode,
        qrCodeUrl,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to create payment link: ${message}`);
      throw new BadRequestException(
        `Failed to create payment link: ${message}`,
      );
    }
  }

  async getPaymentInfo(userId: string, orderCode: number, isAdmin = false) {
    try {
      const order = await this.prisma.client.paymentOrder.findFirst({
        where: { orderCode: BigInt(orderCode) },
      });

      if (!order) {
        throw new NotFoundException(`Order ${orderCode} not found`);
      }

      if (!isAdmin && order.userId !== userId) {
        throw new BadRequestException('You do not own this order');
      }

      const info = await this.payos.paymentRequests.get(orderCode);
      return info;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to get payment info for orderCode=${orderCode}: ${message}`,
      );
      throw new BadRequestException(`Failed to get payment info: ${message}`);
    }
  }

  async cancelPaymentLink(
    userId: string,
    orderCode: number,
    reason?: string,
    isAdmin = false,
  ) {
    try {
      const order = await this.prisma.client.paymentOrder.findFirst({
        where: { orderCode: BigInt(orderCode) },
      });

      if (!order) {
        throw new NotFoundException(`Order ${orderCode} not found`);
      }

      if (!isAdmin && order.userId !== userId) {
        throw new BadRequestException('You do not own this order');
      }

      const result = await this.payos.paymentRequests.cancel(orderCode, reason);

      await this.prisma.client.paymentOrder.updateMany({
        where: { orderCode: BigInt(orderCode) },
        data: { status: 'CANCELLED' },
      });

      this.logger.log(`Payment link cancelled: orderCode=${orderCode}`);
      return result;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to cancel payment link for orderCode=${orderCode}: ${message}`,
      );
      throw new BadRequestException(
        `Failed to cancel payment link: ${message}`,
      );
    }
  }

  async handleWebhook(webhookBody: Webhook) {
    try {
      const data = await this.payos.webhooks.verify(webhookBody);

      const orderCode = data.orderCode;

      // PayOS sends a test webhook with orderCode=0 when confirming the URL
      if (orderCode === 0) {
        this.logger.log('Test webhook received from PayOS — acknowledged.');
        return { success: true };
      }

      const isPaid = data.code === '00';

      if (isPaid) {
        const order = (await this.prisma.client.paymentOrder.findFirst({
          where: { orderCode: BigInt(orderCode) },
        })) as {
          id: string;
          userId: string;
          amount: number;
          description: string;
          status: string;
          purpose: string;
          receiverId: string | null;
          debtId: string | null;
        } | null;

        if (!order) {
          this.logger.warn(`No PaymentOrder found for orderCode=${orderCode}`);
          return { success: true };
        }

        // Idempotency: skip if already processed (PayOS may retry)
        if (order.status !== 'PENDING') {
          this.logger.log(
            `Order ${orderCode} already ${order.status} — skipping duplicate webhook.`,
          );
          return { success: true };
        }

        switch (order.purpose) {
          case 'DEPOSIT':
            await this.handleDepositPaid(order, data.reference ?? null);
            break;
          case 'DEBT_PAYMENT':
            await this.handleDebtPaymentPaid(order, data.reference ?? null);
            break;
          default:
            this.logger.warn(
              `Unexpected purpose "${order.purpose}" for orderCode=${orderCode}`,
            );
        }
      } else {
        await this.prisma.client.paymentOrder.updateMany({
          where: {
            orderCode: BigInt(orderCode),
            status: 'PENDING',
          },
          data: { status: 'FAILED' },
        });
      }

      this.logger.log(
        `Webhook processed: orderCode=${orderCode}, status=${isPaid ? 'PAID' : 'FAILED'}`,
      );

      return { success: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Webhook processing failed: ${message}`);
      // Always return success to prevent PayOS from retrying indefinitely
      return { success: true };
    }
  }

  // ─── Webhook sub-handlers ────────────────────────────────────────────

  /**
   * Calls PayOS Payout to transfer funds to the creditor's default bank account.
   * Throws on any failure — callers are responsible for handling the error
   * (e.g. refunding the debtor and keeping the debt UNPAID).
   */
  private async disburseToCreditor(
    creditorId: string,
    amount: number,
  ): Promise<void> {
    const bankAccount = await this.prisma.client.bankAccount.findFirst({
      where: { userId: creditorId, isDefault: true },
    });

    if (!bankAccount || !bankAccount.bankBin) {
      throw new Error(
        `Creditor ${creditorId} has no valid default bank account`,
      );
    }

    const orderCode = Date.now();
    const referenceId = `debt_payout_${orderCode}`;

    const payoutDesc = 'Tra no qua ngan hang';

    const payoutOrder = await this.prisma.client.paymentOrder.create({
      data: {
        userId: creditorId,
        orderCode: BigInt(orderCode),
        amount,
        description: payoutDesc,
        purpose: 'DEBT_PAYMENT',
        direction: 'OUT',
      },
    });

    try {
      const payout = await this.payosPayout.payouts.create(
        {
          referenceId,
          amount: amount,
          description: payoutDesc,
          toBin: bankAccount.bankBin,
          toAccountNumber: bankAccount.accountNo,
        },
        referenceId,
      );

      await this.prisma.client.paymentOrder.update({
        where: { id: payoutOrder.id },
        data: { payoutId: payout.id, status: 'PAID', paidAt: new Date() },
      });

      this.logger.log(
        `Creditor payout: payoutId=${payout.id}, creditorId=${creditorId}, amount=${amount}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.client.paymentOrder.update({
        where: { id: payoutOrder.id },
        data: { status: 'FAILED' },
      });
      throw new Error(`Bank payout failed: ${message}`);
    }
  }

  private async handleDepositPaid(
    order: {
      id: string;
      userId: string;
      amount: number;
      description: string;
    },
    reference: string | null,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      const txRecord = await tx.transaction.create({
        data: {
          type: 'DEPOSIT',
          payerId: order.userId,
          amount: order.amount,
          paymentMethod: 'BANK_TRANSFER',
          note: `PayOS deposit: ${order.description}`,
          status: 'SUCCESS',
        },
      });

      await tx.paymentOrder.update({
        where: { id: order.id },
        data: {
          status: 'PAID',
          transactionRef: reference,
          paidAt: new Date(),
          transactionId: txRecord.id,
        },
      });

      await tx.userStat.upsert({
        where: { userId: order.userId },
        update: { balance: { increment: order.amount } },
        create: { userId: order.userId, balance: order.amount },
      });
    });
  }

  private async handleDebtPaymentPaid(
    order: {
      id: string;
      userId: string;
      amount: number;
      description: string;
      receiverId: string | null;
      debtId: string | null;
    },
    reference: string | null,
  ) {
    if (!order.receiverId || !order.debtId) {
      this.logger.error(
        `DEBT_PAYMENT order ${order.id} missing receiverId or debtId`,
      );
      return;
    }

    const creditorSettings = await this.prisma.client.userSetting.findUnique({
      where: { userId: order.receiverId },
    });
    const receiveMethod = creditorSettings?.receiveMethod ?? 'WALLET';

    if (receiveMethod === 'WALLET') {
      // Atomic: wallet credit + SUCCESS + Debt PAID in one transaction
      await this.prisma.client.$transaction(async (tx) => {
        const txRecord = await tx.transaction.create({
          data: {
            type: 'DEBT_PAYMENT',
            debtId: order.debtId,
            payerId: order.userId,
            receiverId: order.receiverId,
            amount: order.amount,
            paymentMethod: 'BANK_TRANSFER',
            note: `Debt payment via bank: ${order.description}`,
            status: 'SUCCESS',
          },
        });

        await tx.paymentOrder.update({
          where: { id: order.id },
          data: {
            status: 'PAID',
            transactionRef: reference,
            paidAt: new Date(),
            transactionId: txRecord.id,
          },
        });

        await tx.debt.update({
          where: { id: order.debtId! },
          data: { status: 'PAID' },
        });

        // Credit creditor wallet inside the same transaction
        await tx.userStat.upsert({
          where: { userId: order.receiverId! },
          update: { balance: { increment: order.amount } },
          create: { userId: order.receiverId!, balance: order.amount },
        });
      });
      return;
    }

    // BANK path: mark PaymentOrder PAID + create Transaction PENDING.
    // Debt is only marked PAID after the bank payout succeeds.
    const txRecord = await this.prisma.client.$transaction(async (tx) => {
      const record = await tx.transaction.create({
        data: {
          type: 'DEBT_PAYMENT',
          debtId: order.debtId,
          payerId: order.userId,
          receiverId: order.receiverId,
          amount: order.amount,
          paymentMethod: 'BANK_TRANSFER',
          note: `Debt payment via bank: ${order.description}`,
          status: 'PENDING',
        },
      });

      await tx.paymentOrder.update({
        where: { id: order.id },
        data: {
          status: 'PAID',
          transactionRef: reference,
          paidAt: new Date(),
          transactionId: record.id,
        },
      });

      return record;
    });

    try {
      await this.disburseToCreditor(order.receiverId, order.amount);

      await this.prisma.client.$transaction(async (tx) => {
        await tx.transaction.update({
          where: { id: txRecord.id },
          data: { status: 'SUCCESS' },
        });
        await tx.debt.update({
          where: { id: order.debtId! },
          data: { status: 'PAID' },
        });
      });

      this.logger.log(`Debt ${order.debtId} fully settled via bank payout`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Debt ${order.debtId} bank payout failed; debt remains UNPAID: ${message}`,
      );
      await this.prisma.client.transaction.update({
        where: { id: txRecord.id },
        data: { status: 'FAILED' },
      });
    }
  }

  // ─── Pay debt via bank (PayOS Payment Link) ──────────────────────────

  async payDebtViaBank(payerId: string, dto: PayDebtBankDto) {
    try {
      const debt = await this.prisma.client.debt.findUnique({
        where: { id: dto.debtId },
      });

      if (!debt) {
        throw new NotFoundException(`Debt ${dto.debtId} not found`);
      }

      if (debt.debtorId !== payerId) {
        throw new BadRequestException('You are not the debtor of this debt');
      }

      if (debt.status !== 'UNPAID') {
        throw new BadRequestException(`Debt is already ${debt.status}`);
      }

      const orderCode = Date.now();

      const paymentLink = await this.payos.paymentRequests.create({
        orderCode,
        amount: debt.amount,
        description: `Debt payment #${dto.debtId.slice(0, 8)}`,
        returnUrl: dto.returnUrl,
        cancelUrl: dto.cancelUrl,
        buyerName: dto.buyerName,
        buyerEmail: dto.buyerEmail,
        buyerPhone: dto.buyerPhone,
        expiredAt: Math.floor(Date.now() / 1000) + 15 * 60,
      });

      await this.prisma.client.paymentOrder.create({
        data: {
          userId: payerId,
          orderCode: BigInt(orderCode),
          amount: debt.amount,
          description: `Debt payment #${dto.debtId.slice(0, 8)}`,
          purpose: 'DEBT_PAYMENT',
          direction: 'IN',
          receiverId: debt.creditorId,
          debtId: debt.id,
          paymentLinkId: paymentLink.paymentLinkId,
          checkoutUrl: paymentLink.checkoutUrl,
        },
      });

      const qrCodeUrl = await QRCode.toDataURL(paymentLink.qrCode);

      this.logger.log(
        `Debt payment link created: orderCode=${orderCode}, debtId=${dto.debtId}`,
      );

      return {
        orderCode,
        checkoutUrl: paymentLink.checkoutUrl,
        paymentLinkId: paymentLink.paymentLinkId,
        qrCode: paymentLink.qrCode,
        qrCodeUrl,
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to create debt payment link: ${message}`);
      throw new BadRequestException(
        `Failed to create debt payment link: ${message}`,
      );
    }
  }

  // ─── Pay debt via wallet (middleman transfer) ────────────────────────

  async payDebtViaWallet(payerId: string, dto: PayDebtWalletDto) {
    try {
      const debt = await this.prisma.client.debt.findUnique({
        where: { id: dto.debtId },
      });

      if (!debt) {
        throw new NotFoundException(`Debt ${dto.debtId} not found`);
      }

      if (debt.debtorId !== payerId) {
        throw new BadRequestException('You are not the debtor of this debt');
      }

      if (debt.status !== 'UNPAID') {
        throw new BadRequestException(`Debt is already ${debt.status}`);
      }

      const creditorSettings = await this.prisma.client.userSetting.findUnique({
        where: { userId: debt.creditorId },
      });
      const receiveMethod = creditorSettings?.receiveMethod ?? 'WALLET';

      if (receiveMethod === 'WALLET') {
        // Atomic wallet-to-wallet: debit + credit + Transaction SUCCESS + Debt PAID in one tx
        return await this.prisma.client.$transaction(async (tx) => {
          const payerStat = await tx.userStat.findUnique({
            where: { userId: payerId },
          });

          if ((payerStat?.balance ?? 0) < debt.amount) {
            throw new BadRequestException('Insufficient wallet balance');
          }

          const txRecord = await tx.transaction.create({
            data: {
              type: 'DEBT_PAYMENT',
              debtId: debt.id,
              payerId,
              receiverId: debt.creditorId,
              amount: debt.amount,
              paymentMethod: 'WALLET',
              note: `Wallet debt payment #${dto.debtId.slice(0, 8)}`,
              status: 'SUCCESS',
            },
          });

          await tx.userStat.update({
            where: { userId: payerId },
            data: { balance: { decrement: debt.amount } },
          });

          await tx.userStat.upsert({
            where: { userId: debt.creditorId },
            update: { balance: { increment: debt.amount } },
            create: { userId: debt.creditorId, balance: debt.amount },
          });

          await tx.debt.update({
            where: { id: debt.id },
            data: { status: 'PAID' },
          });

          this.logger.log(
            `Debt ${dto.debtId} paid via wallet by userId=${payerId}`,
          );
          return { transactionId: txRecord.id, status: 'SUCCESS' };
        });
      }

      // BANK path: debit debtor + create Transaction PENDING.
      // Debt is only marked PAID after the bank payout succeeds.
      const { transactionId } = await this.prisma.client.$transaction(
        async (tx) => {
          const payerStat = await tx.userStat.findUnique({
            where: { userId: payerId },
          });

          if ((payerStat?.balance ?? 0) < debt.amount) {
            throw new BadRequestException('Insufficient wallet balance');
          }

          const txRecord = await tx.transaction.create({
            data: {
              type: 'DEBT_PAYMENT',
              debtId: debt.id,
              payerId,
              receiverId: debt.creditorId,
              amount: debt.amount,
              paymentMethod: 'WALLET',
              note: `Wallet debt payment #${dto.debtId.slice(0, 8)}`,
              status: 'PENDING',
            },
          });

          await tx.userStat.update({
            where: { userId: payerId },
            data: { balance: { decrement: debt.amount } },
          });

          return { transactionId: txRecord.id };
        },
      );

      try {
        await this.disburseToCreditor(debt.creditorId, debt.amount);

        await this.prisma.client.$transaction(async (tx) => {
          await tx.transaction.update({
            where: { id: transactionId },
            data: { status: 'SUCCESS' },
          });
          await tx.debt.update({
            where: { id: debt.id },
            data: { status: 'PAID' },
          });
        });

        this.logger.log(
          `Debt ${dto.debtId} paid via wallet→bank by userId=${payerId}`,
        );
        return { transactionId, status: 'SUCCESS' };
      } catch (payoutError) {
        const message =
          payoutError instanceof Error
            ? payoutError.message
            : String(payoutError);
        this.logger.error(
          `Debt ${dto.debtId} wallet→bank payout failed; refunding debtor: ${message}`,
        );

        // Refund debtor and mark transaction FAILED — debt stays UNPAID
        await this.prisma.client.$transaction(async (tx) => {
          await tx.userStat.update({
            where: { userId: payerId },
            data: { balance: { increment: debt.amount } },
          });
          await tx.transaction.update({
            where: { id: transactionId },
            data: { status: 'FAILED' },
          });
        });

        throw new BadRequestException(
          `Payout to creditor bank account failed: ${message}`,
        );
      }
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to pay debt via wallet: ${message}`);
      throw new BadRequestException(
        `Failed to pay debt via wallet: ${message}`,
      );
    }
  }

  // ─── Withdrawal (wallet → bank via PayOS Payout) ────────────────────

  async requestWithdrawal(userId: string, dto: WithdrawDto) {
    try {
      const stat = await this.prisma.client.userStat.findUnique({
        where: { userId },
      });

      const balance = stat?.balance ?? 0;

      if (balance < dto.amount) {
        throw new BadRequestException('Insufficient wallet balance');
      }

      const orderCode = Date.now();
      const referenceId = `withdraw_${orderCode}`;

      // 1. Debit wallet + create records in a transaction
      const { txRecordId, paymentOrderId } =
        await this.prisma.client.$transaction(async (tx) => {
          await tx.userStat.update({
            where: { userId },
            data: { balance: { decrement: dto.amount } },
          });

          const txRecord = await tx.transaction.create({
            data: {
              type: 'WITHDRAW',
              payerId: userId,
              amount: dto.amount,
              paymentMethod: 'BANK_TRANSFER',
              note: `Withdrawal to ${dto.toBankCode}/${dto.toBankAccount}`,
              status: 'PENDING',
            },
          });

          const order = await tx.paymentOrder.create({
            data: {
              userId,
              orderCode: BigInt(orderCode),
              amount: dto.amount,
              description: 'Rut tien ve tai khoan',
              purpose: 'WITHDRAW',
              direction: 'OUT',
              transactionId: txRecord.id,
            },
          });

          return { txRecordId: txRecord.id, paymentOrderId: order.id };
        });

      // 2. Call PayOS Payout API (outside DB transaction)
      try {
        const payout = await this.payosPayout.payouts.create(
          {
            referenceId,
            amount: dto.amount,
            description: 'Rut tien ve tai khoan',
            toBin: dto.toBankCode,
            toAccountNumber: dto.toBankAccount,
          },
          referenceId,
        );

        await this.prisma.client.paymentOrder.update({
          where: { id: paymentOrderId },
          data: { payoutId: payout.id },
        });

        this.logger.log(
          `Withdrawal payout created: payoutId=${payout.id}, orderCode=${orderCode}, userId=${userId}`,
        );
      } catch (payoutError) {
        // Payout API failed — refund the wallet and mark as FAILED
        const message =
          payoutError instanceof Error
            ? payoutError.message
            : String(payoutError);
        this.logger.error(
          `Payout API failed for orderCode=${orderCode}: ${message}. Refunding wallet.`,
        );

        await this.prisma.client.$transaction(async (tx) => {
          await tx.userStat.update({
            where: { userId },
            data: { balance: { increment: dto.amount } },
          });
          await tx.paymentOrder.update({
            where: { id: paymentOrderId },
            data: { status: 'FAILED' },
          });
          await tx.transaction.update({
            where: { id: txRecordId },
            data: { status: 'FAILED' },
          });
        });

        throw new BadRequestException(`Payout request failed: ${message}`);
      }

      return { orderCode, transactionId: txRecordId, status: 'PENDING' };
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to request withdrawal: ${message}`);
      throw new BadRequestException(`Failed to request withdrawal: ${message}`);
    }
  }

  async syncOrderStatus(orderCode: number, userId?: string, isAdmin = false) {
    try {
      if (userId) {
        const order = await this.prisma.client.paymentOrder.findFirst({
          where: { orderCode: BigInt(orderCode) },
        });

        if (!order) {
          throw new NotFoundException(`Order ${orderCode} not found`);
        }

        if (!isAdmin && order.userId !== userId) {
          throw new BadRequestException('You do not own this order');
        }
      }

      const info = await this.payos.paymentRequests.get(orderCode);

      const statusMap: Partial<Record<string, string>> = {
        PAID: 'PAID',
        CANCELLED: 'CANCELLED',
        FAILED: 'FAILED',
        EXPIRED: 'CANCELLED',
      };

      const newStatus = statusMap[info.status];

      if (!newStatus) {
        // PENDING / PROCESSING / UNDERPAID — no change needed
        return { synced: false, status: info.status };
      }

      await this.prisma.client.paymentOrder.updateMany({
        where: { orderCode: BigInt(orderCode), status: 'PENDING' },
        data: { status: newStatus as never },
      });

      this.logger.log(
        `Synced orderCode=${orderCode}: PayOS status=${info.status} → DB status=${newStatus}`,
      );

      return { synced: true, status: newStatus };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to sync orderCode=${orderCode}: ${message}`);
      throw new BadRequestException(
        `Failed to sync payment status: ${message}`,
      );
    }
  }

  /**
   * Runs every 5 minutes.
   * PayOS does NOT send webhooks for cancelled/expired links — only for
   * successful payments.  This cron picks up stale PENDING orders (older
   * than 15 min) and reconciles them against the PayOS API.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async syncStalePendingOrders() {
    const cutoff = new Date(Date.now() - 15 * 60 * 1000);

    const pendingOrders = (await this.prisma.client.paymentOrder.findMany({
      where: { status: 'PENDING', createdAt: { lt: cutoff } },
      select: { orderCode: true },
    })) as { orderCode: bigint }[];

    if (pendingOrders.length === 0) return;

    this.logger.log(`Syncing ${pendingOrders.length} stale PENDING order(s)…`);

    for (const order of pendingOrders) {
      try {
        await this.syncOrderStatus(Number(order.orderCode));
      } catch {
        // syncOrderStatus already logs the error — keep going
      }
    }
  }

  async getPayoutAccountBalance() {
    try {
      return await this.payosPayout.payoutsAccount.balance();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to get payout account balance: ${message}`);
      throw new BadRequestException(
        `Failed to get payout account balance: ${message}`,
      );
    }
  }

  async getPayoutInfo(userId: string, payoutId: string, isAdmin = false) {
    try {
      const order = await this.prisma.client.paymentOrder.findFirst({
        where: { payoutId },
      });

      if (!order) {
        throw new NotFoundException(`Payout ${payoutId} not found`);
      }

      if (!isAdmin && order.userId !== userId) {
        throw new BadRequestException('You do not own this payout');
      }

      return await this.payosPayout.payouts.get(payoutId);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to get payout info for payoutId=${payoutId}: ${message}`,
      );
      throw new BadRequestException(`Failed to get payout info: ${message}`);
    }
  }

  async getOrdersByUser(userId: string) {
    try {
      return await this.prisma.client.paymentOrder.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to fetch orders for userId=${userId}: ${message}`,
      );
      throw new BadRequestException(`Failed to fetch orders: ${message}`);
    }
  }

  async getAllOrders() {
    try {
      return await this.prisma.client.paymentOrder.findMany({
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: { id: true, email: true, firstName: true, lastName: true },
          },
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to fetch all orders: ${message}`);
      throw new BadRequestException(`Failed to fetch all orders: ${message}`);
    }
  }

  /**
   * Runs every 5 minutes.
   * Retries failed bank payouts for debt payments where:
   * - A DEBT_PAYMENT Transaction is FAILED
   * - The associated Debt is still UNPAID (money came in but payout failed)
   * Attempts payout again; on success marks the Transaction SUCCESS + Debt PAID.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async retryFailedPayouts() {
    const failedTransactions = await this.prisma.client.transaction.findMany({
      where: {
        type: 'DEBT_PAYMENT',
        status: 'FAILED',
        debtId: { not: null },
        receiverId: { not: null },
      },
      include: { debt: true },
    });

    const retryable = failedTransactions.filter(
      (tx) => tx.debt && tx.debt.status === 'UNPAID',
    );

    if (retryable.length === 0) return;

    this.logger.log(`Retrying ${retryable.length} failed payout(s)…`);

    for (const txRecord of retryable) {
      try {
        await this.disburseToCreditor(txRecord.receiverId!, txRecord.amount);

        // Payout succeeded — mark Transaction SUCCESS + Debt PAID
        await this.prisma.client.$transaction(async (tx) => {
          await tx.transaction.update({
            where: { id: txRecord.id },
            data: { status: 'SUCCESS' },
          });
          await tx.debt.update({
            where: { id: txRecord.debtId! },
            data: { status: 'PAID' },
          });
        });

        this.logger.log(`Retry payout succeeded for debtId=${txRecord.debtId}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Retry payout still failing for debtId=${txRecord.debtId}: ${message}`,
        );
      }
    }
  }
}
