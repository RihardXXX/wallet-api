import { GraphQLError } from 'graphql';

export type WalletErrorCode =
  | 'ACCOUNT_NOT_FOUND'
  | 'ACCOUNT_BUSY'
  | 'CURRENCY_MISMATCH'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'INSUFFICIENT_FUNDS'
  | 'INVALID_AMOUNT'
  | 'INVALID_IDEMPOTENCY_KEY'
  | 'SAME_ACCOUNT';

/** A business rule rejected the request; `extensions.code` tells the client which one. */
export class WalletError extends GraphQLError {
  constructor(code: WalletErrorCode, message: string) {
    super(message, { extensions: { code } });
  }
}
