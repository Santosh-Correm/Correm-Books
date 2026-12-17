/**
 * GST identifiers: state codes, GSTIN and PAN.
 *
 * State codes are the two-digit codes of the GST system (the first two
 * characters of every GSTIN). 25 (Daman and Diu) and 28 (Andhra Pradesh,
 * pre-reorganisation) are kept because existing GSTINs still carry them; they
 * cannot be chosen as a new place of supply. 96 is used for supplies to other
 * countries (exports) and 97 for "Other Territory".
 */
export const GST_STATES: Readonly<Record<string, { name: string; placeOfSupply: boolean }>> = {
  '01': { name: 'Jammu and Kashmir', placeOfSupply: true },
  '02': { name: 'Himachal Pradesh', placeOfSupply: true },
  '03': { name: 'Punjab', placeOfSupply: true },
  '04': { name: 'Chandigarh', placeOfSupply: true },
  '05': { name: 'Uttarakhand', placeOfSupply: true },
  '06': { name: 'Haryana', placeOfSupply: true },
  '07': { name: 'Delhi', placeOfSupply: true },
  '08': { name: 'Rajasthan', placeOfSupply: true },
  '09': { name: 'Uttar Pradesh', placeOfSupply: true },
  '10': { name: 'Bihar', placeOfSupply: true },
  '11': { name: 'Sikkim', placeOfSupply: true },
  '12': { name: 'Arunachal Pradesh', placeOfSupply: true },
  '13': { name: 'Nagaland', placeOfSupply: true },
  '14': { name: 'Manipur', placeOfSupply: true },
  '15': { name: 'Mizoram', placeOfSupply: true },
  '16': { name: 'Tripura', placeOfSupply: true },
  '17': { name: 'Meghalaya', placeOfSupply: true },
  '18': { name: 'Assam', placeOfSupply: true },
  '19': { name: 'West Bengal', placeOfSupply: true },
  '20': { name: 'Jharkhand', placeOfSupply: true },
  '21': { name: 'Odisha', placeOfSupply: true },
  '22': { name: 'Chhattisgarh', placeOfSupply: true },
  '23': { name: 'Madhya Pradesh', placeOfSupply: true },
  '24': { name: 'Gujarat', placeOfSupply: true },
  '25': { name: 'Daman and Diu (legacy)', placeOfSupply: false },
  '26': { name: 'Dadra and Nagar Haveli and Daman and Diu', placeOfSupply: true },
  '27': { name: 'Maharashtra', placeOfSupply: true },
  '28': { name: 'Andhra Pradesh (legacy)', placeOfSupply: false },
  '29': { name: 'Karnataka', placeOfSupply: true },
  '30': { name: 'Goa', placeOfSupply: true },
  '31': { name: 'Lakshadweep', placeOfSupply: true },
  '32': { name: 'Kerala', placeOfSupply: true },
  '33': { name: 'Tamil Nadu', placeOfSupply: true },
  '34': { name: 'Puducherry', placeOfSupply: true },
  '35': { name: 'Andaman and Nicobar Islands', placeOfSupply: true },
  '36': { name: 'Telangana', placeOfSupply: true },
  '37': { name: 'Andhra Pradesh', placeOfSupply: true },
  '38': { name: 'Ladakh', placeOfSupply: true },
  '96': { name: 'Other Countries', placeOfSupply: true },
  '97': { name: 'Other Territory', placeOfSupply: true },
};

export const FOREIGN_STATE_CODE = '96';

export function isPlaceOfSupply(code: string): boolean {
  return GST_STATES[code]?.placeOfSupply === true;
}

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][A-Z0-9][0-9A-Z]$/;
const PAN_RE = /^[A-Z]{3}[ABCFGHJLPT][A-Z][0-9]{4}[A-Z]$/;
const CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** GSTIN check character (15th): base-36 weighted sum over the first 14 characters. */
export function gstinCheckCharacter(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARSET.indexOf(first14.charAt(i));
    if (value < 0) throw new Error('invalid GSTIN character');
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARSET.charAt((36 - (sum % 36)) % 36);
}

export type GstinProblem = 'format' | 'state' | 'pan' | 'checksum';

/** Validates a GSTIN's structure, state code, embedded PAN and check character. Returns null when valid. */
export function gstinProblem(gstin: string): GstinProblem | null {
  if (!GSTIN_RE.test(gstin)) return 'format';
  if (!(gstin.slice(0, 2) in GST_STATES) || gstin.startsWith('96') || gstin.startsWith('97')) return 'state';
  if (!PAN_RE.test(gstin.slice(2, 12))) return 'pan';
  if (gstinCheckCharacter(gstin.slice(0, 14)) !== gstin.charAt(14)) return 'checksum';
  return null;
}

export const isValidGstin = (gstin: string): boolean => gstinProblem(gstin) === null;
export const isValidPan = (pan: string): boolean => PAN_RE.test(pan);
export const stateCodeOfGstin = (gstin: string): string => gstin.slice(0, 2);
export const panOfGstin = (gstin: string): string => gstin.slice(2, 12);

export const GSTIN_MESSAGES: Record<GstinProblem, string> = {
  format: 'GSTIN must be 15 characters: state code, PAN, entity number, a letter or digit, and a check character.',
  state: 'GSTIN starts with an unknown state code.',
  pan: 'GSTIN does not contain a valid PAN (characters 3–12).',
  checksum: 'GSTIN check character does not match; please re-check the number.',
};
