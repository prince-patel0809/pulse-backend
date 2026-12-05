import { DataStore } from '../repositories/interfaces';
import { Clock } from '../shared/clock';
import { NotFoundError } from '../shared/errors';

export interface WalletResponse {
  balance: number;
  currency: string;
  updatedAt: string;
}

export interface TopupResponse {
  balance: number;
  currency: string;
  idempotent: boolean;
  transaction: {
    id: string;
    type: 'TOPUP';
    amount: number;
    balanceAfter: number;
    createdAt: string;
  };
}

export class WalletService {
  constructor(
    private readonly store: DataStore,
    private readonly clock: Clock,
  ) {}

  async getWallet(userId: string): Promise<WalletResponse> {
    return this.store.transaction(async (tx) => {
      const wallet = await tx.getWalletForUpdate(userId);
      if (!wallet) {
        throw new NotFoundError('Wallet not found', 'WALLET_NOT_FOUND');
      }
      return {
        balance: wallet.balance,
        currency: wallet.currency,
        updatedAt: wallet.updatedAt.toISOString(),
      };
    });
  }

  async topUp(
    userId: string,
    amount: number,
    idempotencyKey: string | null = null,
  ): Promise<TopupResponse> {
    const now = this.clock.now();

    return this.store.transaction(async (tx) => {
      const wallet = await tx.getWalletForUpdate(userId);
      if (!wallet) {
        throw new NotFoundError('Wallet not found', 'WALLET_NOT_FOUND');
      }

      if (idempotencyKey) {
        const existingTx = await tx.findTopupByIdempotencyKey(userId, idempotencyKey);
        if (existingTx) {
          return {
            balance: wallet.balance,
            currency: wallet.currency,
            idempotent: true,
            transaction: {
              id: existingTx.id,
              type: 'TOPUP',
              amount: existingTx.amount,
              balanceAfter: existingTx.balanceAfter,
              createdAt: existingTx.createdAt.toISOString(),
            },
          };
        }
      }

      const newBalance = wallet.balance + amount;
      const updatedWallet = await tx.updateWalletBalance(userId, newBalance, now);
      const transaction = await tx.createWalletTransaction({
        userId,
        type: 'TOPUP',
        amount,
        balanceAfter: newBalance,
        callId: null,
        minuteIndex: null,
        idempotencyKey,
        createdAt: now,
      });

      return {
        balance: updatedWallet.balance,
        currency: updatedWallet.currency,
        idempotent: false,
        transaction: {
          id: transaction.id,
          type: 'TOPUP',
          amount: transaction.amount,
          balanceAfter: transaction.balanceAfter,
          createdAt: transaction.createdAt.toISOString(),
        },
      };
    });
  }
}
