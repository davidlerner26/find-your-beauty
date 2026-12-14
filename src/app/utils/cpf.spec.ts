import { formatCpf, formatCpfCnpj, isValidCnpj, isValidCpf, isValidCpfCnpj } from './cpf';

describe('formatCpf', () => {
  it('masks while typing and keeps only 11 digits', () => {
    expect(formatCpf('')).toBe('');
    expect(formatCpf('52998')).toBe('529.98');
    expect(formatCpf('529982247')).toBe('529.982.247');
    expect(formatCpf('5299822472')).toBe('529.982.247-2');
    expect(formatCpf('52998224725999')).toBe('529.982.247-25');
  });

  it('ignores anything that is not a digit', () => {
    expect(formatCpf('abc529.982.247-25')).toBe('529.982.247-25');
  });
});

describe('isValidCpf', () => {
  it('accepts a CPF with correct check digits, masked or not', () => {
    expect(isValidCpf('529.982.247-25')).toBe(true);
    expect(isValidCpf('52998224725')).toBe(true);
  });

  it('rejects wrong check digits', () => {
    expect(isValidCpf('529.982.247-24')).toBe(false);
    expect(isValidCpf('529.982.247-35')).toBe(false);
  });

  it('rejects wrong length and repeated digits', () => {
    expect(isValidCpf('')).toBe(false);
    expect(isValidCpf('5299822472')).toBe(false);
    expect(isValidCpf('111.111.111-11')).toBe(false);
    expect(isValidCpf('00000000000')).toBe(false);
  });
});

describe('CNPJ', () => {
  it('masks as a CPF up to 11 digits and as a CNPJ after that', () => {
    expect(formatCpfCnpj('52998224725')).toBe('529.982.247-25');
    expect(formatCpfCnpj('112223330001')).toBe('11.222.333/0001');
    expect(formatCpfCnpj('11222333000181999')).toBe('11.222.333/0001-81');
  });

  it('checks the digits of a CNPJ', () => {
    expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCnpj('11.222.333/0001-82')).toBe(false);
    expect(isValidCnpj('11.111.111/1111-11')).toBe(false);
    expect(isValidCpfCnpj('529.982.247-25')).toBe(true);
    expect(isValidCpfCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCpfCnpj('123')).toBe(false);
  });
});
