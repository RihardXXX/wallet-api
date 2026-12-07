import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GraphQLError, Kind } from 'graphql';
import {
  formatCents,
  MoneyFormatError,
  parseMoneyInput,
  toCents,
} from '../../src/common/money.js';
import { MoneyScalar } from '../../src/common/money.scalar.js';

describe('parseMoneyInput', () => {
  test('returns the amount with exactly two fraction digits', () => {
    assert.equal(parseMoneyInput('7'), '7.00');
    assert.equal(parseMoneyInput('0.5'), '0.50');
    assert.equal(parseMoneyInput('10.50'), '10.50');
    assert.equal(parseMoneyInput('0'), '0.00');
  });

  test('accepts up to 16 integer digits, as NUMERIC(18, 2) holds', () => {
    assert.equal(parseMoneyInput('9999999999999999.99'), '9999999999999999.99');
    assert.throws(() => parseMoneyInput('10000000000000000'), MoneyFormatError);
  });

  test('rejects anything but a plain non-negative decimal', () => {
    for (const value of ['1.005', '-1', 'abc', '', '1e3', ' 1', '1.', '.5']) {
      assert.throws(() => parseMoneyInput(value), MoneyFormatError, value);
    }
  });
});

describe('toCents', () => {
  test('converts canonical amounts, including negative ones', () => {
    assert.equal(toCents('1012.00'), 101200n);
    assert.equal(toCents('0.05'), 5n);
    assert.equal(toCents('-19.89'), -1989n);
  });

  test('rejects amounts without exactly two fraction digits', () => {
    assert.throws(() => toCents('1.5'), MoneyFormatError);
  });
});

describe('formatCents', () => {
  test('pads cents and keeps the sign', () => {
    assert.equal(formatCents(0n), '0.00');
    assert.equal(formatCents(5n), '0.05');
    assert.equal(formatCents(101200n), '1012.00');
    assert.equal(formatCents(-1989n), '-19.89');
    assert.equal(formatCents(-5n), '-0.05');
  });
});

describe('MoneyScalar', () => {
  test('parseValue accepts a string and rejects a JSON number', () => {
    assert.equal(MoneyScalar.parseValue('1.5'), '1.50');
    assert.throws(() => MoneyScalar.parseValue(1.5), GraphQLError);
  });

  test('parseLiteral accepts a string literal and rejects number literals', () => {
    assert.equal(
      MoneyScalar.parseLiteral({ kind: Kind.STRING, value: '10' }),
      '10.00',
    );
    assert.throws(
      () => MoneyScalar.parseLiteral({ kind: Kind.INT, value: '10' }),
      GraphQLError,
    );
    assert.throws(
      () => MoneyScalar.parseLiteral({ kind: Kind.FLOAT, value: '1.5' }),
      GraphQLError,
    );
  });

  test('serialize passes canonical strings and refuses anything else', () => {
    assert.equal(MoneyScalar.serialize('1012.00'), '1012.00');
    assert.equal(MoneyScalar.serialize('-19.89'), '-19.89');
    assert.throws(() => MoneyScalar.serialize('1.5'), GraphQLError);
    assert.throws(() => MoneyScalar.serialize(1.5), GraphQLError);
  });
});
