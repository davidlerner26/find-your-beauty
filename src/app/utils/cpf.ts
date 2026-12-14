// Formats as 160.490.697-94 while typing (digits only, at most 11)
export const formatCpf = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 11);
  const parts = [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 9)];
  const masked = parts.filter(Boolean).join('.');
  return digits.length > 9 ? `${masked}-${digits.slice(9)}` : masked;
};

// 11 digits that pass the two check digits (and aren't all the same digit)
export const isValidCpf = (value: string) => {
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;

  const check = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(digits[i]) * (length + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return check(9) === Number(digits[9]) && check(10) === Number(digits[10]);
};

// Formats as a CPF up to 11 digits and as a CNPJ (12.345.678/0001-95) after that, while typing (at most 14 digits)
export const formatCpfCnpj = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 14);
  if (digits.length <= 11) return formatCpf(digits);
  const head = [digits.slice(0, 2), digits.slice(2, 5), digits.slice(5, 8)].join('.');
  const tail = digits.slice(8, 12);
  return `${head}/${tail}${digits.length > 12 ? `-${digits.slice(12)}` : ''}`;
};

// 14 digits that pass the two check digits (and aren't all the same digit)
export const isValidCnpj = (value: string) => {
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 14 || /^(\d)\1{13}$/.test(digits)) return false;

  const check = (length: number) => {
    const weights =
      length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((total, weight, i) => total + weight * Number(digits[i]), 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return check(12) === Number(digits[12]) && check(13) === Number(digits[13]);
};

// A professional can give a CPF or a CNPJ (a company)
export const isValidCpfCnpj = (value: string) => isValidCpf(value) || isValidCnpj(value);
