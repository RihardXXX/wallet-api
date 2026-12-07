import { GraphQLError, GraphQLScalarType, Kind } from 'graphql';
import {
  isCanonicalMoney,
  MoneyFormatError,
  parseMoneyInput,
} from './money.js';

function parse(value: unknown): string {
  if (typeof value !== 'string') {
    throw new GraphQLError(
      'Money must be passed as a string, e.g. "10.50": a JSON number cannot carry cents exactly',
    );
  }
  try {
    return parseMoneyInput(value);
  } catch (error) {
    if (error instanceof MoneyFormatError) {
      throw new GraphQLError(error.message);
    }
    throw error;
  }
}

export const MoneyScalar = new GraphQLScalarType<string, string>({
  name: 'Money',
  description:
    'Exact decimal amount as a string. Output always has two fraction digits ("1012.00", "-19.89"); ' +
    'input accepts up to two ("10", "10.5", "10.50"). Never a JSON number.',
  serialize(value: unknown): string {
    if (typeof value === 'string' && isCanonicalMoney(value)) {
      return value;
    }
    throw new GraphQLError(`Money cannot represent ${String(value)}`);
  },
  parseValue: parse,
  parseLiteral(ast) {
    return parse(ast.kind === Kind.STRING ? ast.value : null);
  },
});
