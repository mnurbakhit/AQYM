export interface WorldCurrency {
  code: string;
  symbol: string;
  name: string;
  country: string;
  zeroDecimal?: boolean;
}

/**
 * Complete ISO 4217 settlement currencies across all countries and territories.
 */
export const WORLD_CURRENCIES: WorldCurrency[] = [
  // Featured regional & global currencies first
  { code: 'MNT', symbol: '₮', name: 'Mongolian Tögrög', country: 'Mongolia', zeroDecimal: true },
  { code: 'USD', symbol: '$', name: 'US Dollar', country: 'United States' },
  { code: 'EUR', symbol: '€', name: 'Euro', country: 'Eurozone' },
  { code: 'GBP', symbol: '£', name: 'British Pound', country: 'United Kingdom' },
  { code: 'CNY', symbol: '¥', name: 'Chinese Yuan', country: 'China' },
  { code: 'JPY', symbol: '¥', name: 'Japanese Yen', country: 'Japan', zeroDecimal: true },
  { code: 'KRW', symbol: '₩', name: 'South Korean Won', country: 'South Korea', zeroDecimal: true },
  { code: 'RUB', symbol: '₽', name: 'Russian Ruble', country: 'Russia' },
  { code: 'KZT', symbol: '₸', name: 'Kazakhstani Tenge', country: 'Kazakhstan' },
  { code: 'AUD', symbol: 'A$', name: 'Australian Dollar', country: 'Australia' },
  { code: 'CAD', symbol: 'C$', name: 'Canadian Dollar', country: 'Canada' },
  { code: 'CHF', symbol: 'CHF', name: 'Swiss Franc', country: 'Switzerland' },
  { code: 'SGD', symbol: 'S$', name: 'Singapore Dollar', country: 'Singapore' },
  { code: 'HKD', symbol: 'HK$', name: 'Hong Kong Dollar', country: 'Hong Kong' },
  { code: 'INR', symbol: '₹', name: 'Indian Rupee', country: 'India' },
  // Alphabetical ISO 4217 list for all countries
  { code: 'AED', symbol: 'د.إ', name: 'UAE Dirham', country: 'United Arab Emirates' },
  { code: 'AFN', symbol: '؋', name: 'Afghan Afghani', country: 'Afghanistan' },
  { code: 'ALL', symbol: 'L', name: 'Albanian Lek', country: 'Albania' },
  { code: 'AMD', symbol: '֏', name: 'Armenian Dram', country: 'Armenia' },
  { code: 'ANG', symbol: 'ƒ', name: 'Netherlands Antillean Guilder', country: 'Curaçao & Sint Maarten' },
  { code: 'AOA', symbol: 'Kz', name: 'Angolan Kwanza', country: 'Angola' },
  { code: 'ARS', symbol: '$', name: 'Argentine Peso', country: 'Argentina' },
  { code: 'AWG', symbol: 'ƒ', name: 'Aruban Florin', country: 'Aruba' },
  { code: 'AZN', symbol: '₼', name: 'Azerbaijani Manat', country: 'Azerbaijan' },
  { code: 'BAM', symbol: 'KM', name: 'Bosnia-Herzegovina Convertible Mark', country: 'Bosnia & Herzegovina' },
  { code: 'BBD', symbol: '$', name: 'Barbadian Dollar', country: 'Barbados' },
  { code: 'BDT', symbol: '৳', name: 'Bangladeshi Taka', country: 'Bangladesh' },
  { code: 'BGN', symbol: 'лв', name: 'Bulgarian Lev', country: 'Bulgaria' },
  { code: 'BHD', symbol: '.د.ب', name: 'Bahraini Dinar', country: 'Bahrain' },
  { code: 'BIF', symbol: 'FBu', name: 'Burundian Franc', country: 'Burundi', zeroDecimal: true },
  { code: 'BMD', symbol: '$', name: 'Bermudian Dollar', country: 'Bermuda' },
  { code: 'BND', symbol: 'B$', name: 'Brunei Dollar', country: 'Brunei' },
  { code: 'BOB', symbol: 'Bs.', name: 'Bolivian Boliviano', country: 'Bolivia' },
  { code: 'BRL', symbol: 'R$', name: 'Brazilian Real', country: 'Brazil' },
  { code: 'BSD', symbol: '$', name: 'Bahamian Dollar', country: 'Bahamas' },
  { code: 'BTN', symbol: 'Nu.', name: 'Bhutanese Ngultrum', country: 'Bhutan' },
  { code: 'BWP', symbol: 'P', name: 'Botswana Pula', country: 'Botswana' },
  { code: 'BYN', symbol: 'Br', name: 'Belarusian Ruble', country: 'Belarus' },
  { code: 'BZD', symbol: 'BZ$', name: 'Belize Dollar', country: 'Belize' },
  { code: 'CDF', symbol: 'FC', name: 'Congolese Franc', country: 'DR Congo' },
  { code: 'CLP', symbol: '$', name: 'Chilean Peso', country: 'Chile', zeroDecimal: true },
  { code: 'COP', symbol: '$', name: 'Colombian Peso', country: 'Colombia' },
  { code: 'CRC', symbol: '₡', name: 'Costa Rican Colón', country: 'Costa Rica' },
  { code: 'CUP', symbol: '$', name: 'Cuban Peso', country: 'Cuba' },
  { code: 'CVE', symbol: '$', name: 'Cape Verdean Escudo', country: 'Cabo Verde' },
  { code: 'CZK', symbol: 'Kč', name: 'Czech Koruna', country: 'Czechia' },
  { code: 'DJF', symbol: 'Fdj', name: 'Djiboutian Franc', country: 'Djibouti', zeroDecimal: true },
  { code: 'DKK', symbol: 'kr', name: 'Danish Krone', country: 'Denmark' },
  { code: 'DOP', symbol: 'RD$', name: 'Dominican Peso', country: 'Dominican Republic' },
  { code: 'DZD', symbol: 'دج', name: 'Algerian Dinar', country: 'Algeria' },
  { code: 'EGP', symbol: 'E£', name: 'Egyptian Pound', country: 'Egypt' },
  { code: 'ERN', symbol: 'Nfk', name: 'Eritrean Nakfa', country: 'Eritrea' },
  { code: 'ETB', symbol: 'Br', name: 'Ethiopian Birr', country: 'Ethiopia' },
  { code: 'FJD', symbol: 'FJ$', name: 'Fijian Dollar', country: 'Fiji' },
  { code: 'FKP', symbol: '£', name: 'Falkland Islands Pound', country: 'Falkland Islands' },
  { code: 'GEL', symbol: '₾', name: 'Georgian Lari', country: 'Georgia' },
  { code: 'GHS', symbol: '₵', name: 'Ghanaian Cedi', country: 'Ghana' },
  { code: 'GIP', symbol: '£', name: 'Gibraltar Pound', country: 'Gibraltar' },
  { code: 'GMD', symbol: 'D', name: 'Gambian Dalasi', country: 'Gambia' },
  { code: 'GNF', symbol: 'FG', name: 'Guinean Franc', country: 'Guinea', zeroDecimal: true },
  { code: 'GTQ', symbol: 'Q', name: 'Guatemalan Quetzal', country: 'Guatemala' },
  { code: 'GYD', symbol: '$', name: 'Guyanese Dollar', country: 'Guyana' },
  { code: 'HNL', symbol: 'L', name: 'Honduran Lempira', country: 'Honduras' },
  { code: 'HTG', symbol: 'G', name: 'Haitian Gourde', country: 'Haiti' },
  { code: 'HUF', symbol: 'Ft', name: 'Hungarian Forint', country: 'Hungary' },
  { code: 'IDR', symbol: 'Rp', name: 'Indonesian Rupiah', country: 'Indonesia' },
  { code: 'ILS', symbol: '₪', name: 'Israeli New Shekel', country: 'Israel' },
  { code: 'IQD', symbol: 'ع.د', name: 'Iraqi Dinar', country: 'Iraq' },
  { code: 'IRR', symbol: '﷼', name: 'Iranian Rial', country: 'Iran' },
  { code: 'ISK', symbol: 'kr', name: 'Icelandic Króna', country: 'Iceland', zeroDecimal: true },
  { code: 'JMD', symbol: 'J$', name: 'Jamaican Dollar', country: 'Jamaica' },
  { code: 'JOD', symbol: 'JD', name: 'Jordanian Dinar', country: 'Jordan' },
  { code: 'KES', symbol: 'KSh', name: 'Kenyan Shilling', country: 'Kenya' },
  { code: 'KGS', symbol: 'сом', name: 'Kyrgyzstani Som', country: 'Kyrgyzstan' },
  { code: 'KHR', symbol: '៛', name: 'Cambodian Riel', country: 'Cambodia' },
  { code: 'KMF', symbol: 'CF', name: 'Comorian Franc', country: 'Comoros', zeroDecimal: true },
  { code: 'KWD', symbol: 'KD', name: 'Kuwaiti Dinar', country: 'Kuwait' },
  { code: 'KYD', symbol: '$', name: 'Cayman Islands Dollar', country: 'Cayman Islands' },
  { code: 'LAK', symbol: '₭', name: 'Lao Kip', country: 'Laos' },
  { code: 'LBP', symbol: 'L£', name: 'Lebanese Pound', country: 'Lebanon' },
  { code: 'LKR', symbol: 'Rs', name: 'Sri Lankan Rupee', country: 'Sri Lanka' },
  { code: 'LRD', symbol: '$', name: 'Liberian Dollar', country: 'Liberia' },
  { code: 'LSL', symbol: 'L', name: 'Lesotho Loti', country: 'Lesotho' },
  { code: 'LYD', symbol: 'LD', name: 'Libyan Dinar', country: 'Libya' },
  { code: 'MAD', symbol: 'MAD', name: 'Moroccan Dirham', country: 'Morocco' },
  { code: 'MDL', symbol: 'L', name: 'Moldovan Leu', country: 'Moldova' },
  { code: 'MGA', symbol: 'Ar', name: 'Malagasy Ariary', country: 'Madagascar', zeroDecimal: true },
  { code: 'MKD', symbol: 'ден', name: 'Macedonian Denar', country: 'North Macedonia' },
  { code: 'MMK', symbol: 'K', name: 'Myanmar Kyat', country: 'Myanmar' },
  { code: 'MOP', symbol: 'MOP$', name: 'Macanese Pataca', country: 'Macau' },
  { code: 'MRU', symbol: 'UM', name: 'Mauritanian Ouguiya', country: 'Mauritania' },
  { code: 'MUR', symbol: '₨', name: 'Mauritian Rupee', country: 'Mauritius' },
  { code: 'MVR', symbol: 'Rf', name: 'Maldivian Rufiyaa', country: 'Maldives' },
  { code: 'MWK', symbol: 'MK', name: 'Malawian Kwacha', country: 'Malawi' },
  { code: 'MXN', symbol: 'MX$', name: 'Mexican Peso', country: 'Mexico' },
  { code: 'MYR', symbol: 'RM', name: 'Malaysian Ringgit', country: 'Malaysia' },
  { code: 'MZN', symbol: 'MT', name: 'Mozambican Metical', country: 'Mozambique' },
  { code: 'NAD', symbol: 'N$', name: 'Namibian Dollar', country: 'Namibia' },
  { code: 'NGN', symbol: '₦', name: 'Nigerian Naira', country: 'Nigeria' },
  { code: 'NIO', symbol: 'C$', name: 'Nicaraguan Córdoba', country: 'Nicaragua' },
  { code: 'NOK', symbol: 'kr', name: 'Norwegian Krone', country: 'Norway' },
  { code: 'NPR', symbol: '₨', name: 'Nepalese Rupee', country: 'Nepal' },
  { code: 'NZD', symbol: 'NZ$', name: 'New Zealand Dollar', country: 'New Zealand' },
  { code: 'OMR', symbol: 'ر.ع.', name: 'Omani Rial', country: 'Oman' },
  { code: 'PAB', symbol: 'B/.', name: 'Panamanian Balboa', country: 'Panama' },
  { code: 'PEN', symbol: 'S/', name: 'Peruvian Sol', country: 'Peru' },
  { code: 'PGK', symbol: 'K', name: 'Papua New Guinean Kina', country: 'Papua New Guinea' },
  { code: 'PHP', symbol: '₱', name: 'Philippine Peso', country: 'Philippines' },
  { code: 'PKR', symbol: '₨', name: 'Pakistani Rupee', country: 'Pakistan' },
  { code: 'PLN', symbol: 'zł', name: 'Polish Złoty', country: 'Poland' },
  { code: 'PYG', symbol: '₲', name: 'Paraguayan Guaraní', country: 'Paraguay', zeroDecimal: true },
  { code: 'QAR', symbol: 'ر.ق', name: 'Qatari Riyal', country: 'Qatar' },
  { code: 'RON', symbol: 'lei', name: 'Romanian Leu', country: 'Romania' },
  { code: 'RSD', symbol: 'дин', name: 'Serbian Dinar', country: 'Serbia' },
  { code: 'RWF', symbol: 'FRw', name: 'Rwandan Franc', country: 'Rwanda', zeroDecimal: true },
  { code: 'SAR', symbol: 'ر.س', name: 'Saudi Riyal', country: 'Saudi Arabia' },
  { code: 'SBD', symbol: 'SI$', name: 'Solomon Islands Dollar', country: 'Solomon Islands' },
  { code: 'SCR', symbol: '₨', name: 'Seychellois Rupee', country: 'Seychelles' },
  { code: 'SDG', symbol: 'ج.س.', name: 'Sudanese Pound', country: 'Sudan' },
  { code: 'SEK', symbol: 'kr', name: 'Swedish Krona', country: 'Sweden' },
  { code: 'SHP', symbol: '£', name: 'Saint Helena Pound', country: 'Saint Helena' },
  { code: 'SLE', symbol: 'Le', name: 'Sierra Leonean Leone', country: 'Sierra Leone' },
  { code: 'SOS', symbol: 'Sh', name: 'Somali Shilling', country: 'Somalia' },
  { code: 'SRD', symbol: '$', name: 'Surinamese Dollar', country: 'Suriname' },
  { code: 'SSP', symbol: '£', name: 'South Sudanese Pound', country: 'South Sudan' },
  { code: 'STN', symbol: 'Db', name: 'São Tomé & Príncipe Dobra', country: 'São Tomé & Príncipe' },
  { code: 'SYP', symbol: '£', name: 'Syrian Pound', country: 'Syria' },
  { code: 'SZL', symbol: 'E', name: 'Swazi Lilangeni', country: 'Eswatini' },
  { code: 'THB', symbol: '฿', name: 'Thai Baht', country: 'Thailand' },
  { code: 'TJS', symbol: 'SM', name: 'Tajikistani Somoni', country: 'Tajikistan' },
  { code: 'TMT', symbol: 'm', name: 'Turkmenistani Manat', country: 'Turkmenistan' },
  { code: 'TND', symbol: 'د.ت', name: 'Tunisian Dinar', country: 'Tunisia' },
  { code: 'TOP', symbol: 'T$', name: 'Tongan Paʻanga', country: 'Tonga' },
  { code: 'TRY', symbol: '₺', name: 'Turkish Lira', country: 'Turkey' },
  { code: 'TTD', symbol: 'TT$', name: 'Trinidad & Tobago Dollar', country: 'Trinidad & Tobago' },
  { code: 'TWD', symbol: 'NT$', name: 'New Taiwan Dollar', country: 'Taiwan' },
  { code: 'TZS', symbol: 'TSh', name: 'Tanzanian Shilling', country: 'Tanzania' },
  { code: 'UAH', symbol: '₴', name: 'Ukrainian Hryvnia', country: 'Ukraine' },
  { code: 'UGX', symbol: 'USh', name: 'Ugandan Shilling', country: 'Uganda', zeroDecimal: true },
  { code: 'UYU', symbol: '$U', name: 'Uruguayan Peso', country: 'Uruguay' },
  { code: 'UZS', symbol: 'soʻm', name: 'Uzbekistani Som', country: 'Uzbekistan' },
  { code: 'VES', symbol: 'Bs.S', name: 'Venezuelan Bolívar', country: 'Venezuela' },
  { code: 'VND', symbol: '₫', name: 'Vietnamese Đồng', country: 'Vietnam', zeroDecimal: true },
  { code: 'VUV', symbol: 'VT', name: 'Vanuatu Vatu', country: 'Vanuatu', zeroDecimal: true },
  { code: 'WST', symbol: 'WS$', name: 'Samoan Tālā', country: 'Samoa' },
  { code: 'XAF', symbol: 'FCFA', name: 'Central African CFA Franc', country: 'CEMAC', zeroDecimal: true },
  { code: 'XCD', symbol: 'EC$', name: 'East Caribbean Dollar', country: 'OECS' },
  { code: 'XOF', symbol: 'CFA', name: 'West African CFA Franc', country: 'WAEMU', zeroDecimal: true },
  { code: 'XPF', symbol: '₣', name: 'CFP Franc', country: 'French Polynesia', zeroDecimal: true },
  { code: 'YER', symbol: '﷼', name: 'Yemeni Rial', country: 'Yemen' },
  { code: 'ZAR', symbol: 'R', name: 'South African Rand', country: 'South Africa' },
  { code: 'ZMW', symbol: 'ZK', name: 'Zambian Kwacha', country: 'Zambia' },
  { code: 'ZWL', symbol: 'Z$', name: 'Zimbabwean Dollar', country: 'Zimbabwe' },
];

export const WORLD_CURRENCY_MAP: Record<string, WorldCurrency> = Object.fromEntries(
  WORLD_CURRENCIES.map((c) => [c.code, c])
);

export function isValidCurrencyCode(code: string): boolean {
  const upper = String(code || '').trim().toUpperCase();
  return Boolean(WORLD_CURRENCY_MAP[upper]);
}

export function isZeroDecimalCurrency(code: string): boolean {
  const upper = String(code || '').trim().toUpperCase();
  return Boolean(WORLD_CURRENCY_MAP[upper]?.zeroDecimal);
}

export function formatCurrencyAmount(amountCents: number, currencyCode: string): string {
  const code = String(currencyCode || 'USD').trim().toUpperCase();
  const meta = WORLD_CURRENCY_MAP[code];
  const zeroDec = Boolean(meta?.zeroDecimal);
  const major = amountCents / 100;
  const formatted = major.toLocaleString(undefined, {
    minimumFractionDigits: zeroDec ? 0 : 2,
    maximumFractionDigits: zeroDec ? 0 : 2,
  });
  return `${code} ${formatted}`;
}
